//! /api/sdi-pec — canale PEC verso lo SdI: prova della casella e lettura esiti.
//! L'invio vero e proprio passa da /api/fattura-xml/:id/invia-sdi quando il
//! provider SDI configurato è "PEC" (vedi crate::sdi_pec).

use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::sdi_pec;
use crate::web::tenant_conn;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/test", post(test))
        .route("/controlla", post(controlla))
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
