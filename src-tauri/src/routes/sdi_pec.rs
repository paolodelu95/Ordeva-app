//! /api/sdi-pec — canale PEC verso lo SdI: prova della casella e lettura esiti.
//! L'invio vero e proprio passa da /api/fattura-xml/:id/invia-sdi quando il
//! provider SDI configurato è "PEC" (vedi crate::sdi_pec).

use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::sdi_pec;
use crate::web::tenant_conn;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/test", post(test))
        .route("/controlla", post(controlla))
        .route("/ricezione", get(ricezione).put(imposta_ricezione))
        .route("/ricevuti", get(ricevuti))
        .route("/ricevuti/visti", post(segna_visti))
        .route("/ricevuti/:id/riprova", post(riprova))
        .route("/ricevuti/:id/ignora", post(ignora))
        .route("/ricevuti/:id/file", get(scarica_file))
}

/// Verifica che la casella risponda: login SMTP e login IMAP + INBOX.
/// Non spedisce nessun messaggio.
async fn test(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let cfg = {
        let conn = tenant_conn(&state)?;
        let conn = crate::db::lock_conn(&conn);
        sdi_pec::leggi_config(&conn).map_err(ApiError::bad_request)?
    };
    let cfg_smtp = cfg.clone();
    let smtp = tokio::task::spawn_blocking(move || sdi_pec::prova_smtp(&cfg_smtp))
        .await
        .map_err(|e| ApiError::Internal(anyhow::anyhow!(e.to_string())))?;
    let imap = sdi_pec::prova_imap(&cfg).await;
    let ok = smtp.is_ok() && imap.is_ok();
    Ok(Json(json!({
        "ok": ok,
        "smtp": smtp.err().unwrap_or_default(),
        "imap": imap.err().unwrap_or_default(),
        "destinatario": cfg.destinatario(),
    })))
}

async fn controlla(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    match sdi_pec::controlla_notifiche(&state).await {
        Ok(v) => Ok(Json(v)),
        Err(e) => Err(ApiError::Status(StatusCode::BAD_GATEWAY, e)),
    }
}

// ── ricezione fatture passive ────────────────────────────────────────────────

async fn ricezione(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let (attiva, da_data, ultimo): (i64, String, String) = conn.query_row(
        "SELECT COALESCE(pec_ricezione_attiva,0), COALESCE(pec_ric_da_data,''), COALESCE(pec_ultimo_controllo,'') FROM azienda WHERE id=1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let conta = |esito: &str| -> rusqlite::Result<i64> {
        conn.query_row("SELECT COUNT(*) FROM sdi_file_ricevuti WHERE esito=?1", [esito], |r| r.get(0))
    };
    Ok(Json(json!({
        "attiva": attiva != 0,
        "daData": da_data,
        "ultimoControllo": ultimo,
        "importate": conta("IMPORTATA")?,
        "doppioni": conta("DOPPIONE")?,
        "errori": conta("ERRORE")?,
    })))
}

/// Accende/spegne la ricezione. Accendendola (o cambiando la data di
/// partenza) la casella si rilegge da quella data: i doppioni si saltano.
async fn imposta_ricezione(State(state): State<AppState>, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    let attiva = b.get("attiva").and_then(Value::as_bool).ok_or_else(|| ApiError::bad_request("Campo 'attiva' mancante"))?;
    let da_data = b.get("daData").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if !da_data.is_empty() && !crate::sdi_ricezione::data_valida(&da_data) {
        return Err(ApiError::bad_request("Data di partenza non valida (AAAA-MM-GG)"));
    }
    let da_data = if da_data.is_empty() { format!("{}-01-01", &crate::web::oggi()[..4]) } else { da_data };
    {
        let conn = tenant_conn(&state)?;
        let conn = crate::db::lock_conn(&conn);
        if attiva {
            sdi_pec::leggi_config(&conn).map_err(ApiError::bad_request)?;
            conn.execute(
                "UPDATE azienda SET pec_ric_last_uid = CASE WHEN COALESCE(pec_ricezione_attiva,0)=1 AND pec_ric_da_data=?1 THEN pec_ric_last_uid ELSE 0 END, \
                        pec_ricezione_attiva=1, pec_ric_da_data=?1 WHERE id=1",
                params![da_data],
            )?;
        } else {
            conn.execute("UPDATE azienda SET pec_ricezione_attiva=0 WHERE id=1", [])?;
        }
    }
    ricezione(State(state)).await
}

#[derive(serde::Deserialize)]
struct FiltroRicevuti {
    esito: Option<String>,
}

async fn ricevuti(State(state): State<AppState>, Query(q): Query<FiltroRicevuti>) -> ApiResult<Json<Value>> {
    const ESITI: [&str; 5] = ["DA_IMPORTARE", "IMPORTATA", "DOPPIONE", "ERRORE", "IGNORATO"];
    let esito = q.esito.filter(|e| !e.is_empty());
    if esito.as_deref().is_some_and(|e| !ESITI.contains(&e)) {
        return Err(ApiError::bad_request("Esito non valido"));
    }
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT f.id, f.nome_file, f.sdi_identificativo, f.ricevuto_il, f.esito, f.errore, f.acquisto_id, COALESCE(NULLIF(a.numero_fornitore,''), a.numero), fo.ragione_sociale \
         FROM sdi_file_ricevuti f LEFT JOIN acquisti a ON a.id=f.acquisto_id LEFT JOIN fornitori fo ON fo.id=a.fornitore_id \
         WHERE (?1 IS NULL OR f.esito=?1) ORDER BY f.id DESC LIMIT 500",
    )?;
    let rows = stmt
        .query_map([esito], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "nomeFile": r.get::<_, String>(1)?,
                "identificativoSdi": r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                "ricevutoIl": r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                "esito": r.get::<_, String>(4)?,
                "errore": r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                "acquistoId": r.get::<_, Option<i64>>(6)?,
                "numero": r.get::<_, Option<String>>(7)?,
                "fornitore": r.get::<_, Option<String>>(8)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn riprova(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let mut conn = crate::db::lock_conn(&conn);
    let stato: Option<(String, Option<i64>)> = conn
        .query_row("SELECT esito, acquisto_id FROM sdi_file_ricevuti WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let Some((esito, acquisto)) = stato else {
        return Err(ApiError::not_found("File non trovato"));
    };
    // Già importata e l'acquisto c'è ancora: niente da rifare (e l'esito resta).
    if esito == "IMPORTATA" && acquisto.is_some() {
        return Err(ApiError::conflict("Fattura già importata"));
    }
    match crate::sdi_ricezione::importa_archiviato(&mut conn, id) {
        Ok(e) => Ok(Json(json!({
            "importate": e.importate.iter().map(crate::sdi_ricezione::Importata::json).collect::<Vec<_>>(),
            "doppioni": e.doppioni.len(),
        }))),
        Err(crate::sdi_ricezione::ErroreImport::NonValido(m)) => Err(ApiError::bad_request(m)),
        Err(crate::sdi_ricezione::ErroreImport::Db(e)) => Err(e.into()),
    }
}

async fn scarica_file(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<impl IntoResponse> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let (nome, dati): (String, Vec<u8>) = conn
        .query_row("SELECT nome_file, contenuto FROM sdi_file_ricevuti WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| ApiError::not_found("File non trovato"))?;
    let sicuro: String = nome.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')).collect();
    let tipo = if crate::sdi_ricezione::e_firmato(&nome) { "application/pkcs7-mime" } else { "application/xml" };
    Ok((
        [(header::CONTENT_TYPE, tipo.to_string()), (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{sicuro}\""))],
        dati,
    ))
}

/// Le fatture arrivate dalla PEC sono state viste (pagina Fatture ricevute
/// aperta). `finoAId` è l'acquisto più recente mostrato in elenco.
async fn segna_visti(State(state): State<AppState>, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    let fino_a_id = b
        .get("finoAId")
        .and_then(Value::as_i64)
        .filter(|n| *n >= 0)
        .ok_or_else(|| ApiError::bad_request("Campo 'finoAId' mancante o non valido"))?;
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let n = crate::sdi_ricezione::segna_viste(&conn, fino_a_id)?;
    Ok(Json(json!({ "ok": true, "viste": n })))
}

/// Mette da parte un file PEC che non si potrà importare.
async fn ignora(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    if crate::sdi_ricezione::ignora_file(&conn, id)? == 0 {
        return Err(ApiError::not_found("File non trovato o non in errore"));
    }
    Ok(Json(json!({ "ok": true })))
}
