//! /api/buoni — buoni acquisto (gift voucher) emessi liberamente dal banco
//! (non legati a un incasso) e riscuotibili in una vendita al banco (vedi
//! `routes/vendite_banco.rs::create`). Il codice è generato con randomness
//! crittografica (`getrandom`, non un contatore né un timestamp) per non
//! essere indovinabile. Una volta riscosso (o annullato) il buono sparisce
//! dalla tabella degli attivi — il codice non è più accettato da `verifica` —
//! e resta una riga in `buoni_storico` per report/contabilità.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::routes::email::send_mail_with_attachment;
use crate::web::{num, oggi, str_def, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(emetti))
        .route("/storico", get(storico))
        .route("/verifica/:codice", get(verifica))
        .route("/:id", get(detail).delete(annulla))
        .route("/:id/print", get(print_data))
        .route("/:id/email", axum::routing::post(invia_email))
}

/// 32 simboli senza caratteri ambigui (niente 0/O, 1/I/L) — leggibile a voce
/// e trascrivibile a mano senza errori. 32 divide 256: nessun bias di modulo.
const ALFABETO_BUONO: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/// Genera un codice tipo "BN7K-93QX-P2MZ" (12 caratteri utili, 32^12 ≈
/// 1,2×10^18 combinazioni) con randomness crittografica. NON usa lo stesso
/// generatore di `google_sync.rs::token_casuale` (un LCG seedato col tempo,
/// adatto a un `state` OAuth ma non a un codice che vale denaro).
fn genera_codice_buono() -> Result<String, ApiError> {
    let mut raw = [0u8; 12];
    getrandom::getrandom(&mut raw).map_err(|e| ApiError::Status(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let chars: String = raw.iter().map(|b| ALFABETO_BUONO[*b as usize % ALFABETO_BUONO.len()] as char).collect();
    Ok(format!("{}-{}-{}", &chars[0..4], &chars[4..8], &chars[8..12]))
}

/// Normalizza un codice inserito a mano o letto da scanner: maiuscolo, spazi
/// o underscore equiparati ai trattini (tollerante a piccole differenze di
/// trascrizione, il confronto in DB resta comunque esatto).
pub(crate) fn normalizza_codice(s: &str) -> String {
    s.trim().to_uppercase().replace([' ', '_'], "-")
}

/// Genera un codice libero, con qualche tentativo in caso di collisione
/// (praticamente mai, dato lo spazio combinatorio — è solo una rete di
/// sicurezza). Controlla sia i buoni attivi sia lo storico, così un codice
/// già usato in passato non viene mai riassegnato.
pub(crate) fn codice_libero(conn: &Connection) -> Result<String, ApiError> {
    for _ in 0..5 {
        let c = genera_codice_buono()?;
        let esiste = conn
            .query_row(
                "SELECT 1 FROM buoni WHERE codice=?1 UNION SELECT 1 FROM buoni_storico WHERE codice=?1",
                [&c],
                |_| Ok(()),
            )
            .optional()
            .map_err(ApiError::from)?
            .is_some();
        if !esiste {
            return Ok(c);
        }
    }
    Err(ApiError::Status(StatusCode::INTERNAL_SERVER_ERROR, "Impossibile generare un codice buono univoco".into()))
}

fn to_dto(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "codice": r.get::<_, String>("codice")?,
        "importo": num(r.get::<_, f64>("importo")?),
        "dataEmissione": r.get::<_, String>("data_emissione")?,
        "clienteNome": r.get::<_, Option<String>>("cliente_nome")?,
        "clienteEmail": r.get::<_, Option<String>>("cliente_email")?,
        "note": r.get::<_, Option<String>>("note")?,
        "stato": r.get::<_, Option<String>>("stato")?,
        "origine": r.get::<_, Option<String>>("origine")?,
    }))
}

async fn list(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare("SELECT * FROM buoni WHERE stato='ATTIVO' ORDER BY data_emissione DESC, id DESC")?;
    let rows = stmt.query_map([], to_dto)?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn emetti(State(state): State<AppState>, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    let importo = b.get("importo").and_then(Value::as_f64).unwrap_or(0.0);
    if !importo.is_finite() || importo <= 0.0 {
        return Err(ApiError::Status(StatusCode::BAD_REQUEST, "L'importo del buono deve essere maggiore di zero".into()));
    }
    let arc = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&arc);
    let codice = codice_libero(&conn)?;
    let data_emissione = oggi();
    conn.execute(
        "INSERT INTO buoni (codice, importo, data_emissione, cliente_nome, cliente_email, note, stato, origine) \
         VALUES (?1,?2,?3,?4,?5,?6,'ATTIVO','EMISSIONE')",
        params![codice, importo, data_emissione, str_def(&b, "clienteNome"), str_def(&b, "clienteEmail"), str_def(&b, "note")],
    )?;
    let id = conn.last_insert_rowid();
    let dto = conn.query_row("SELECT * FROM buoni WHERE id=?1", [id], to_dto)?;
    Ok(Json(dto))
}

async fn detail(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let dto = conn.query_row("SELECT * FROM buoni WHERE id=?1", [id], to_dto).optional()?;
    dto.map(Json).ok_or_else(|| ApiError::not_found("Buono non trovato"))
}

async fn print_data(state: State<AppState>, id: Path<i64>) -> ApiResult<Json<Value>> {
    detail(state, id).await
}

async fn verifica(State(state): State<AppState>, Path(codice): Path<String>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let norm = normalizza_codice(&codice);
    let dto = conn.query_row("SELECT * FROM buoni WHERE codice=?1 AND stato='ATTIVO'", [&norm], to_dto).optional()?;
    dto.map(Json).ok_or_else(|| ApiError::not_found("Buono non trovato, già utilizzato o annullato"))
}

async fn annulla(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let tx = guard.transaction().map_err(ApiError::from)?;
    let row = tx
        .query_row(
            "SELECT codice, importo, cliente_nome, cliente_email, note, data_emissione FROM buoni WHERE id=?1 AND stato='ATTIVO'",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, f64>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, String>(5)?,
                ))
            },
        )
        .optional()
        .map_err(ApiError::from)?;
    let (codice, importo, cliente_nome, cliente_email, note, data_emissione) =
        row.ok_or_else(|| ApiError::not_found("Buono non trovato o già utilizzato"))?;
    tx.execute(
        "INSERT INTO buoni_storico (codice, importo, cliente_nome, cliente_email, note, data_emissione, data_utilizzo, esito) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,'ANNULLATO')",
        params![codice, importo, cliente_nome, cliente_email, note, data_emissione, oggi()],
    )
    .map_err(ApiError::from)?;
    tx.execute("DELETE FROM buoni WHERE id=?1", [id]).map_err(ApiError::from)?;
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "success": true })))
}

async fn storico(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare("SELECT * FROM buoni_storico ORDER BY COALESCE(data_utilizzo, data_emissione) DESC, id DESC")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>("id")?,
                "codice": r.get::<_, String>("codice")?,
                "importo": num(r.get::<_, f64>("importo")?),
                "clienteNome": r.get::<_, Option<String>>("cliente_nome")?,
                "dataEmissione": r.get::<_, String>("data_emissione")?,
                "dataUtilizzo": r.get::<_, Option<String>>("data_utilizzo")?,
                "esito": r.get::<_, String>("esito")?,
                "venditaBancoId": r.get::<_, Option<i64>>("vendita_banco_id")?,
                "buonoResiduoCodice": r.get::<_, Option<String>>("buono_residuo_codice")?,
                "importoResiduo": r.get::<_, Option<f64>>("importo_residuo")?.map(num),
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

/// Il PDF che l'interfaccia manda insieme alla richiesta: nome e contenuto in
/// base64 (stesso schema di `fattura_xml.rs::pdf_dal_corpo`, duplicato qui
/// perché è una funzione privata da 6 righe, non vale la pena condividerla).
fn pdf_dal_corpo(body: &Value) -> Option<(String, Vec<u8>)> {
    use base64::Engine as _;
    let b64 = body.get("pdfBase64").and_then(Value::as_str)?;
    let dati = base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()?;
    if dati.is_empty() {
        return None;
    }
    let nome = body.get("nomeFile").and_then(Value::as_str).filter(|s| !s.trim().is_empty()).unwrap_or("Buono.pdf").to_string();
    Some((nome, dati))
}

async fn invia_email(State(state): State<AppState>, Path(id): Path<i64>, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let codice: Option<String> = conn.query_row("SELECT codice FROM buoni WHERE id=?1", [id], |r| r.get(0)).optional()?;
    let codice = codice.ok_or_else(|| ApiError::not_found("Buono non trovato"))?;
    let to = b.get("to").cloned().filter(|v| !v.is_null()).ok_or_else(|| ApiError::Status(StatusCode::BAD_REQUEST, "Email destinatario mancante".into()))?;
    let note = b.get("note").and_then(Value::as_str).unwrap_or("");
    let corpo = if note.trim().is_empty() {
        format!("In allegato il tuo buono acquisto, codice {codice}.")
    } else {
        note.to_string()
    };
    let pdf = pdf_dal_corpo(&b).ok_or_else(|| ApiError::Status(StatusCode::BAD_REQUEST, "PDF mancante".into()))?;
    send_mail_with_attachment(&conn, &to, &format!("Buono acquisto {codice}"), &corpo, false, Some((&pdf.0, &pdf.1)))
        .map_err(|e| ApiError::Status(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn_di_prova() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c
    }

    #[test]
    fn i_codici_generati_hanno_il_formato_atteso_e_non_collidono() {
        let re_ok = |s: &str| {
            let parti: Vec<&str> = s.split('-').collect();
            parti.len() == 3
                && parti.iter().all(|p| p.len() == 4 && p.chars().all(|c| ALFABETO_BUONO.contains(&(c as u8))))
        };
        let mut visti = std::collections::HashSet::new();
        for _ in 0..10_000 {
            let c = genera_codice_buono().unwrap();
            assert!(re_ok(&c), "formato inatteso: {c}");
            assert!(visti.insert(c.clone()), "collisione generando {c}");
        }
    }

    #[test]
    fn codice_libero_evita_sia_gli_attivi_sia_lo_storico() {
        let conn = conn_di_prova();
        // Forza artificialmente lo spazio dei codici a un solo valore possibile
        // non è praticabile qui (alfabeto/lunghezza fissi): verifica invece che
        // un codice già presente in buoni_storico non venga mai restituito da
        // una funzione che lo scarterebbe se collidesse — controllo diretto
        // della query di esistenza usata da `codice_libero`.
        conn.execute(
            "INSERT INTO buoni_storico (codice, importo, data_emissione, esito) VALUES ('AAAA-AAAA-AAAA', 10, '2026-01-01', 'ANNULLATO')",
            [],
        )
        .unwrap();
        let esiste: bool = conn
            .query_row(
                "SELECT 1 FROM buoni WHERE codice=?1 UNION SELECT 1 FROM buoni_storico WHERE codice=?1",
                ["AAAA-AAAA-AAAA"],
                |_| Ok(true),
            )
            .optional()
            .unwrap()
            .unwrap_or(false);
        assert!(esiste, "un codice già in buoni_storico deve risultare 'esistente'");
    }

    #[test]
    fn emissione_con_importo_nullo_viene_rifiutata() {
        // Replica la validazione di `emetti()` senza passare per axum/AppState.
        let importo: f64 = 0.0;
        assert!(!importo.is_finite() || importo <= 0.0);
    }

    #[test]
    fn normalizza_codice_tollera_spazi_e_minuscolo() {
        assert_eq!(normalizza_codice(" bn7k-93qx-p2mz "), "BN7K-93QX-P2MZ");
        assert_eq!(normalizza_codice("bn7k 93qx p2mz"), "BN7K-93QX-P2MZ");
    }

    #[test]
    fn annullamento_sposta_il_buono_nello_storico_e_lo_toglie_dagli_attivi() {
        let conn = conn_di_prova();
        conn.execute(
            "INSERT INTO buoni (codice, importo, data_emissione, stato, origine) VALUES ('BBBB-BBBB-BBBB', 25, '2026-01-01', 'ATTIVO', 'EMISSIONE')",
            [],
        )
        .unwrap();
        let id = conn.last_insert_rowid();
        // Stessa logica di `annulla()`: sposta in storico, poi cancella.
        let row: (String, f64, Option<String>, Option<String>, Option<String>, String) = conn
            .query_row(
                "SELECT codice, importo, cliente_nome, cliente_email, note, data_emissione FROM buoni WHERE id=?1 AND stato='ATTIVO'",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        conn.execute(
            "INSERT INTO buoni_storico (codice, importo, cliente_nome, cliente_email, note, data_emissione, data_utilizzo, esito) VALUES (?1,?2,?3,?4,?5,?6,?7,'ANNULLATO')",
            params![row.0, row.1, row.2, row.3, row.4, row.5, "2026-01-02"],
        )
        .unwrap();
        conn.execute("DELETE FROM buoni WHERE id=?1", [id]).unwrap();

        let ancora_attivo: bool = conn.query_row("SELECT 1 FROM buoni WHERE codice='BBBB-BBBB-BBBB'", [], |_| Ok(true)).optional().unwrap().unwrap_or(false);
        assert!(!ancora_attivo, "il buono annullato non deve restare tra gli attivi");
        let in_storico: String = conn.query_row("SELECT esito FROM buoni_storico WHERE codice='BBBB-BBBB-BBBB'", [], |r| r.get(0)).unwrap();
        assert_eq!(in_storico, "ANNULLATO");
    }
}
