//! Canale PEC verso il Sistema di Interscambio (SdI), senza intermediari.
//!
//! Invio: l'XML FatturaPA parte come allegato dalla casella PEC dell'azienda verso
//! `sdi01@pec.fatturapa.it` o verso l'indirizzo che lo SdI assegna con la prima
//! risposta. Esiti: lo SdI risponde alla stessa casella con le notifiche (RC
//! consegnata, NS scartata, MC non recapitata) che leggiamo via IMAP e passiamo a
//! `routes::sdi_esiti::registra_notifica`, la stessa strada dell'import manuale.
//!
//! Regole da "Specifiche tecniche operative del SdI" (Allegato A, v1.9):
//! - nome file `IT<IdCodice>_<progressivo>.xml`, progressivo max 5 caratteri
//!   [a-zA-Z0-9] (§1.2.2): il numero del documento non va bene (es. `2026/12`);
//! - singolo file max 5 MB, messaggio PEC max 30 MB;
//! - nessun accreditamento per il canale PEC;
//! - la ricevuta PEC di consegna dice solo che il file è arrivato allo SdI: lo
//!   stato fiscale arriva con le notifiche.
//! - Le fatture verso la PA vanno firmate digitalmente: qui non si firma, quindi
//!   il canale PEC le rifiuta.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use axum::http::StatusCode;
use mail_parser::MimeHeaders;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::web::{oggi, tenant_conn};

pub const SDI_PEC_PRIMO_INVIO: &str = "sdi01@pec.fatturapa.it";

const ALFABETO: &[u8; 36] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const PROGRESSIVO_MAX: u64 = 36 * 36 * 36 * 36 * 36;

// ── documenti trasmissibili ──────────────────────────────────────────────────

/// Documento da trasmettere: le tre tabelle che vanno allo SdI.
#[derive(Debug, Clone, Copy)]
pub enum Documento {
    Fattura(i64),
    NotaCredito(i64),
    Autofattura(i64),
}

impl Documento {
    fn tabella(self) -> &'static str {
        match self {
            Documento::Fattura(_) => "fatture",
            Documento::NotaCredito(_) => "note_credito",
            Documento::Autofattura(_) => "autofatture",
        }
    }
    fn id(self) -> i64 {
        match self {
            Documento::Fattura(id) | Documento::NotaCredito(id) | Documento::Autofattura(id) => id,
        }
    }
    fn nome(self) -> &'static str {
        match self {
            Documento::Fattura(_) => "Fattura",
            Documento::NotaCredito(_) => "Nota di credito",
            Documento::Autofattura(_) => "Autofattura",
        }
    }
}

const TABELLE: [&str; 3] = ["fatture", "note_credito", "autofatture"];

// ── nome file ────────────────────────────────────────────────────────────────

/// Progressivo univoco del file: 5 caratteri base36 (es. 1 → "00001", 36 → "00010").
/// Lo SdI chiede solo che differenzi i file dello stesso trasmittente, non che
/// sia strettamente progressivo (§1.2.2).
pub fn progressivo_file(n: u64) -> Option<String> {
    if n == 0 || n >= PROGRESSIVO_MAX {
        return None;
    }
    let mut buf = [b'0'; 5];
    let mut v = n;
    for slot in buf.iter_mut().rev() {
        *slot = ALFABETO[(v % 36) as usize];
        v /= 36;
    }
    Some(String::from_utf8_lossy(&buf).into_owned())
}

/// Identificativo fiscale del trasmittente per il nome file (P.IVA senza "IT").
pub fn id_codice(p_iva: &str) -> Result<String, String> {
    let s = p_iva.trim();
    let s = s.strip_prefix("IT").or_else(|| s.strip_prefix("it")).unwrap_or(s);
    let id: String = s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_uppercase();
    if !(11..=16).contains(&id.len()) || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("P.IVA azienda mancante o non valida: serve per il nome del file da inviare allo SdI (Impostazioni → Azienda).".into());
    }
    Ok(id)
}

pub fn nome_file(p_iva: &str, n: u64) -> Result<String, String> {
    let id = id_codice(p_iva)?;
    let prog = progressivo_file(n).ok_or("Progressivo dei file SdI esaurito.")?;
    Ok(format!("IT{id}_{prog}.xml"))
}

/// Un allegato è una notifica SdI se il nome rispetta `<file>_<TT>_<nnn>.xml`
/// (allegato A, §1.1). I metadati (MT) accompagnano le fatture ricevute, non
/// sono esiti: si ignorano.
pub fn e_nome_notifica(nome: &str) -> bool {
    let base = nome.trim();
    let Some(base) = base.strip_suffix(".xml").or_else(|| base.strip_suffix(".XML")) else {
        return false;
    };
    let mut parti = base.rsplitn(3, '_');
    let (Some(prog), Some(tipo), Some(_file)) = (parti.next(), parti.next(), parti.next()) else {
        return false;
    };
    !prog.is_empty() && matches!(tipo, "RC" | "NS" | "MC" | "NE" | "DT" | "AT" | "EC" | "SE")
}

/// Stati in cui il documento è già emesso ai fini fiscali: reinviarlo creerebbe un
/// duplicato (lo SdI lo scarterebbe con 00404) o, peggio, due fatture uguali.
pub fn gia_emessa(stato_sdi: &str) -> bool {
    matches!(
        stato_sdi.trim().to_uppercase().as_str(),
        "CONSEGNATA" | "MANCATA_CONSEGNA" | "ACCETTATA" | "DECORRENZA_TERMINI"
    )
}

// ── messaggi PEC (MIME) ──────────────────────────────────────────────────────

#[derive(Debug, Default)]
pub struct EsitoMessaggio {
    /// (nome allegato, XML della notifica)
    pub notifiche: Vec<(String, String)>,
    /// Indirizzo `sdiNN@pec.fatturapa.it` da cui scrive lo SdI: va usato per
    /// gli invii successivi al primo (§1.2.3, canale PEC).
    pub indirizzo_sdi: Option<String>,
}

fn indirizzo_sdi_in(testo: &str) -> Option<String> {
    let re = regex::Regex::new(r"(?i)\bsdi\d{1,3}@pec\.fatturapa\.it\b").ok()?;
    re.find(testo).map(|m| m.as_str().to_lowercase())
}

/// Estrae le notifiche SdI da un messaggio grezzo (RFC 822). Una PEC arriva come
/// "busta di trasporto" con il messaggio originale in `postacert.eml`: si scende
/// nei messaggi annidati fino a 3 livelli.
pub fn analizza_messaggio(raw: &[u8]) -> EsitoMessaggio {
    let mut esito = EsitoMessaggio::default();
    if let Some(msg) = mail_parser::MessageParser::default().parse(raw) {
        visita(&msg, &mut esito, 0);
    }
    esito
}

fn visita(msg: &mail_parser::Message, esito: &mut EsitoMessaggio, profondita: u8) {
    if esito.indirizzo_sdi.is_none() {
        let mut intestazioni = String::new();
        for addr in [msg.from(), msg.reply_to(), msg.sender()].into_iter().flatten() {
            for a in addr.iter() {
                if let Some(n) = a.name() {
                    intestazioni.push_str(n);
                    intestazioni.push(' ');
                }
                if let Some(e) = a.address() {
                    intestazioni.push_str(e);
                    intestazioni.push(' ');
                }
            }
        }
        esito.indirizzo_sdi = indirizzo_sdi_in(&intestazioni);
    }
    for part in msg.attachments() {
        if let Some(interno) = part.message() {
            if profondita < 3 {
                visita(interno, esito, profondita + 1);
            }
            continue;
        }
        let nome = match part.attachment_name() {
            Some(n) => n.to_string(),
            None => continue,
        };
        // Alcuni gestori allegano postacert.eml come application/octet-stream.
        if nome.to_lowercase().ends_with(".eml") {
            if profondita < 3 {
                if let Some(interno) = mail_parser::MessageParser::default().parse(part.contents()) {
                    visita(&interno, esito, profondita + 1);
                }
            }
            continue;
        }
        if !e_nome_notifica(&nome) || esito.notifiche.iter().any(|(n, _)| n == &nome) {
            continue;
        }
        let xml = String::from_utf8_lossy(part.contents()).trim_start_matches('\u{feff}').to_string();
        esito.notifiche.push((nome, xml));
    }
}

// ── configurazione casella PEC ───────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct PecConfig {
    /// Indirizzo PEC dell'azienda (mittente).
    pub indirizzo: String,
    pub user: String,
    pub pass: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub imap_host: String,
    pub imap_port: u16,
    /// Indirizzo SdI a cui spedire (vuoto = primo invio su sdi01).
    pub destinatario_sdi: String,
}

impl PecConfig {
    pub fn destinatario(&self) -> &str {
        if self.destinatario_sdi.trim().is_empty() {
            SDI_PEC_PRIMO_INVIO
        } else {
            self.destinatario_sdi.trim()
        }
    }
}

pub fn leggi_config(conn: &Connection) -> Result<PecConfig, String> {
    let cfg = conn
        .query_row(
            "SELECT pec, pec_user, pec_pass, pec_smtp_host, pec_smtp_port, pec_imap_host, pec_imap_port, sdi_pec_destinatario FROM azienda WHERE id=1",
            [],
            |r| {
                let s = |i: usize| r.get::<_, Option<String>>(i).map(|o| o.unwrap_or_default().trim().to_string());
                let p = |i: usize, d: u16| r.get::<_, Option<i64>>(i).map(|o| o.filter(|&v| v > 0 && v < 65536).map(|v| v as u16).unwrap_or(d));
                let indirizzo = s(0)?;
                let user = s(1)?;
                Ok(PecConfig {
                    user: if user.is_empty() { indirizzo.clone() } else { user },
                    indirizzo,
                    pass: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    smtp_host: s(3)?,
                    smtp_port: p(4, 465)?,
                    imap_host: s(5)?,
                    imap_port: p(6, 993)?,
                    destinatario_sdi: s(7)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;
    if cfg.indirizzo.is_empty() || cfg.pass.is_empty() || cfg.smtp_host.is_empty() || cfg.imap_host.is_empty() {
        return Err("Casella PEC non configurata: compila indirizzo PEC (Impostazioni → Azienda), password e server SMTP/IMAP (Impostazioni → SDI).".into());
    }
    Ok(cfg)
}

// ── invio ────────────────────────────────────────────────────────────────────

/// Email PEC verso lo SdI con l'XML allegato. Testo neutro: lo SdI legge solo l'allegato.
pub fn costruisci_email(cfg: &PecConfig, nome_file: &str, xml: Vec<u8>, numero: &str) -> Result<lettre::Message, String> {
    use lettre::message::{header::ContentType, Attachment, MultiPart, SinglePart};
    let ct = ContentType::parse("application/xml").map_err(|e| e.to_string())?;
    let corpo = SinglePart::plain(format!(
        "Trasmissione al Sistema di Interscambio del file {nome_file} (documento n. {numero})."
    ));
    let allegato = Attachment::new(nome_file.to_string()).body(xml, ct);
    lettre::Message::builder()
        .from(cfg.indirizzo.parse().map_err(|_| format!("Indirizzo PEC mittente non valido: {}", cfg.indirizzo))?)
        .to(cfg.destinatario().parse().map_err(|_| format!("Indirizzo SdI non valido: {}", cfg.destinatario()))?)
        .subject(format!("Invio file {nome_file}"))
        .multipart(MultiPart::mixed().singlepart(corpo).singlepart(allegato))
        .map_err(|e| e.to_string())
}

fn smtp_transport(cfg: &PecConfig) -> Result<lettre::SmtpTransport, String> {
    use lettre::transport::smtp::authentication::Credentials;
    // 465 = TLS implicito (lo standard dei gestori PEC); altrimenti STARTTLS.
    let builder = if cfg.smtp_port == 465 {
        lettre::SmtpTransport::relay(&cfg.smtp_host)
    } else {
        lettre::SmtpTransport::starttls_relay(&cfg.smtp_host)
    }
    .map_err(|e| e.to_string())?;
    Ok(builder
        .port(cfg.smtp_port)
        .credentials(Credentials::new(cfg.user.clone(), cfg.pass.clone()))
        .timeout(Some(Duration::from_secs(30)))
        .build())
}

/// Invio bloccante: va chiamato fuori dal runtime async (spawn_blocking).
pub fn invia_smtp(cfg: &PecConfig, email: &lettre::Message) -> Result<(), String> {
    use lettre::Transport;
    smtp_transport(cfg)?.send(email).map(|_| ()).map_err(|e| format!("Invio PEC non riuscito: {e}"))
}

/// Verifica login SMTP senza spedire nulla (bloccante).
pub fn prova_smtp(cfg: &PecConfig) -> Result<(), String> {
    match smtp_transport(cfg)?.test_connection() {
        Ok(true) => Ok(()),
        Ok(false) => Err("connessione SMTP rifiutata".into()),
        Err(e) => Err(e.to_string()),
    }
}

/// Controlli prima di spedire e prenotazione del nome file. Consuma un
/// progressivo: i buchi di numerazione sono ammessi dallo SdI, mentre riusare
/// un nome file già trasmesso darebbe scarto per duplicato.
fn prepara_invio(conn: &Connection, doc: Documento, xml: &str) -> ApiResult<(PecConfig, String, String)> {
    let cfg = leggi_config(conn).map_err(ApiError::bad_request)?;
    let tab = doc.tabella();
    // Le autofatture non hanno un cliente: il destinatario è l'azienda stessa.
    let sql = if matches!(doc, Documento::Autofattura(_)) {
        format!("SELECT COALESCE(numero,''), '', COALESCE(stato_sdi,'') FROM {tab} WHERE id=?1")
    } else {
        format!(
            "SELECT COALESCE(d.numero,''), COALESCE(c.tipo_soggetto,''), COALESCE(d.stato_sdi,'') \
             FROM {tab} d LEFT JOIN clienti c ON c.id=d.cliente_id WHERE d.id=?1"
        )
    };
    let (numero, tipo_soggetto, stato_sdi): (String, String, String) = conn
        .query_row(&sql, [doc.id()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?
        .ok_or_else(|| ApiError::not_found(format!("{} non trovata", doc.nome())))?;
    if gia_emessa(&stato_sdi) {
        return Err(ApiError::conflict(format!(
            "{} già emessa: lo SdI l'ha accettata, non va reinviata. Per correggerla emetti una nota di credito.",
            doc.nome()
        )));
    }
    if stato_sdi.eq_ignore_ascii_case("INVIATA") {
        return Err(ApiError::conflict(format!(
            "{} già trasmessa: si attende l'esito dello SdI. Reinviarla ora rischia lo scarto per file duplicato.",
            doc.nome()
        )));
    }
    if tipo_soggetto.eq_ignore_ascii_case("PA") {
        return Err(ApiError::bad_request(
            "Le fatture verso la Pubblica Amministrazione richiedono la firma digitale qualificata, che l'invio via PEC non applica. Per i clienti PA usa un intermediario.",
        ));
    }
    if xml.len() > crate::xml::LIMITE_FILE_SDI {
        return Err(ApiError::bad_request(format!(
            "Il file supera i 5 MB ammessi dallo SdI ({:.1} MB).",
            xml.len() as f64 / 1_048_576.0
        )));
    }
    let p_iva: String = conn.query_row("SELECT COALESCE(p_iva,'') FROM azienda WHERE id=1", [], |r| r.get(0))?;
    id_codice(&p_iva).map_err(ApiError::bad_request)?;
    conn.execute("UPDATE azienda SET sdi_progressivo_file = COALESCE(sdi_progressivo_file,0) + 1 WHERE id=1", [])?;
    let n: i64 = conn.query_row("SELECT sdi_progressivo_file FROM azienda WHERE id=1", [], |r| r.get(0))?;
    let nome = nome_file(&p_iva, n.max(1) as u64).map_err(ApiError::bad_request)?;
    Ok((cfg, nome, numero))
}

/// Trasmette allo SdI via PEC l'XML già generato di un documento. Il documento
/// passa a INVIATA solo se il gestore PEC ha accettato il messaggio.
pub async fn invia_xml(state: &AppState, doc: Documento, xml: String) -> ApiResult<Value> {
    let (cfg, nome, numero) = {
        let conn = tenant_conn(state)?;
        let conn = crate::db::lock_conn(&conn);
        prepara_invio(&conn, doc, &xml)?
    };

    let email = costruisci_email(&cfg, &nome, xml.into_bytes(), &numero).map_err(ApiError::bad_request)?;
    let cfg_invio = cfg.clone();
    tokio::task::spawn_blocking(move || invia_smtp(&cfg_invio, &email))
        .await
        .map_err(|e| ApiError::Internal(anyhow::anyhow!(e.to_string())))?
        .map_err(|e| ApiError::Status(StatusCode::BAD_GATEWAY, e))?;

    {
        let conn = tenant_conn(state)?;
        let conn = crate::db::lock_conn(&conn);
        // L'identificativo SdI arriva con la prima notifica (sdi_esiti lo
        // registra su id_trasmissione_sdi se vuoto): qui lo si azzera, così
        // anche un reinvio dopo uno scarto prende quello nuovo.
        conn.execute(
            &format!(
                "UPDATE {} SET stato_sdi='INVIATA', data_invio_sdi=?1, id_trasmissione_sdi='', sdi_nome_file=?2 WHERE id=?3",
                doc.tabella()
            ),
            params![oggi(), nome, doc.id()],
        )?;
    }
    Ok(json!({ "ok": true, "idTrasmissione": nome, "canale": "PEC", "destinatario": cfg.destinatario() }))
}

// ── lettura notifiche (IMAP) ─────────────────────────────────────────────────

type ImapSession = async_imap::Session<tokio_rustls::client::TlsStream<tokio::net::TcpStream>>;

/// Trasporto IMAP: TLS in produzione, TCP semplice nei test col server finto.
trait ImapStream: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send> ImapStream for T {}

/// Legge il saluto del server (va consumato prima di qualsiasi comando) e fa login.
async fn login_su<S: ImapStream>(stream: S, user: &str, pass: &str) -> Result<async_imap::Session<S>, String> {
    let mut client = async_imap::Client::new(stream);
    client
        .read_response()
        .await
        .map_err(|e| format!("Il server IMAP non risponde: {e}"))?
        .ok_or_else(|| "Il server IMAP ha chiuso la connessione".to_string())?;
    client
        .login(user, pass)
        .await
        .map_err(|(e, _)| format!("Login IMAP non riuscito: {e}"))
}

async fn imap_login(cfg: &PecConfig) -> Result<ImapSession, String> {
    use std::sync::Arc;
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    // `ring` resta il provider: aws-lc-rs richiederebbe cmake/NASM su tutte le piattaforme di build.
    // La deprecazione riguarda solo l'assenza dello scambio chiavi post-quantum.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let server = rustls::pki_types::ServerName::try_from(cfg.imap_host.clone())
        .map_err(|_| format!("Server IMAP non valido: {}", cfg.imap_host))?;
    let tcp = tokio::time::timeout(Duration::from_secs(20), tokio::net::TcpStream::connect((cfg.imap_host.as_str(), cfg.imap_port)))
        .await
        .map_err(|_| format!("Timeout di connessione a {}:{}", cfg.imap_host, cfg.imap_port))?
        .map_err(|e| format!("Connessione IMAP non riuscita: {e}"))?;
    let tls = tokio_rustls::TlsConnector::from(Arc::new(config))
        .connect(server, tcp)
        .await
        .map_err(|e| format!("TLS IMAP non riuscito: {e}"))?;
    login_su(tls, &cfg.user, &cfg.pass).await
}

/// Verifica login IMAP + apertura INBOX, senza leggere messaggi.
pub async fn prova_imap(cfg: &PecConfig) -> Result<(), String> {
    let mut s = imap_login(cfg).await?;
    s.select("INBOX").await.map_err(|e| format!("Apertura INBOX non riuscita: {e}"))?;
    let _ = s.logout().await;
    Ok(())
}

/// Risultato della lettura della casella.
#[derive(Debug, Default)]
struct Scarico {
    messaggi: usize,
    max_uid: i64,
    uid_validity: i64,
    /// (nome allegato, XML)
    notifiche: Vec<(String, String)>,
    indirizzo_sdi: Option<String>,
}

/// Legge i messaggi arrivati dopo `ultimo_uid` (e non prima di `da_data`) ed
/// estrae le notifiche SdI. Non segna nulla come letto (BODY.PEEK).
async fn scarica_notifiche<S: ImapStream>(
    session: &mut async_imap::Session<S>,
    ultimo_uid: i64,
    uid_validity: i64,
    da_data: &str,
) -> Result<Scarico, String> {
    use futures_util::StreamExt;

    let mailbox = session.select("INBOX").await.map_err(|e| format!("Apertura INBOX non riuscita: {e}"))?;
    let validity_server = mailbox.uid_validity.unwrap_or(0) as i64;
    // UIDVALIDITY cambiata = gli UID non sono più confrontabili: si riparte.
    let ultimo_uid = if uid_validity != 0 && validity_server != uid_validity { 0 } else { ultimo_uid };

    let criterio = match data_imap(da_data) {
        Some(d) => format!("UID {}:* SINCE {d}", ultimo_uid + 1),
        None => format!("UID {}:*", ultimo_uid + 1),
    };
    let mut uids: Vec<u32> = session
        .uid_search(&criterio)
        .await
        .map_err(|e| format!("Ricerca IMAP non riuscita: {e}"))?
        .into_iter()
        // "n:*" restituisce sempre almeno l'ultimo messaggio, anche se ha UID < n.
        .filter(|&u| (u as i64) > ultimo_uid)
        .collect();
    uids.sort_unstable();
    uids.truncate(300);

    let mut out = Scarico { messaggi: uids.len(), max_uid: ultimo_uid, uid_validity: validity_server, ..Default::default() };
    for blocco in uids.chunks(25) {
        let set = blocco.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
        let stream = session
            .uid_fetch(&set, "BODY.PEEK[]")
            .await
            .map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
        futures_util::pin_mut!(stream);
        while let Some(item) = stream.next().await {
            let fetch = item.map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
            if let Some(uid) = fetch.uid {
                out.max_uid = out.max_uid.max(uid as i64);
            }
            if let Some(body) = fetch.body() {
                let esito = analizza_messaggio(body);
                if out.indirizzo_sdi.is_none() && !esito.notifiche.is_empty() {
                    out.indirizzo_sdi = esito.indirizzo_sdi;
                }
                for (nome, xml) in esito.notifiche {
                    if !out.notifiche.iter().any(|(x, _)| x == &nome) {
                        out.notifiche.push((nome, xml));
                    }
                }
            }
        }
    }
    Ok(out)
}

static CONTROLLO_IN_CORSO: AtomicBool = AtomicBool::new(false);

/// Date di invio dei documenti trasmessi via PEC ancora senza esito.
fn in_attesa(conn: &Connection) -> Vec<String> {
    let mut out = Vec::new();
    for tab in TABELLE {
        let sql = format!(
            "SELECT COALESCE(data_invio_sdi,'') FROM {tab} WHERE COALESCE(sdi_nome_file,'')<>'' AND stato_sdi='INVIATA'"
        );
        if let Ok(mut stmt) = conn.prepare(&sql) {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                out.extend(rows.flatten());
            }
        }
    }
    out
}

pub fn ha_invii_in_attesa(state: &AppState) -> bool {
    tenant_conn(state)
        .ok()
        .map(|c| !in_attesa(&crate::db::lock_conn(&c)).is_empty())
        .unwrap_or(false)
}

/// Data IMAP (RFC 3501 "date"): 14-Oct-2026.
fn data_imap(iso: &str) -> Option<String> {
    let (y, m, d) = crate::web::parse_ymd(iso)?;
    const MESI: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    Some(format!("{}-{}-{}", d, MESI.get((m - 1) as usize)?, y))
}

/// Registra le notifiche lette dalla casella, come l'import manuale. Ritorna
/// quelle che hanno aggiornato un documento.
fn registra(conn: &Connection, notifiche: &[(String, String)]) -> Vec<Value> {
    let mut aggiornati = Vec::new();
    for (nome, xml) in notifiche {
        match crate::routes::sdi_esiti::registra_notifica(conn, xml, nome) {
            Ok(v) if v["collegata"] == true => aggiornati.push(v),
            Ok(_) => tracing::info!("[sdi-pec] notifica {nome} non abbinata a un documento"),
            Err(e) => tracing::warn!("[sdi-pec] notifica {nome} non registrata: {e:?}"),
        }
    }
    aggiornati
}

/// Legge dalla casella PEC le notifiche SdI arrivate dopo l'ultimo controllo e
/// aggiorna lo stato dei documenti. Non segna i messaggi come letti (BODY.PEEK).
pub async fn controlla_notifiche(state: &AppState) -> Result<Value, String> {
    if CONTROLLO_IN_CORSO.swap(true, Ordering::SeqCst) {
        return Ok(json!({ "ok": true, "inCorso": true, "aggiornati": [] }));
    }
    let res = controlla_notifiche_inner(state).await;
    CONTROLLO_IN_CORSO.store(false, Ordering::SeqCst);
    res
}

async fn controlla_notifiche_inner(state: &AppState) -> Result<Value, String> {
    let db_ko = |_| "Database non disponibile".to_string();
    let (cfg, ultimo_uid, uid_validity, da_data) = {
        let conn = tenant_conn(state).map_err(db_ko)?;
        let conn = crate::db::lock_conn(&conn);
        let cfg = leggi_config(&conn)?;
        let attesa = in_attesa(&conn);
        if attesa.is_empty() {
            return Ok(json!({ "ok": true, "messaggiLetti": 0, "aggiornati": [], "inAttesa": 0 }));
        }
        let (ultimo, validity): (i64, i64) = conn
            .query_row("SELECT COALESCE(pec_imap_last_uid,0), COALESCE(pec_imap_uidvalidity,0) FROM azienda WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?;
        // Si cerca solo dal giorno prima dell'invio più vecchio in attesa, per
        // non scaricare anni di posta al primo giro.
        let piu_vecchio = attesa.into_iter().filter(|d| !d.is_empty()).min().unwrap_or_else(oggi);
        let giorno_prima = crate::web::days_of(&piu_vecchio).map(|g| crate::web::iso_of_days(g - 1)).unwrap_or(piu_vecchio);
        (cfg, ultimo, validity, giorno_prima)
    };

    let mut session = imap_login(&cfg).await?;
    let scarico = scarica_notifiche(&mut session, ultimo_uid, uid_validity, &da_data).await;
    let _ = session.logout().await;
    let scarico = scarico?;

    let conn = tenant_conn(state).map_err(db_ko)?;
    let conn = crate::db::lock_conn(&conn);
    let aggiornati = registra(&conn, &scarico.notifiche);
    if let Some(addr) = &scarico.indirizzo_sdi {
        let _ = conn.execute(
            "UPDATE azienda SET sdi_pec_destinatario=?1 WHERE id=1 AND COALESCE(sdi_pec_destinatario,'')=''",
            [addr],
        );
    }
    let _ = conn.execute(
        "UPDATE azienda SET pec_imap_last_uid=?1, pec_imap_uidvalidity=?2, pec_ultimo_controllo=datetime('now') WHERE id=1",
        params![scarico.max_uid, scarico.uid_validity],
    );
    Ok(json!({
        "ok": true,
        "messaggiLetti": scarico.messaggi,
        "notifiche": scarico.notifiche.len(),
        "aggiornati": aggiornati,
        "inAttesa": in_attesa(&conn).len(),
        "indirizzoSdi": scarico.indirizzo_sdi,
    }))
}

/// Controllo periodico in background: ogni 30 minuti, solo se c'è qualcosa in
/// attesa di esito (altrimenti nessun accesso alla casella).
pub fn spawn_watcher(state: AppState) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        loop {
            if ha_invii_in_attesa(&state) {
                match controlla_notifiche(&state).await {
                    Ok(v) => {
                        let n = v.get("aggiornati").and_then(Value::as_array).map(Vec::len).unwrap_or(0);
                        if n > 0 {
                            tracing::info!("[sdi-pec] {n} documenti aggiornati dalle notifiche SdI");
                        }
                    }
                    Err(e) => tracing::warn!("[sdi-pec] controllo notifiche non riuscito: {e}"),
                }
            }
            tokio::time::sleep(Duration::from_secs(30 * 60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const NS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<ns3:RicevutaScarto xmlns:ns3="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fattura/messaggi/v1.0" versione="1.0">
  <IdentificativoSdI>123456789</IdentificativoSdI>
  <NomeFile>IT01234567890_0000A.xml</NomeFile>
  <Hash>abc</Hash>
  <DataOraRicezione>2026-10-14T10:00:00.000+02:00</DataOraRicezione>
  <ListaErrori>
    <Errore><Codice>00404</Codice><Descrizione>Fattura duplicata</Descrizione><Suggerimento>Verificare il numero</Suggerimento></Errore>
  </ListaErrori>
  <MessageId>111</MessageId>
</ns3:RicevutaScarto>"#;

    const RC: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<types:RicevutaConsegna xmlns:types="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fattura/messaggi/v1.0" versione="1.0">
  <IdentificativoSdI>987654321</IdentificativoSdI>
  <NomeFile>IT01234567890_0000B.xml</NomeFile>
  <Hash>def</Hash>
  <DataOraRicezione>2026-10-14T10:00:00.000+02:00</DataOraRicezione>
  <DataOraConsegna>2026-10-14T10:05:00.000+02:00</DataOraConsegna>
  <MessageId>222</MessageId>
</types:RicevutaConsegna>"#;

    #[test]
    fn progressivo_base36_cinque_caratteri() {
        assert_eq!(progressivo_file(1).as_deref(), Some("00001"));
        assert_eq!(progressivo_file(35).as_deref(), Some("0000Z"));
        assert_eq!(progressivo_file(36).as_deref(), Some("00010"));
        assert_eq!(progressivo_file(PROGRESSIVO_MAX - 1).as_deref(), Some("ZZZZZ"));
        assert_eq!(progressivo_file(0), None);
        assert_eq!(progressivo_file(PROGRESSIVO_MAX), None);
    }

    #[test]
    fn nome_file_conforme_alla_specifica() {
        assert_eq!(nome_file("IT01234567890", 1).unwrap(), "IT01234567890_00001.xml");
        assert_eq!(nome_file(" 01234567890 ", 37).unwrap(), "IT01234567890_00011.xml");
        assert!(nome_file("", 1).is_err());
        assert!(nome_file("123", 1).is_err());
        let re = regex::Regex::new(r"^IT[A-Z0-9]{11,16}_[A-Za-z0-9]{1,5}\.xml$").unwrap();
        for n in [1u64, 999, 46_656, PROGRESSIVO_MAX - 1] {
            assert!(re.is_match(&nome_file("01234567890", n).unwrap()));
        }
    }

    #[test]
    fn riconosce_i_nomi_delle_notifiche() {
        assert!(e_nome_notifica("IT01234567890_0000A_NS_001.xml"));
        assert!(e_nome_notifica("IT01234567890_0000A_RC_001.xml"));
        assert!(e_nome_notifica("IT01234567890_0000A_MC_002.xml"));
        assert!(!e_nome_notifica("IT01234567890_0000A_MT_001.xml"), "i metadati non sono esiti");
        assert!(!e_nome_notifica("IT01234567890_0000A.xml"));
        assert!(!e_nome_notifica("daticert.xml"));
        assert!(!e_nome_notifica("postacert.eml"));
    }

    /// Busta PEC realistica: messaggio del gestore con daticert.xml e il
    /// messaggio originale dello SdI annidato in postacert.eml.
    fn busta_pec(nome_allegato: &str, xml: &str) -> Vec<u8> {
        let xml = xml.replace('\n', "\r\n");
        let interno = format!(
            "From: sdi23@pec.fatturapa.it\r\nTo: azienda@pec.it\r\nSubject: Notifica\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"INT\"\r\n\r\n\
--INT\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nNotifica dal SdI\r\n\
--INT\r\nContent-Type: text/xml; name=\"{nome_allegato}\"\r\nContent-Transfer-Encoding: 7bit\r\n\
Content-Disposition: attachment; filename=\"{nome_allegato}\"\r\n\r\n{xml}\r\n--INT--\r\n"
        );
        format!(
            "From: \"Per conto di: sdi23@pec.fatturapa.it\" <posta-certificata@pec.gestore.it>\r\n\
Reply-To: sdi23@pec.fatturapa.it\r\nTo: azienda@pec.it\r\nSubject: POSTA CERTIFICATA: Notifica\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"EXT\"\r\n\r\n\
--EXT\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nMessaggio di posta certificata\r\n\
--EXT\r\nContent-Type: application/xml; name=\"daticert.xml\"\r\nContent-Disposition: attachment; filename=\"daticert.xml\"\r\n\r\n<postacert/>\r\n\
--EXT\r\nContent-Type: message/rfc822; name=\"postacert.eml\"\r\nContent-Disposition: attachment; filename=\"postacert.eml\"\r\n\r\n{interno}\r\n--EXT--\r\n"
        )
        .into_bytes()
    }

    #[test]
    fn estrae_notifica_dalla_busta_pec() {
        let raw = busta_pec("IT01234567890_0000A_NS_001.xml", NS);
        let esito = analizza_messaggio(&raw);
        assert_eq!(esito.notifiche.len(), 1, "notifiche: {:?}", esito.notifiche);
        assert_eq!(esito.notifiche[0].0, "IT01234567890_0000A_NS_001.xml");
        assert!(esito.notifiche[0].1.contains("<ns3:RicevutaScarto"));
        assert_eq!(esito.indirizzo_sdi.as_deref(), Some("sdi23@pec.fatturapa.it"));
    }

    #[test]
    fn messaggio_senza_notifiche_non_produce_nulla() {
        let raw = b"From: amico@pec.it\r\nTo: azienda@pec.it\r\nSubject: ciao\r\n\r\nciao".to_vec();
        let esito = analizza_messaggio(&raw);
        assert!(esito.notifiche.is_empty());
        assert!(esito.indirizzo_sdi.is_none());
    }

    fn cfg_prova() -> PecConfig {
        PecConfig {
            indirizzo: "azienda@pec.it".into(),
            user: "azienda@pec.it".into(),
            pass: "x".into(),
            smtp_host: "smtp.example".into(),
            smtp_port: 465,
            imap_host: "imap.example".into(),
            imap_port: 993,
            destinatario_sdi: String::new(),
        }
    }

    #[test]
    fn email_di_invio_ha_l_xml_allegato() {
        let cfg = cfg_prova();
        let xml = "<p:FatturaElettronica versione=\"FPR12\"/>".as_bytes().to_vec();
        let msg = costruisci_email(&cfg, "IT01234567890_00001.xml", xml, "12/2026").unwrap();
        let raw = String::from_utf8(msg.formatted()).unwrap();
        assert!(raw.contains("To: sdi01@pec.fatturapa.it"));
        assert!(raw.contains("From: azienda@pec.it"));
        assert!(raw.contains("filename=\"IT01234567890_00001.xml\""));
        assert!(raw.contains("application/xml"));

        // Rileggendo l'email, l'allegato è intatto.
        let parsed = mail_parser::MessageParser::default().parse(raw.as_bytes()).unwrap();
        let att = parsed.attachments().next().unwrap();
        assert_eq!(att.attachment_name(), Some("IT01234567890_00001.xml"));
        assert_eq!(att.contents(), b"<p:FatturaElettronica versione=\"FPR12\"/>");

        // Dopo il primo esito si usa l'indirizzo assegnato dallo SdI.
        let cfg2 = PecConfig { destinatario_sdi: "sdi23@pec.fatturapa.it".into(), ..cfg };
        let msg2 = costruisci_email(&cfg2, "IT01234567890_00002.xml", b"<x/>".to_vec(), "13/2026").unwrap();
        assert!(String::from_utf8(msg2.formatted()).unwrap().contains("To: sdi23@pec.fatturapa.it"));
    }

    #[test]
    fn non_si_reinvia_un_documento_gia_emesso() {
        assert!(gia_emessa("CONSEGNATA"));
        assert!(gia_emessa("mancata_consegna"));
        assert!(!gia_emessa("SCARTATA")); // scartata = non emessa: va corretta e reinviata
        assert!(!gia_emessa("INVIATA"));
        assert!(!gia_emessa(""));
    }

    #[test]
    fn data_imap_formato_rfc3501() {
        assert_eq!(data_imap("2026-10-04").as_deref(), Some("4-Oct-2026"));
        assert_eq!(data_imap("2026-01-31").as_deref(), Some("31-Jan-2026"));
    }

    // ── archivio vero: invio preparato e notifiche registrate come l'import ───

    struct Prova {
        state: AppState,
        dir: std::path::PathBuf,
    }
    impl Drop for Prova {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    /// Archivio nuovo con casella PEC configurata, un cliente privato e uno PA,
    /// e due fatture. La 1 risulta già trasmessa via PEC come `..._0000A.xml`.
    fn prepara() -> Prova {
        let dir = std::env::temp_dir().join(format!(
            "ordeva-sdi-pec-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        let state = AppState::init(dir.clone(), dir.join("ordeva.json")).unwrap();
        {
            let conn = tenant_conn(&state).unwrap();
            let conn = conn.lock().unwrap();
            conn.execute_batch(
                "UPDATE azienda SET p_iva='01234567890', pec='azienda@pec.it', pec_pass='x', \
                   pec_smtp_host='127.0.0.1', pec_imap_host='127.0.0.1', sdi_provider='PEC' WHERE id=1;
                 INSERT INTO clienti (id, ragione_sociale, tipo_soggetto) VALUES (900,'Rossi Srl','AZIENDA');
                 INSERT INTO clienti (id, ragione_sociale, tipo_soggetto) VALUES (901,'Comune di Prova','PA');
                 INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato, stato_sdi, data_invio_sdi, sdi_nome_file) \
                   VALUES (1,'2026/0001','2026-10-14',900,'EMESSA','INVIATA','2026-10-14','IT01234567890_0000A.xml');
                 INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato) VALUES (2,'2026/0002','2026-10-14',901,'EMESSA');
                 INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato, stato_sdi) VALUES (3,'2026/0003','2026-10-14',900,'EMESSA','CONSEGNATA');",
            )
            .unwrap();
        }
        Prova { state, dir }
    }

    fn stato(p: &Prova, id: i64) -> (String, String) {
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();
        conn.query_row("SELECT stato_sdi, id_trasmissione_sdi FROM fatture WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
    }

    #[test]
    fn le_notifiche_lette_dalla_pec_aggiornano_il_documento() {
        let p = prova_con_notifiche();
        let (s, ident) = stato(&p, 1);
        assert_eq!(s, "SCARTATA");
        assert_eq!(ident, "123456789", "l'identificativo SdI resta sul documento");
        // Lo scarto entra nella storia del documento, come con l'import manuale.
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();
        let descr: String = conn
            .query_row("SELECT descrizione FROM sdi_notifiche WHERE documento_tipo='FATTURA' AND documento_id=1", [], |r| r.get(0))
            .unwrap();
        assert!(descr.contains("00404"), "{descr}");
    }

    fn prova_con_notifiche() -> Prova {
        let p = prepara();
        {
            let conn = tenant_conn(&p.state).unwrap();
            let conn = conn.lock().unwrap();
            let agg = registra(&conn, &[("IT01234567890_0000A_NS_001.xml".into(), NS.into())]);
            assert_eq!(agg.len(), 1, "{agg:?}");
            // Notifica di un file che non è nostro: registrata ma non abbinata.
            let agg = registra(&conn, &[("IT01234567890_0000B_RC_001.xml".into(), RC.into())]);
            assert!(agg.is_empty());
        }
        p
    }

    #[test]
    fn controlli_prima_dell_invio() {
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();

        // Cliente PA: serve la firma, la PEC non la mette.
        let e = prepara_invio(&conn, Documento::Fattura(2), "<x/>").unwrap_err();
        assert!(format!("{e:?}").contains("Pubblica Amministrazione"), "{e:?}");
        // Già consegnata: è emessa, non si rimanda.
        let e = prepara_invio(&conn, Documento::Fattura(3), "<x/>").unwrap_err();
        assert!(format!("{e:?}").contains("già emessa"), "{e:?}");
        // In attesa di esito: un secondo invio sarebbe un duplicato.
        let e = prepara_invio(&conn, Documento::Fattura(1), "<x/>").unwrap_err();
        assert!(format!("{e:?}").contains("già trasmessa"), "{e:?}");
        // Oltre 5 MB lo SdI scarta.
        conn.execute("UPDATE fatture SET stato_sdi='SCARTATA' WHERE id=1", []).unwrap();
        let grosso = "x".repeat(crate::xml::LIMITE_FILE_SDI + 1);
        let e = prepara_invio(&conn, Documento::Fattura(1), &grosso).unwrap_err();
        assert!(format!("{e:?}").contains("5 MB"), "{e:?}");

        // Scartata = non emessa: si può reinviare, con un nome file nuovo ogni volta.
        let (_, nome1, numero) = prepara_invio(&conn, Documento::Fattura(1), "<x/>").unwrap();
        let (_, nome2, _) = prepara_invio(&conn, Documento::Fattura(1), "<x/>").unwrap();
        assert_eq!(numero, "2026/0001");
        assert_eq!(nome1, "IT01234567890_00001.xml");
        assert_eq!(nome2, "IT01234567890_00002.xml");
    }

    #[test]
    fn senza_casella_configurata_non_si_invia() {
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();
        conn.execute("UPDATE azienda SET pec_pass='' WHERE id=1", []).unwrap();
        conn.execute("UPDATE fatture SET stato_sdi='' WHERE id=1", []).unwrap();
        let e = prepara_invio(&conn, Documento::Fattura(1), "<x/>").unwrap_err();
        assert!(format!("{e:?}").contains("Casella PEC non configurata"), "{e:?}");
    }

    /// Con il gestore PEC irraggiungibile l'invio fallisce e il documento resta
    /// com'era: niente "inviata" senza che il messaggio sia partito.
    #[tokio::test]
    async fn invio_fallito_non_segna_la_fattura_come_inviata() {
        let p = prepara();
        {
            let conn = tenant_conn(&p.state).unwrap();
            let conn = conn.lock().unwrap();
            // Porta chiusa su localhost: rifiuto immediato, nessun servizio esterno.
            conn.execute("UPDATE azienda SET pec_smtp_port=1 WHERE id=1", []).unwrap();
            conn.execute("UPDATE fatture SET stato_sdi='SCARTATA' WHERE id=1", []).unwrap();
        }
        let e = invia_xml(&p.state, Documento::Fattura(1), "<x/>".into()).await.unwrap_err();
        assert!(matches!(e, ApiError::Status(StatusCode::BAD_GATEWAY, _)), "{e:?}");
        assert_eq!(stato(&p, 1).0, "SCARTATA");
    }

    #[test]
    fn in_attesa_solo_i_documenti_inviati_via_pec() {
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();
        assert_eq!(in_attesa(&conn), vec!["2026-10-14".to_string()]);
        // Inviata da un intermediario (nessun nome file PEC): non è affar nostro.
        conn.execute("UPDATE fatture SET sdi_nome_file='' WHERE id=1", []).unwrap();
        assert!(in_attesa(&conn).is_empty());
    }

    // ── server IMAP finto: protocollo vero su TCP locale, senza TLS ───────────

    type Comandi = std::sync::Arc<std::sync::Mutex<Vec<String>>>;

    /// Risponde come un server IMAP reale e registra i comandi ricevuti. La
    /// ricerca restituisce sempre tutti gli UID: il filtro lo deve fare il client.
    async fn server_imap_finto(listener: tokio::net::TcpListener, messaggi: Vec<(u32, Vec<u8>)>, uid_validity: u32, comandi: Comandi) {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let (sock, _) = listener.accept().await.unwrap();
        let (r, mut w) = sock.into_split();
        let mut r = BufReader::new(r);
        w.write_all(b"* OK IMAP4rev1 server finto pronto\r\n").await.unwrap();
        let mut riga = String::new();
        loop {
            riga.clear();
            if r.read_line(&mut riga).await.unwrap() == 0 {
                break;
            }
            let l = riga.trim_end().to_string();
            comandi.lock().unwrap().push(l.clone());
            let mut parti = l.splitn(3, ' ');
            let tag = parti.next().unwrap_or("").to_string();
            let cmd = parti.next().unwrap_or("").to_uppercase();
            let resto = parti.next().unwrap_or("").to_string();
            let risposta = match cmd.as_str() {
                "LOGIN" => format!("{tag} OK LOGIN completed\r\n"),
                "SELECT" => format!(
                    "* {} EXISTS\r\n* OK [UIDVALIDITY {uid_validity}] UIDs valid\r\n{tag} OK [READ-WRITE] SELECT completed\r\n",
                    messaggi.len()
                ),
                "UID" if resto.to_uppercase().starts_with("SEARCH") => {
                    let ids: Vec<String> = messaggi.iter().map(|(u, _)| u.to_string()).collect();
                    format!("* SEARCH {}\r\n{tag} OK SEARCH completed\r\n", ids.join(" "))
                }
                "UID" if resto.to_uppercase().starts_with("FETCH") => {
                    let set = resto.split(' ').nth(1).unwrap_or("");
                    let richiesti: Vec<u32> = set.split(',').filter_map(|s| s.parse().ok()).collect();
                    for (seq, (uid, raw)) in messaggi.iter().enumerate() {
                        if richiesti.contains(uid) {
                            w.write_all(format!("* {} FETCH (UID {uid} BODY[] {{{}}}\r\n", seq + 1, raw.len()).as_bytes()).await.unwrap();
                            w.write_all(raw).await.unwrap();
                            w.write_all(b")\r\n").await.unwrap();
                        }
                    }
                    format!("{tag} OK FETCH completed\r\n")
                }
                "LOGOUT" => {
                    w.write_all(format!("* BYE\r\n{tag} OK LOGOUT completed\r\n").as_bytes()).await.unwrap();
                    break;
                }
                _ => format!("{tag} OK\r\n"),
            };
            w.write_all(risposta.as_bytes()).await.unwrap();
        }
    }

    fn casella_di_prova() -> Vec<(u32, Vec<u8>)> {
        vec![
            (3, busta_pec("IT01234567890_0000Z_NS_001.xml", NS)), // già letto in un giro precedente
            (7, busta_pec("IT01234567890_0000A_NS_001.xml", NS)),
            (9, busta_pec("IT01234567890_0000B_RC_001.xml", RC)),
            (11, b"From: amico@pec.it\r\nTo: azienda@pec.it\r\nSubject: ciao\r\n\r\nciao\r\n".to_vec()),
        ]
    }

    async fn scarica_da_server_finto(ultimo_uid: i64, validity_salvata: i64) -> (Scarico, String) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let comandi: Comandi = Default::default();
        let srv = tokio::spawn(server_imap_finto(listener, casella_di_prova(), 42, comandi.clone()));

        let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        let mut session = login_su(tcp, "azienda@pec.it", "segreta").await.unwrap();
        let scarico = scarica_notifiche(&mut session, ultimo_uid, validity_salvata, "2026-10-13").await.unwrap();
        session.logout().await.unwrap();
        srv.await.unwrap();
        let log = comandi.lock().unwrap().join("\n");
        (scarico, log)
    }

    #[tokio::test]
    async fn legge_le_notifiche_nuove_da_un_server_imap() {
        let (s, comandi) = scarica_da_server_finto(5, 42).await;

        // Il client legge solo gli UID dopo l'ultimo controllo (7, 9, 11) e non il 3.
        assert!(comandi.contains("UID SEARCH UID 6:* SINCE 13-Oct-2026"), "comandi:\n{comandi}");
        assert!(comandi.contains("UID FETCH 7,9,11 BODY.PEEK[]"), "comandi:\n{comandi}");
        assert_eq!(s.messaggi, 3);
        assert_eq!(s.max_uid, 11);
        assert_eq!(s.uid_validity, 42);
        let nomi: Vec<&str> = s.notifiche.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(nomi, vec!["IT01234567890_0000A_NS_001.xml", "IT01234567890_0000B_RC_001.xml"]);
        assert_eq!(s.indirizzo_sdi.as_deref(), Some("sdi23@pec.fatturapa.it"));

        // Registrate nell'archivio aggiornano la fattura inviata come _0000A.
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();
        let agg = registra(&conn, &s.notifiche);
        assert_eq!(agg.len(), 1, "{agg:?}");
        assert_eq!(agg[0]["stato"], "SCARTATA");
    }

    #[tokio::test]
    async fn uidvalidity_cambiata_riparte_da_capo() {
        // UIDVALIDITY salvata 41, server 42: gli UID vecchi non valgono più.
        let (s, comandi) = scarica_da_server_finto(9, 41).await;
        assert!(comandi.contains("UID SEARCH UID 1:* SINCE 13-Oct-2026"), "comandi:\n{comandi}");
        assert_eq!(s.messaggi, 4);
        assert_eq!(s.uid_validity, 42);
    }
}
