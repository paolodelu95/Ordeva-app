//! /api/azienda — parità con routes/azienda.js (riga singleton id=1).
//! In offline l'utente è OWNER: i segreti SMTP/SDI restano mascherati nel GET
//! (come Node, dove la maschera cade solo per SUPERADMIN/ADMIN).

use axum::{
    extract::State,
    routing::{get, put},
    Json, Router,
};
use rusqlite::{params, OptionalExtension, Row};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::ApiResult;
use crate::web::{num, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(get_azienda).put(put_azienda))
        .route("/notifiche", put(put_notifiche))
}

/// PUT /api/azienda/notifiche — salva SOLO la configurazione degli avvisi.
///
/// Serve a poter accendere o spegnere un avviso (dal dialog delle fatture da
/// saldare, o dalla sezione Impostazioni) senza rispedire tutta l'anagrafica
/// aziendale: il PUT completo riscrive ogni colonna, segreti compresi, e da
/// un dialog qualunque non c'è modo di farlo senza rischiare di sovrascrivere
/// dati che quel dialog non conosce.
async fn put_notifiche(
    State(state): State<AppState>,
    Json(cfg): Json<Value>,
) -> ApiResult<Json<Value>> {
    let testo = if cfg.is_object() { cfg.to_string() } else { "{}".to_string() };
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    // La riga azienda c'è sempre dopo il primo avvio; se mancasse, l'UPDATE non
    // tocca nulla e l'avviso resta col suo default (acceso): nessun danno.
    conn.execute("UPDATE azienda SET notifiche_config=?1 WHERE id=1", params![testo])?;
    Ok(Json(json!({ "ok": true })))
}

async fn get_azienda(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut dto = conn
        .query_row("SELECT * FROM azienda WHERE id=1", [], |r| Ok(to_dto(r)))
        .optional()?;
    // Le password stanno cifrate in segreti_locali, non più nelle colonne.
    if let Some(d) = dto.as_mut() {
        for (campo, nome) in PASSWORD_POSTA {
            let letto = crate::segreti::leggi(&conn, crate::segreti::chiave(), nome);
            d[campo] = json!(if letto.valore.is_empty() { "" } else { MASK });
            d[format!("{campo}DaReinserire")] = json!(letto.da_reinserire);
        }
    }
    // include_secrets=false: in offline l'utente è OWNER, non SUPERADMIN/ADMIN.
    Ok(Json(dto.unwrap_or_else(|| json!({}))))
}

/// Campo del form e nome in `segreti` delle password di posta.
const PASSWORD_POSTA: [(&str, &str); 2] = [("smtpPass", "smtp_pass"), ("pecPass", "pec_pass")];

async fn put_azienda(
    State(state): State<AppState>,
    Json(a): Json<Value>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);

    // Il GET restituisce i segreti mascherati e il form li rimanda indietro così
    // come sono: se arriva la maschera si tiene il valore salvato, altrimenti al
    // primo "Salva" la password vera verrebbe sostituita da "••••••••".
    let (smtp_pass_db, sdi_key_db, pec_pass_db): (String, String, String) = conn
        .query_row(
            "SELECT COALESCE(smtp_pass,''), COALESCE(sdi_api_key,''), COALESCE(pec_pass,'') FROM azienda WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .unwrap_or_default();
    // Le password di posta non passano dall'UPDATE (finirebbero in chiaro nel
    // database anche solo per un istante): le colonne restano com'erano e
    // ci pensa `segreti::salva` qui sotto.
    let (smtp_pass, pec_pass) = (smtp_pass_db, pec_pass_db);
    let sdi_api_key = secret(&a, "sdiApiKey", sdi_key_db);
    let ch = crate::segreti::chiave();
    let prima: Vec<crate::segreti::Letto> =
        PASSWORD_POSTA.iter().map(|(_, nome)| crate::segreti::leggi(&conn, ch, nome)).collect();
    let nuove: Vec<Option<&str>> =
        PASSWORD_POSTA.iter().map(|(campo, _)| a.get(*campo).and_then(Value::as_str).filter(|v| *v != MASK)).collect();
    if ch.is_none() && nuove.iter().any(|v| v.is_some_and(|v| !v.is_empty())) {
        return Err(crate::error::ApiError::bad_request(
            "Su questo computer Ordeva non riesce a proteggere le password: riavvia l'app e riprova.",
        ));
    }

    let sdi_provider = pick(&a, "sdiProvider", SDI_PROVIDERS, "GENERICO");
    let email_mode = pick(
        &a,
        "emailMode",
        &["SMTP", "MAILTO", "WEBMAIL_GMAIL", "WEBMAIL_OUTLOOK"],
        "SMTP",
    );

    conn.execute(
        "UPDATE azienda SET ragione_sociale=?1, indirizzo=?2, cap=?3, citta=?4, provincia=?5, stato=?6, \
         p_iva=?7, cod_fiscale=?8, email=?9, telefono=?10, pec=?11, sdi=?12, banca=?13, iban=?14, logo=?15, \
         smtp_host=?16, smtp_port=?17, smtp_user=?18, smtp_pass=?19, smtp_from=?20, smtp_secure=?21, \
         sdi_api_url=?22, sdi_api_key=?23, sdi_provider=?24, \
         riordino_automatico=?25, multi_utente_attivo=?26, \
         numerazione_annuale=?27, numero_prefissi=CASE WHEN ?50 THEN ?28 ELSE numero_prefissi END, \
         template_config=CASE WHEN ?51 THEN ?29 ELSE template_config END, \
         notifiche_config=CASE WHEN ?52 THEN ?30 ELSE notifiche_config END, email_corpo_documento=?31, email_mode=?32, \
         lock_documenti_default=?33, \
         regime_fiscale=?34, ritenuta_aliquota_default=?35, ritenuta_causale_default=?36, ritenuta_tipo_default=?37, \
         cassa_tipo_default=?38, cassa_aliquota_default=?39, cassa_iva_default=?40, \
         decimali_prezzo=?41, allega_pdf_sdi=?42, \
         pec_user=?43, pec_pass=?44, pec_smtp_host=?45, pec_smtp_port=?46, pec_imap_host=?47, pec_imap_port=?48, \
         sdi_pec_destinatario=?49 \
         WHERE id=1",
        params![
            raw_str(&a, "ragioneSociale"),
            raw_str(&a, "indirizzo"),
            raw_str(&a, "cap"),
            raw_str(&a, "citta"),
            raw_str(&a, "provincia"),
            raw_str(&a, "stato"),
            raw_str(&a, "pIva"),
            raw_str(&a, "codFiscale"),
            raw_str(&a, "email"),
            raw_str(&a, "telefono"),
            raw_str(&a, "pec"),
            raw_str(&a, "sdi"),
            raw_str(&a, "banca"),
            raw_str(&a, "iban"),
            str_or_empty(&a, "logo"),
            str_or_empty(&a, "smtpHost"),
            int_or(&a, "smtpPort", 587),
            str_or_empty(&a, "smtpUser"),
            smtp_pass,
            str_or_empty(&a, "smtpFrom"),
            flag(&a, "smtpSecure"),
            str_or_empty(&a, "sdiApiUrl"),
            sdi_api_key,
            sdi_provider,
            flag(&a, "riordinoAutomatico"),
            flag(&a, "multiUtenteAttivo"),
            flag(&a, "numerazioneAnnuale"),
            json_string_or(&a, "numeroPrefissi", "{}"),
            json_opt(&a, "templateConfig"),
            json_opt(&a, "notificheConfig"),
            opt_text(&a, "emailCorpoDocumento"),
            email_mode,
            lock_default(&a),
            str_or_default(&a, "regimeFiscale", "RF01"),
            num_or_zero(&a, "ritenutaAliquotaDefault"),
            str_or_empty(&a, "ritenutaCausaleDefault"),
            str_or_default(&a, "ritenutaTipoDefault", "RT02"),
            str_or_empty(&a, "cassaTipoDefault"),
            num_or_zero(&a, "cassaAliquotaDefault"),
            num_or_zero(&a, "cassaIvaDefault"),
            decimali_prezzo(&a),
            // Copia di cortesia in PDF dentro la fattura elettronica: accesa di
            // serie, perché è quasi sempre quello che si vuole.
            i64::from(a.get("allegaPdfSdi").and_then(Value::as_bool).unwrap_or(true)),
            str_or_empty(&a, "pecUser").trim().to_string(),
            pec_pass,
            str_or_empty(&a, "pecSmtpHost").trim().to_string(),
            int_or(&a, "pecSmtpPort", 465),
            str_or_empty(&a, "pecImapHost").trim().to_string(),
            int_or(&a, "pecImapPort", 993),
            str_or_empty(&a, "sdiPecDestinatario").trim().to_lowercase(),
            // Assente = chi salva non lo conosce: resta com'era. Vuoto = svuota.
            a.get("numeroPrefissi").is_some(),
            a.get("templateConfig").is_some(),
            a.get("notificheConfig").is_some(),
        ],
    )?;
    // Password di posta: cifrate per questo computer (segreti.rs).
    // - maschera / assente = invariata: si risalva il valore di prima, così resta
    //   legata al server anche se nelle impostazioni è cambiato;
    // - vuota = togli, tranne quando qui è da reinserire: il campo era vuoto perché
    //   questo PC non la legge, e cancellarla la toglierebbe anche agli altri.
    for (((_, nome), prima), nuova) in PASSWORD_POSTA.iter().zip(&prima).zip(&nuove) {
        let valore = match nuova {
            None if prima.valore.is_empty() => continue,
            None => prima.valore.as_str(),
            Some("") if prima.da_reinserire => continue,
            Some(v) => v,
        };
        crate::segreti::salva(&conn, ch, nome, valore)?;
    }
    Ok(Json(json!({ "success": true })))
}

// ── toDto (segreti mascherati) ───────────────────────────────────────────────

fn to_dto(r: &Row) -> Value {
    let g = |k: &str| r.get::<_, Option<String>>(k).ok().flatten();
    let gi = |k: &str| r.get::<_, Option<i64>>(k).ok().flatten();
    let gf = |k: &str| r.get::<_, Option<f64>>(k).ok().flatten();

    let smtp_pass = g("smtp_pass").unwrap_or_default();
    let sdi_api_key = g("sdi_api_key").unwrap_or_default();
    let masked_pass = if smtp_pass.is_empty() { "" } else { MASK };
    let masked_key = if sdi_api_key.is_empty() { "" } else { MASK };
    let pec_pass = g("pec_pass").unwrap_or_default();
    let masked_pec = if pec_pass.is_empty() { "" } else { MASK };

    let mut dto = json!({
        "id": gi("id"),
        "ragioneSociale": g("ragione_sociale"),
        "indirizzo": g("indirizzo"),
        "cap": g("cap"), "citta": g("citta"), "provincia": g("provincia"), "stato": g("stato"),
        "pIva": g("p_iva"), "codFiscale": g("cod_fiscale"),
        "email": g("email"), "telefono": g("telefono"), "pec": g("pec"), "sdi": g("sdi"),
        "banca": g("banca"), "iban": g("iban"), "logo": g("logo").unwrap_or_default(),
        "smtpHost": g("smtp_host").unwrap_or_default(),
        "smtpPort": gi("smtp_port").filter(|&v| v != 0).unwrap_or(587),
        "smtpUser": g("smtp_user").unwrap_or_default(),
        "smtpPass": masked_pass,
        "smtpFrom": g("smtp_from").unwrap_or_default(),
        "smtpSecure": gi("smtp_secure") == Some(1),
        "sdiApiUrl": g("sdi_api_url").unwrap_or_default(),
        "sdiApiKey": masked_key,
        "sdiProvider": valid_in(g("sdi_provider"), SDI_PROVIDERS, "GENERICO"),
        "riordinoAutomatico": gi("riordino_automatico") == Some(1),
        "multiUtenteAttivo": gi("multi_utente_attivo") == Some(1),
        "numerazioneAnnuale": gi("numerazione_annuale").unwrap_or(1) != 0,
        "numeroPrefissi": parse_json(g("numero_prefissi"), json!({})),
        "templateConfig": parse_json(g("template_config"), Value::Null),
        "notificheConfig": parse_json(g("notifiche_config"), Value::Null),
        "emailCorpoDocumento": g("email_corpo_documento").unwrap_or_default(),
        "emailMode": valid_in(g("email_mode"), &["SMTP","MAILTO","WEBMAIL_GMAIL","WEBMAIL_OUTLOOK"], "SMTP"),
        "lockDocumentiDefault": gi("lock_documenti_default").unwrap_or(1) != 0,
        "regimeFiscale": g("regime_fiscale").filter(|s| !s.is_empty()).unwrap_or_else(|| "RF01".into()),
        "ritenutaAliquotaDefault": num(gf("ritenuta_aliquota_default").unwrap_or(0.0)),
        "ritenutaCausaleDefault": g("ritenuta_causale_default").unwrap_or_default(),
        "ritenutaTipoDefault": g("ritenuta_tipo_default").filter(|s| !s.is_empty()).unwrap_or_else(|| "RT02".into()),
        "cassaTipoDefault": g("cassa_tipo_default").unwrap_or_default(),
        "cassaAliquotaDefault": num(gf("cassa_aliquota_default").unwrap_or(0.0)),
        "cassaIvaDefault": num(gf("cassa_iva_default").unwrap_or(0.0)),
        "decimaliPrezzo": gi("decimali_prezzo").filter(|&v| v == 2 || v == 3).unwrap_or(2),
        "allegaPdfSdi": gi("allega_pdf_sdi").unwrap_or(1) != 0,
    });
    // Canale PEC verso lo SdI: oggetto separato perché un unico json! con tutti i
    // campi supera il limite di ricorsione della macro.
    let pec = json!({
        "pecUser": g("pec_user").unwrap_or_default(),
        "pecPass": masked_pec,
        "pecSmtpHost": g("pec_smtp_host").unwrap_or_default(),
        "pecSmtpPort": gi("pec_smtp_port").filter(|&v| v != 0).unwrap_or(465),
        "pecImapHost": g("pec_imap_host").unwrap_or_default(),
        "pecImapPort": gi("pec_imap_port").filter(|&v| v != 0).unwrap_or(993),
        "sdiPecDestinatario": g("sdi_pec_destinatario").unwrap_or_default(),
        "pecUltimoControllo": g("pec_ultimo_controllo").unwrap_or_default(),
    });
    if let (Some(o), Value::Object(p)) = (dto.as_object_mut(), pec) {
        o.extend(p);
    }
    dto
}

// ── helper di binding/lettura specifici di azienda ───────────────────────────

/// Come il GET mostra un segreto già salvato.
const MASK: &str = "••••••••";
/// Canali di invio allo SdI: intermediari via API, oppure PEC diretta.
const SDI_PROVIDERS: &[&str] = &["FIC", "ARUBA", "GENERICO", "PEC"];

/// Segreto dal body: se assente o uguale alla maschera del GET tiene quello salvato.
fn secret(a: &Value, key: &str, attuale: String) -> String {
    match a.get(key).and_then(Value::as_str) {
        Some(v) if v != MASK => v.to_string(),
        _ => attuale,
    }
}

/// Stringa grezza (anche null) — come `a.campo` passato direttamente a better-sqlite3.
fn raw_str(a: &Value, key: &str) -> Option<String> {
    a.get(key).and_then(Value::as_str).map(str::to_string)
}
fn str_or_empty(a: &Value, key: &str) -> String {
    a.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}
fn str_or_default(a: &Value, key: &str, d: &str) -> String {
    let s = str_or_empty(a, key);
    if s.is_empty() {
        d.to_string()
    } else {
        s
    }
}
fn flag(a: &Value, key: &str) -> i64 {
    if matches!(a.get(key), Some(Value::Bool(true))) {
        1
    } else {
        0
    }
}
fn int_or(a: &Value, key: &str, d: i64) -> i64 {
    a.get(key).and_then(Value::as_i64).filter(|&v| v != 0).unwrap_or(d)
}
fn num_or_zero(a: &Value, key: &str) -> f64 {
    a.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}
/// `a.campo ?? null` per le TEXT che distinguono assente da vuoto.
fn opt_text(a: &Value, key: &str) -> Option<String> {
    match a.get(key) {
        Some(Value::String(s)) => Some(s.clone()),
        _ => None,
    }
}
/// `JSON.stringify(a.campo || {})` → sempre una stringa.
fn json_string_or(a: &Value, key: &str, d: &str) -> String {
    match a.get(key) {
        Some(v) if !v.is_null() => v.to_string(),
        _ => d.to_string(),
    }
}
/// `a.campo ? JSON.stringify(a.campo) : null` (oggetti/array sono truthy, anche vuoti).
fn json_opt(a: &Value, key: &str) -> Option<String> {
    match a.get(key) {
        Some(v) if is_truthy(v) => Some(v.to_string()),
        _ => None,
    }
}
fn is_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|x| x != 0.0).unwrap_or(true),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}
/// `a.lockDocumentiDefault === false ? 0 : 1` (default 1).
fn lock_default(a: &Value) -> i64 {
    if matches!(a.get("lockDocumentiDefault"), Some(Value::Bool(false))) {
        0
    } else {
        1
    }
}
/// `a.decimaliPrezzo` valido solo se 2 o 3, altrimenti default 2.
fn decimali_prezzo(a: &Value) -> i64 {
    match a.get("decimaliPrezzo").and_then(Value::as_i64) {
        Some(v) if v == 2 || v == 3 => v,
        _ => 2,
    }
}
fn pick(a: &Value, key: &str, allowed: &[&str], d: &str) -> String {
    let v = str_or_empty(a, key);
    if allowed.contains(&v.as_str()) {
        v
    } else {
        d.to_string()
    }
}
fn valid_in(v: Option<String>, allowed: &[&str], d: &str) -> String {
    match v {
        Some(s) if allowed.contains(&s.as_str()) => s,
        _ => d.to_string(),
    }
}
fn parse_json(s: Option<String>, default: Value) -> Value {
    match s {
        Some(s) if !s.is_empty() => serde_json::from_str(&s).unwrap_or(default),
        _ => default,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    async fn chiama(state: &AppState, method: &str, body: Option<Value>) -> Value {
        let router = crate::server::build_router(state.clone());
        let req = Request::builder()
            .method(method)
            .uri("/api/azienda")
            .header("content-type", "application/json")
            .body(body.map(|b| Body::from(b.to_string())).unwrap_or_else(Body::empty))
            .unwrap();
        let res = router.oneshot(req).await.unwrap();
        let b = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        serde_json::from_slice(&b).unwrap_or(Value::Null)
    }

    fn segreti(state: &AppState) -> (String, String) {
        let conn = tenant_conn(state).unwrap();
        let conn = conn.lock().unwrap();
        let sdi: String = conn.query_row("SELECT sdi_api_key FROM azienda WHERE id=1", [], |r| r.get(0)).unwrap();
        (crate::segreti::leggi(&conn, crate::segreti::chiave(), "smtp_pass").valore, sdi)
    }

    /// Il form rimanda i segreti mascherati com'erano nel GET: salvare di nuovo
    /// non deve sostituire la password vera con la maschera.
    #[tokio::test]
    async fn risalvare_con_i_segreti_mascherati_li_conserva() {
        let dir = std::env::temp_dir().join(format!(
            "ordeva-azienda-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        let state = AppState::init(dir.clone(), dir.join("ordeva.json")).unwrap();

        let mut a = chiama(&state, "GET", None).await;
        a["smtpPass"] = json!("smtp-vera");
        a["sdiApiKey"] = json!("chiave-vera");
        chiama(&state, "PUT", Some(a)).await;
        assert_eq!(segreti(&state), ("smtp-vera".into(), "chiave-vera".into()));

        // Come fa la schermata Impostazioni: GET, modifica di un altro campo, PUT di tutto.
        let mut a = chiama(&state, "GET", None).await;
        assert_eq!(a["smtpPass"], MASK);
        a["ragioneSociale"] = json!("Altra Srl");
        chiama(&state, "PUT", Some(a)).await;
        assert_eq!(segreti(&state), ("smtp-vera".into(), "chiave-vera".into()));

        // Svuotare il campo resta possibile.
        let mut a = chiama(&state, "GET", None).await;
        a["smtpPass"] = json!("");
        chiama(&state, "PUT", Some(a)).await;
        assert_eq!(segreti(&state).0, "");

        drop(state);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Archivio aperto da un secondo computer: la password PEC salvata sul primo
    /// qui non si legge. Salvare le impostazioni (che rimandano il campo vuoto)
    /// non deve cancellarla, altrimenti sparisce anche dal primo computer.
    #[tokio::test]
    async fn salvare_da_un_altro_pc_non_cancella_la_password_del_primo() {
        let dir = std::env::temp_dir().join(format!(
            "ordeva-azienda-pc2-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        let state = AppState::init(dir.clone(), dir.join("ordeva.json")).unwrap();
        {
            let conn = tenant_conn(&state).unwrap();
            let conn = conn.lock().unwrap();
            conn.execute("INSERT INTO segreti_locali (nome, macchina, cifrato) VALUES ('pec_pass', 'altro-pc', X'00')", []).unwrap();
        }
        let conta_altro = |state: &AppState| -> i64 {
            let conn = tenant_conn(state).unwrap();
            let conn = conn.lock().unwrap();
            conn.query_row("SELECT COUNT(*) FROM segreti_locali WHERE macchina='altro-pc'", [], |r| r.get(0)).unwrap()
        };

        let mut a = chiama(&state, "GET", None).await;
        assert_eq!((a["pecPass"].clone(), a["pecPassDaReinserire"].clone()), (json!(""), json!(true)));
        a["ragioneSociale"] = json!("Altra Srl");
        chiama(&state, "PUT", Some(a)).await;
        assert_eq!(conta_altro(&state), 1, "la copia del primo PC deve restare");
        assert_eq!(chiama(&state, "GET", None).await["pecPassDaReinserire"], json!(true));

        // Reinserita qui: si aggiunge la copia di questo PC, quella del primo resta
        // (altrimenti la password rimbalzerebbe da un computer all'altro).
        let mut a = chiama(&state, "GET", None).await;
        a["pecPass"] = json!("pec-nuova");
        chiama(&state, "PUT", Some(a)).await;
        let a = chiama(&state, "GET", None).await;
        assert_eq!((a["pecPass"].clone(), a["pecPassDaReinserire"].clone()), (json!(MASK), json!(false)));
        assert_eq!(conta_altro(&state), 1);

        // Cambiata qui, dove si leggeva: la copia vecchia dell'altro PC si toglie.
        let mut a = chiama(&state, "GET", None).await;
        a["pecPass"] = json!("pec-cambiata");
        chiama(&state, "PUT", Some(a)).await;
        assert_eq!(conta_altro(&state), 0);

        // Cambiare il server dalle Impostazioni non obbliga a reinserirla.
        let mut a = chiama(&state, "GET", None).await;
        a["pecImapHost"] = json!("imap.nuovo-gestore.it");
        chiama(&state, "PUT", Some(a)).await;
        assert_eq!(chiama(&state, "GET", None).await["pecPass"], json!(MASK));

        drop(state);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// "Test SMTP" salvava l'azienda senza prefissi, grafica e avvisi, e qui si
    /// azzeravano: la numerazione ripartiva senza prefisso. Un campo ASSENTE resta
    /// com'era; un campo presente e vuoto si può ancora svuotare.
    #[tokio::test]
    async fn salvare_senza_prefissi_grafica_e_avvisi_non_li_cancella() {
        let dir = std::env::temp_dir().join(format!(
            "ordeva-azienda-parziale-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        let state = AppState::init(dir.clone(), dir.join("ordeva.json")).unwrap();

        let mut a = chiama(&state, "GET", None).await;
        a["numeroPrefissi"] = json!({ "fatture": "FT-" });
        a["templateConfig"] = json!({ "stile": "moderno" });
        a["notificheConfig"] = json!({ "avvisoInsolutiDdt": false });
        chiama(&state, "PUT", Some(a.clone())).await;

        let mut parziale = a.clone();
        for campo in ["numeroPrefissi", "templateConfig", "notificheConfig"] {
            parziale.as_object_mut().unwrap().remove(campo);
        }
        parziale["smtpHost"] = json!("smtp.esempio.it");
        chiama(&state, "PUT", Some(parziale)).await;

        let dopo = chiama(&state, "GET", None).await;
        assert_eq!(dopo["smtpHost"], "smtp.esempio.it");
        assert_eq!(dopo["numeroPrefissi"], a["numeroPrefissi"]);
        assert_eq!(dopo["templateConfig"], a["templateConfig"]);
        assert_eq!(dopo["notificheConfig"], a["notificheConfig"]);

        let mut vuoto = dopo;
        vuoto["numeroPrefissi"] = json!({});
        vuoto["templateConfig"] = Value::Null;
        chiama(&state, "PUT", Some(vuoto)).await;
        let dopo = chiama(&state, "GET", None).await;
        assert_eq!((dopo["numeroPrefissi"].clone(), dopo["templateConfig"].clone()), (json!({}), Value::Null));

        drop(state);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
