//! /api/sdi-passive — parità con routes/sdiPassive.js: import manuale di fatture
//! passive FatturaPA (crea fornitore + acquisto in bozza), elenco ricevute,
//! provider. Il polling Aruba è network: in offline (senza credenziali) ritorna
//! l'errore di configurazione, come Node.

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::sdi_ricezione as ricez;
use crate::web::{self, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        // XML fino a 5 MB, o .p7m in base64 dentro JSON (~+35%).
        .route("/import-xml", post(import_xml).layer(axum::extract::DefaultBodyLimit::max(ricez::LIMITE_FILE * 2)))
        .route("/ricevute", get(ricevute))
        .route("/providers", get(providers))
        .route("/poll/aruba", post(poll_aruba))
        .route("/poll/:provider", post(poll_provider))
}

/// Import manuale: body = XML grezzo, file `.p7m` (binario o base64) oppure
/// JSON `{xml, nome?}`. Un lotto crea un acquisto per documento.
async fn import_xml(State(state): State<AppState>, body: Bytes) -> ApiResult<Json<Value>> {
    if body.len() > ricez::LIMITE_FILE * 2 {
        return Err(ApiError::Status(StatusCode::PAYLOAD_TOO_LARGE, "File troppo grande (max 5 MB)".into()));
    }
    let testo = String::from_utf8_lossy(&body);
    let (dati, nome): (Vec<u8>, String) = if testo.trim_start().starts_with('{') {
        let v: Value = serde_json::from_str(testo.trim_start()).map_err(|_| ApiError::bad_request("JSON non valido"))?;
        let xml = v.get("xml").and_then(Value::as_str).unwrap_or_default().as_bytes().to_vec();
        (xml, v.get("nome").and_then(Value::as_str).unwrap_or_default().to_string())
    } else {
        (body.to_vec(), String::new())
    };
    if dati.iter().all(|b| b.is_ascii_whitespace()) {
        return Err(ApiError::bad_request("XML mancante"));
    }
    let xml = ricez::decodifica(&dati, &nome).map_err(ApiError::bad_request)?;
    importa_e_rispondi(&state, &xml)
}

/// Importa l'XML come acquisto (origine manuale) e prepara la risposta: 409
/// con l'id dell'acquisto se c'è già. Lo usa anche la casella PEC.
pub(crate) fn importa_e_rispondi(state: &AppState, xml: &str) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(state)?;
    let mut conn = crate::db::lock_conn(&conn);
    let esito = match ricez::importa(&mut conn, xml, None, ricez::ORIGINE_MANUALE) {
        Ok(e) => e,
        Err(ricez::ErroreImport::NonValido(m)) => return Err(ApiError::bad_request(m)),
        Err(ricez::ErroreImport::Db(e)) => return Err(e.into()),
    };
    let Some(prima) = esito.importate.first() else {
        let eid = esito.doppioni.first().copied().unwrap_or_default();
        return Err(ApiError::Body(
            StatusCode::CONFLICT,
            json!({ "error": format!("Acquisto già presente (id={eid})"), "acquistoId": eid }),
        ));
    };
    let mut out = prima.json();
    out["importate"] = Value::Array(esito.importate.iter().map(ricez::Importata::json).collect());
    out["doppioni"] = json!(esito.doppioni.len());
    Ok(Json(out))
}

async fn ricevute(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT a.id, COALESCE(NULLIF(a.numero_fornitore,''), a.numero) AS numero, a.data_emissione, a.stato, a.fornitore_id, COALESCE(a.origine,'') AS origine,
                f.ragione_sociale AS fornitore_nome,
                (SELECT COUNT(*) FROM acquisti_righe r WHERE r.acquisto_id = a.id) AS num_righe,
                (SELECT COALESCE(SUM(r.quantita * r.prezzo * (1 - COALESCE(r.sconto,0)/100.0) * (1 + COALESCE(r.iva,0)/100.0)), 0)
                   FROM acquisti_righe r WHERE r.acquisto_id = a.id) AS totale,
                (SELECT COALESCE(SUM(p.importo), 0) FROM pagamenti p WHERE p.acquisto_id = a.id) AS pagato,
                (SELECT COUNT(*) FROM arrivi_merce am WHERE am.acquisto_id = a.id) AS num_arrivi
         FROM acquisti a LEFT JOIN fornitori f ON a.fornitore_id = f.id
         WHERE COALESCE(a.origine,'')<>'' OR a.note LIKE '%FatturaPA passiva%' OR a.note LIKE '%Importato da XML%'
         ORDER BY a.data_emissione DESC, a.id DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let totale = (r.get::<_, f64>("totale")? * 100.0).round() / 100.0;
            let pagato = (r.get::<_, f64>("pagato")? * 100.0).round() / 100.0;
            Ok(json!({
                "id": r.get::<_, i64>("id")?,
                "numero": r.get::<_, Option<String>>("numero")?,
                "dataEmissione": r.get::<_, Option<String>>("data_emissione")?,
                "fornitoreId": r.get::<_, Option<i64>>("fornitore_id")?,
                "fornitoreNome": r.get::<_, Option<String>>("fornitore_nome")?.unwrap_or_else(|| "—".into()),
                "stato": r.get::<_, Option<String>>("stato")?,
                "origine": r.get::<_, String>("origine")?,
                "numRighe": r.get::<_, i64>("num_righe")?,
                "totale": web::num(totale),
                "importoPagato": web::num(pagato),
                "pagato": totale > 0.0 && pagato >= totale - 0.05,
                "caricatoMagazzino": r.get::<_, i64>("num_arrivi")? > 0,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn providers() -> Json<Value> {
    Json(json!([
        { "id": "aruba", "name": "Aruba Fatturazione Elettronica", "status": "TODO", "docs": "https://fatturazioneelettronica.aruba.it/apidoc/v2/docs.html" },
        { "id": "fic", "name": "Fatture in Cloud", "status": "TODO", "docs": "https://developers.fattureincloud.it/" },
        { "id": "acube", "name": "Acubeapi", "status": "TODO", "docs": "https://docs.invoicing.acubeapi.com/" },
    ]))
}

async fn poll_aruba() -> ApiResult<Json<Value>> {
    // Polling network: in offline le credenziali non sono configurate → stesso
    // errore di Node (pollAruba lancia subito).
    let user = std::env::var("ARUBA_USER").unwrap_or_default();
    let pass = std::env::var("ARUBA_PASS").unwrap_or_default();
    if user.is_empty() || pass.is_empty() {
        return Err(ApiError::Status(StatusCode::INTERNAL_SERVER_ERROR, "ARUBA_USER e ARUBA_PASS non configurati".into()));
    }
    // Con credenziali presenti servirebbe l'integrazione HTTP completa (fuori scope offline).
    Err(ApiError::Status(StatusCode::NOT_IMPLEMENTED, "Polling Aruba non disponibile in edizione offline".into()))
}

async fn poll_provider(Path(provider): Path<String>) -> ApiResult<Json<Value>> {
    if provider == "aruba" {
        // gestito da /poll/aruba; qui non dovrebbe arrivare.
        return Ok(Json(json!({})));
    }
    Err(ApiError::Body(
        StatusCode::NOT_IMPLEMENTED,
        json!({
            "error": format!("Provider \"{provider}\" non ancora implementato"),
            "hint": "Provider supportati attualmente: aruba. Configurare ARUBA_USER e ARUBA_PASS nell'ambiente.",
        }),
    ))
}
