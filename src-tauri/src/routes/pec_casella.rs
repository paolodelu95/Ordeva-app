//! /api/pec — casella PEC integrata (lettura). Vedi crate::pec_casella e
//! crate::pec_imap. La casella cambia solo su richiesta dell'utente: "segna
//! letto", invio (copia in Inviata) e archivio per anno (crate::pec_archivio).

use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use futures_util::FutureExt;
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::pec_archivio as archivio;
use crate::pec_casella::{self as casella, Filtro};
use crate::pec_imap::{self as imap, Ritenta, NON_TROVATO};
use crate::sdi_pec::PecConfig;
use crate::web::tenant_conn;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/cartelle", get(cartelle))
        .route("/messaggi", get(messaggi))
        .route("/messaggio", get(messaggio))
        .route("/allegato", get(allegato))
        .route("/allegato/importa", post(importa_allegato))
        .route("/letto", post(segna_letto))
        .route("/archivio", get(archivio_anni).post(archivia))
        // Allegati in base64 fino al limite PEC di 30 MB (+ un terzo di codifica).
        .route("/invia", post(invia).layer(axum::extract::DefaultBodyLimit::max(45 * 1024 * 1024)))
}

fn config(state: &AppState) -> ApiResult<PecConfig> {
    let conn = tenant_conn(state)?;
    let conn = crate::db::lock_conn(&conn);
    crate::sdi_pec::leggi_config(&conn).map_err(ApiError::bad_request)
}

/// Errori IMAP: messaggio per l'utente, mai dettagli interni. Il server PEC
/// irraggiungibile è un 502, un messaggio sparito un 404.
fn errore_imap(e: String) -> ApiError {
    if e == NON_TROVATO {
        ApiError::not_found(e)
    } else {
        ApiError::Status(StatusCode::BAD_GATEWAY, e)
    }
}

/// Nome cartella dal client: lo si rimanda al server IMAP tra virgolette
/// (async-imap rifiuta gli a capo); qui si scartano valori assurdi.
fn cartella_valida(c: &str) -> ApiResult<String> {
    let c = c.trim();
    if c.is_empty() || c.len() > 300 || c.chars().any(char::is_control) {
        return Err(ApiError::bad_request("Cartella non valida"));
    }
    Ok(c.to_string())
}

fn uid_valido(uid: u32) -> ApiResult<u32> {
    if uid == 0 {
        return Err(ApiError::bad_request("Messaggio non valido"));
    }
    Ok(uid)
}

async fn cartelle(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let cfg = config(&state)?;
    let elenco = imap::con_sessione(&cfg, Ritenta::Si, |s| imap::cartelle(s).boxed()).await.map_err(errore_imap)?;
    Ok(Json(json!({ "cartelle": elenco, "indirizzo": cfg.indirizzo })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FiltroElenco {
    cartella: String,
    #[serde(default)]
    pagina: usize,
    per_pagina: Option<usize>,
    #[serde(default)]
    cerca: String,
    #[serde(default)]
    filtro: String,
}

async fn messaggi(State(state): State<AppState>, Query(q): Query<FiltroElenco>) -> ApiResult<Json<Value>> {
    let cartella = cartella_valida(&q.cartella)?;
    let filtro = Filtro::da_testo(&q.filtro).ok_or_else(|| ApiError::bad_request("Filtro non valido"))?;
    if q.pagina > 100_000 {
        return Err(ApiError::bad_request("Pagina non valida"));
    }
    let criterio = casella::criterio_ricerca(filtro, &q.cerca);
    let per_pagina = q.per_pagina.unwrap_or(50);
    let cfg = config(&state)?;
    let pagina = imap::con_sessione(&cfg, Ritenta::Si, |s| {
        let (c, k, pagina) = (cartella.clone(), criterio.clone(), q.pagina);
        async move { imap::elenco(s, &c, &k, pagina, per_pagina).await }.boxed()
    })
        .await
        .map_err(errore_imap)?;
    Ok(Json(serde_json::to_value(pagina).map_err(|e| ApiError::Internal(e.into()))?))
}

#[derive(Deserialize)]
struct QualeMessaggio {
    cartella: String,
    uid: u32,
}

async fn scarica(state: &AppState, cartella: &str, uid: u32) -> ApiResult<Vec<u8>> {
    let cartella = cartella_valida(cartella)?;
    let uid = uid_valido(uid)?;
    let cfg = config(state)?;
    imap::con_sessione(&cfg, Ritenta::Si, |s| {
        let c = cartella.clone();
        async move { imap::scarica(s, &c, uid).await }.boxed()
    }).await.map_err(errore_imap)
}

/// Cliente o fornitore con questo indirizzo (email o PEC), per il link alla scheda.
fn contatto(conn: &Connection, indirizzo: &str) -> Option<Value> {
    let addr = indirizzo.trim().to_lowercase();
    if addr.contains('@') {
        for (tabella, tipo) in [("fornitori", "fornitore"), ("clienti", "cliente")] {
            let trovato: Option<(i64, String)> = conn
                .query_row(
                    &format!(
                        "SELECT id, ragione_sociale FROM {tabella}
                         WHERE COALESCE(nascosto,0)=0 AND (lower(trim(email))=?1 OR lower(trim(pec))=?1) ORDER BY id LIMIT 1"
                    ),
                    [&addr],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .ok()
                .flatten();
            if let Some((id, nome)) = trovato {
                return Some(json!({ "tipo": tipo, "id": id, "nome": nome }));
            }
        }
    }
    None
}

async fn messaggio(State(state): State<AppState>, Query(q): Query<QualeMessaggio>) -> ApiResult<Json<Value>> {
    let raw = scarica(&state, &q.cartella, q.uid).await?;
    let d = casella::apri(&raw).ok_or_else(|| ApiError::Status(StatusCode::UNPROCESSABLE_ENTITY, "Messaggio non leggibile".into()))?;
    let mut out = serde_json::to_value(&d).map_err(|e| ApiError::Internal(e.into()))?;
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    // Solo dal mittente certificato dal gestore: il From lo sceglie chi scrive, e
    // "Fornitore: Rossi Srl" accanto a una fattura falsa la farebbe sembrare vera.
    out["contatto"] = d.mittente_certificato.as_deref().and_then(|m| contatto(&conn, m)).unwrap_or(Value::Null);
    out["uid"] = json!(q.uid);
    Ok(Json(out))
}

#[derive(Deserialize)]
struct QualeAllegato {
    cartella: String,
    uid: u32,
    indice: usize,
}

async fn prendi_allegato(state: &AppState, q: &QualeAllegato) -> ApiResult<(String, Vec<u8>)> {
    let raw = scarica(state, &q.cartella, q.uid).await?;
    let (nome, _tipo, dati) = casella::allegato(&raw, q.indice).ok_or_else(|| ApiError::not_found("Allegato non trovato"))?;
    Ok((nome, dati))
}

/// Nome file per Content-Disposition: niente virgolette, barre o a capo.
fn nome_sicuro(nome: &str) -> String {
    let s: String = nome
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | ' ' | '(' | ')') { c } else { '_' })
        .take(150)
        .collect();
    let s = s.trim().trim_start_matches('.').to_string();
    if s.is_empty() { "allegato".into() } else { s }
}

/// Sempre come download binario: un allegato HTML o SVG servito "inline"
/// dall'origine dell'app potrebbe eseguire script con i suoi permessi.
async fn allegato(State(state): State<AppState>, Query(q): Query<QualeAllegato>) -> ApiResult<impl IntoResponse> {
    let (nome, dati) = prendi_allegato(&state, &q).await?;
    let nome = nome_sicuro(&nome);
    let ascii: String = nome.chars().map(|c| if c.is_ascii() { c } else { '_' }).collect();
    let utf8: String = nome
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-') { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect();
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{utf8}")),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
            (header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox".to_string()),
        ],
        dati,
    ))
}

#[derive(Deserialize)]
struct CorpoAllegato {
    cartella: String,
    uid: u32,
    indice: usize,
}

/// "Importa come fattura": l'allegato XML (o .p7m) diventa un acquisto come
/// con l'import manuale, doppioni compresi.
async fn importa_allegato(State(state): State<AppState>, Json(b): Json<CorpoAllegato>) -> ApiResult<Json<Value>> {
    let q = QualeAllegato { cartella: b.cartella, uid: b.uid, indice: b.indice };
    let (nome, dati) = prendi_allegato(&state, &q).await?;
    let xml = crate::sdi_ricezione::decodifica(&dati, &nome).map_err(ApiError::bad_request)?;
    crate::routes::sdi_passive::importa_e_rispondi(&state, &xml)
}

#[derive(Deserialize)]
struct CorpoLetto {
    cartella: String,
    uid: u32,
    letto: bool,
}

async fn segna_letto(State(state): State<AppState>, Json(b): Json<CorpoLetto>) -> ApiResult<Json<Value>> {
    let cartella = cartella_valida(&b.cartella)?;
    let uid = uid_valido(b.uid)?;
    let cfg = config(&state)?;
    imap::con_sessione(&cfg, Ritenta::Si, |s| {
        let c = cartella.clone();
        async move { imap::segna_letto(s, &c, uid, b.letto).await }.boxed()
    }).await.map_err(errore_imap)?;
    Ok(Json(json!({ "success": true })))
}

// ── archivio per anno ────────────────────────────────────────────────────────

fn anno_corrente() -> i32 {
    crate::web::oggi()[..4].parse().unwrap_or(0)
}

/// Quanti messaggi ci sono per ogni anno concluso (non cambia nulla).
async fn archivio_anni(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let cfg = config(&state)?;
    let corrente = anno_corrente();
    let (anni, inviata) = imap::con_sessione(&cfg, Ritenta::Si, |s| {
        async move {
            let inviata = imap::cartella_inviata(&imap::cartelle(s).await?).map(|c| c.etichetta.clone());
            Ok((archivio::anni(s, corrente).await?, inviata))
        }
        .boxed()
    })
    .await
    .map_err(errore_imap)?;
    // Anni che la ricezione fatture non copre: da archiviati non li leggerebbe più.
    let mut fuori_ricezione = Vec::new();
    for a in &anni {
        if limite_archivio(&state, a.anno).map_err(|e| ApiError::Internal(anyhow::anyhow!(e)))?.is_none() {
            fuori_ricezione.push(a.anno);
        }
    }
    Ok(Json(json!({ "anni": anni, "cartellaInviata": inviata, "fuoriRicezione": fuori_ricezione })))
}

fn limite_archivio(state: &AppState, anno: i32) -> Result<Option<archivio::Limite>, String> {
    let conn = tenant_conn(state).map_err(|_| "Database non disponibile".to_string())?;
    let conn = crate::db::lock_conn(&conn);
    let limite = crate::sdi_pec::limite_archivio(&conn, anno)?;
    Ok(limite.map(|(uid, uid_validity)| archivio::Limite { uid, uid_validity }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CorpoArchivio {
    anno: i32,
    #[serde(default)]
    anche_inviata: bool,
}

/// Sposta un blocco di messaggi; il client ripete finché `finito`.
async fn archivia(State(state): State<AppState>, Json(b): Json<CorpoArchivio>) -> ApiResult<Json<Value>> {
    if b.anno < 2000 || b.anno >= anno_corrente() {
        return Err(ApiError::bad_request("Si archiviano solo gli anni conclusi"));
    }
    let cfg = config(&state)?;
    // Mai ripetuta da sola: dopo un errore decide l'utente.
    let esito = imap::con_sessione(&cfg, Ritenta::No, |s| {
        let state = state.clone();
        async move { archivio::archivia_blocco(s, b.anno, b.anche_inviata, move || limite_archivio(&state, b.anno)).await }.boxed()
    })
    .await
    .map_err(errore_imap)?;
    Ok(Json(serde_json::to_value(esito).map_err(|e| ApiError::Internal(e.into()))?))
}

// ── scrittura ────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
struct AllegatoInviato {
    nome: String,
    base64: String,
}

#[derive(Deserialize)]
struct AllegatiDa {
    cartella: String,
    uid: u32,
    indici: Vec<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CorpoInvio {
    a: Vec<String>,
    #[serde(default)]
    cc: Vec<String>,
    oggetto: String,
    #[serde(default)]
    testo: String,
    /// Messaggio a cui si risponde: per In-Reply-To/References.
    in_risposta_a: Option<QualeMessaggio>,
    /// Allegati presi dal disco (o documenti Ordeva) dal client.
    #[serde(default)]
    allegati: Vec<AllegatoInviato>,
    /// Inoltro: allegati presi dal messaggio originale, direttamente dal server.
    allegati_da: Option<AllegatiDa>,
}

const MAX_ALLEGATI: usize = 30;

/// Nuovo messaggio, risposta o inoltro dalla casella PEC. Il mittente è la
/// casella configurata. Dopo l'invio, copia in Inviata (se non riesce il
/// messaggio è comunque partito: lo si dice, non è un errore).
async fn invia(State(state): State<AppState>, Json(b): Json<CorpoInvio>) -> ApiResult<Json<Value>> {
    use base64::Engine;
    let n_da = b.allegati_da.as_ref().map_or(0, |d| d.indici.len());
    if b.allegati.len() + n_da > MAX_ALLEGATI {
        return Err(ApiError::bad_request(format!("Troppi allegati (massimo {MAX_ALLEGATI})")));
    }
    let mut allegati = Vec::with_capacity(b.allegati.len() + n_da);
    for a in &b.allegati {
        let dati = base64::engine::general_purpose::STANDARD
            .decode(a.base64.trim())
            .map_err(|_| ApiError::bad_request(format!("Allegato non leggibile: {}", crate::pec_invio::nome_allegato(&a.nome))))?;
        allegati.push((a.nome.clone(), dati));
    }
    if let Some(d) = &b.allegati_da {
        let raw = scarica(&state, &d.cartella, d.uid).await?;
        for &i in &d.indici {
            let (nome, _tipo, dati) = casella::allegato(&raw, i).ok_or_else(|| ApiError::not_found("Allegato non trovato"))?;
            allegati.push((nome, dati));
        }
    }
    let in_risposta_a = match &b.in_risposta_a {
        Some(q) => {
            // Serve solo a tenere insieme la conversazione: se l'originale nel
            // frattempo è stato spostato o cancellato, la risposta parte lo stesso.
            let raw = scarica(&state, &q.cartella, q.uid).await.ok();
            raw.and_then(|r| casella::apri(&r)).map(|d| d.message_id)
        }
        None => None,
    };
    let cfg = config(&state)?;
    let bozza = crate::pec_invio::Bozza { a: b.a, cc: b.cc, oggetto: b.oggetto, testo: b.testo, in_risposta_a, allegati };
    let (email, grezzo) = crate::pec_invio::costruisci(&cfg.indirizzo, &bozza).map_err(ApiError::bad_request)?;

    let cfg_smtp = cfg.clone();
    tokio::task::spawn_blocking(move || crate::sdi_pec::invia_smtp(&cfg_smtp, &email))
        .await
        .map_err(|e| ApiError::Internal(anyhow::anyhow!(e.to_string())))?
        .map_err(|e| ApiError::Status(StatusCode::BAD_GATEWAY, e))?;

    let grezzo = std::sync::Arc::new(grezzo);
    let copia = imap::con_sessione(&cfg, Ritenta::No, |s| {
        let g = grezzo.clone();
        async move { imap::salva_in_inviata(s, &g).await }.boxed()
    })
    .await;
    let (cartella, avviso) = match copia {
        Ok(Some(c)) => (Some(c), None),
        Ok(None) => (None, Some("Messaggio inviato. Nella casella non c'è una cartella Inviata: la copia non è stata salvata.".to_string())),
        Err(e) => {
            tracing::warn!("[pec-casella] copia in Inviata: {e}");
            (None, Some(format!("Messaggio inviato, ma la copia in Inviata non è stata salvata: {e}")))
        }
    };
    Ok(Json(json!({ "ok": true, "cartellaInviata": cartella, "avviso": avviso })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nomi_file_e_cartelle() {
        assert_eq!(nome_sicuro("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(nome_sicuro("Fattura \"12\".pdf\r\n"), "Fattura _12_.pdf__");
        assert_eq!(nome_sicuro("..."), "allegato");
        assert!(cartella_valida("INBOX").is_ok());
        assert!(cartella_valida("A\r\nB").is_err());
        assert!(cartella_valida("  ").is_err());
        assert!(uid_valido(0).is_err());
    }
}
