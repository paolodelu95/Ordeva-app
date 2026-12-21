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

/// File metadati che lo SdI allega a ogni fattura recapitata: `<file>_MT_<nnn>.xml`.
pub fn e_nome_metadati(nome: &str) -> bool {
    let base = nome.trim();
    let Some(base) = base.strip_suffix(".xml").or_else(|| base.strip_suffix(".XML")) else {
        return false;
    };
    let mut parti = base.rsplitn(3, '_');
    matches!((parti.next(), parti.next(), parti.next()), (Some(p), Some("MT"), Some(_)) if !p.is_empty())
}

/// Fattura recapitata dallo SdI: `<PaeseCodice>_<progressivo>.xml` o `.xml.p7m`
/// (allegato A, §1.2.2). Notifiche e metadati hanno nomi diversi.
pub fn e_nome_fattura(nome: &str) -> bool {
    let n = nome.trim();
    if e_nome_notifica(n) || e_nome_metadati(n) {
        return false;
    }
    let minuscolo = n.to_lowercase();
    let senza = minuscolo.strip_suffix(".p7m").unwrap_or(&minuscolo);
    let Some(base) = senza.strip_suffix(".xml") else {
        return false;
    };
    let Some((file, prog)) = base.rsplit_once('_') else {
        return false;
    };
    let alnum = |t: &str| t.chars().all(|c| c.is_ascii_alphanumeric());
    file.len() >= 4
        && file.len() <= 30
        && file.chars().take(2).all(|c| c.is_ascii_alphabetic())
        && alnum(file)
        && (1..=5).contains(&prog.len())
        && alnum(prog)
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
    /// Fatture ricevute: (nome file, contenuto XML o `.p7m`). Solo da messaggi
    /// dello SdI: una "fattura" spedita da altri non è fiscalmente ricevuta.
    pub fatture: Vec<(String, Vec<u8>)>,
    /// Metadati SdI delle fatture: (nome file MT, XML).
    pub metadati: Vec<(String, String)>,
}

/// Indirizzo esatto da cui scrive lo SdI sul canale PEC (`sdiNN@pec.fatturapa.it`).
pub fn e_indirizzo_sdi(addr: &str) -> bool {
    let a = addr.trim().to_ascii_lowercase();
    let Some(locale) = a.strip_suffix("@pec.fatturapa.it") else {
        return false;
    };
    let Some(n) = locale.strip_prefix("sdi") else {
        return false;
    };
    (1..=3).contains(&n.len()) && n.chars().all(|c| c.is_ascii_digit())
}

/// Mittente certificato di una PEC: lo scrive il gestore nella busta di
/// trasporto (header `X-Trasporto: posta-certificata` e `daticert.xml` del
/// primo livello, regole tecniche DPR 68/2005). Le intestazioni From/Reply-To
/// e tutto ciò che sta in `postacert.eml` li sceglie chi scrive: non valgono.
/// Una mail normale arrivata nella casella PEC ha `X-Trasporto: errore`.
pub(crate) fn mittente_certificato(msg: &mail_parser::Message) -> Option<String> {
    let trasporto = msg.header_raw("X-Trasporto")?;
    if !trasporto.trim().eq_ignore_ascii_case("posta-certificata") {
        return None;
    }
    let daticert = msg
        .attachments()
        .find(|p| p.attachment_name().is_some_and(|n| n.trim().eq_ignore_ascii_case("daticert.xml")))?;
    let testo = String::from_utf8_lossy(daticert.contents());
    let doc = crate::sdi_ricezione::xml_sicuro(testo.trim_start_matches('\u{feff}')).ok()?;
    let radice = doc.root_element();
    if radice.tag_name().name() != "postacert" || radice.attribute("tipo") != Some("posta-certificata") {
        return None;
    }
    let mittente = radice
        .children()
        .find(|n| n.has_tag_name("intestazione"))?
        .children()
        .find(|n| n.has_tag_name("mittente"))?
        .text()?
        .trim()
        .to_ascii_lowercase();
    Some(mittente)
}

/// Estrae notifiche, fatture e metadati SdI da un messaggio grezzo (RFC 822).
/// Si considera solo una PEC vera il cui mittente certificato è lo SdI: ogni
/// altro messaggio (anche con intestazioni che "sembrano" dello SdI) non
/// produce nulla. Il contenuto sta in `postacert.eml`: si scende nei messaggi
/// annidati fino a 3 livelli.
pub fn analizza_messaggio(raw: &[u8]) -> EsitoMessaggio {
    let mut esito = EsitoMessaggio::default();
    let Some(msg) = mail_parser::MessageParser::default().parse(raw) else {
        return esito;
    };
    esito.indirizzo_sdi = mittente_certificato(&msg).filter(|m| e_indirizzo_sdi(m));
    if esito.indirizzo_sdi.is_some() {
        visita(&msg, &mut esito, 0);
    }
    esito
}

fn visita(msg: &mail_parser::Message, esito: &mut EsitoMessaggio, profondita: u8) {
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
        let testo = || String::from_utf8_lossy(part.contents()).trim_start_matches('\u{feff}').to_string();
        if e_nome_notifica(&nome) {
            if !esito.notifiche.iter().any(|(n, _)| n == &nome) {
                esito.notifiche.push((nome, testo()));
            }
        } else if e_nome_metadati(&nome) {
            if !esito.metadati.iter().any(|(n, _)| n == &nome) {
                esito.metadati.push((nome, testo()));
            }
        } else if e_nome_fattura(&nome)
            && part.contents().len() <= crate::sdi_ricezione::LIMITE_FILE * 2
            && !esito.fatture.iter().any(|(n, _)| n == &nome)
        {
            esito.fatture.push((nome, part.contents().to_vec()));
        }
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
                    // Cifrata in segreti_locali; la colonna serve solo ad archivi non migrati.
                    pass: crate::segreti::leggi(conn, crate::segreti::chiave(), "pec_pass").valore,
                    smtp_host: s(3)?,
                    smtp_port: p(4, 465)?,
                    imap_host: s(5)?,
                    imap_port: p(6, 993)?,
                    destinatario_sdi: s(7)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;
    if cfg.pass.is_empty() && crate::segreti::leggi(conn, crate::segreti::chiave(), "pec_pass").da_reinserire {
        return Err("La password PEC è stata salvata su un altro computer: reinseriscila qui in Impostazioni → SDI.".into());
    }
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

pub(crate) type ImapSession = async_imap::Session<tokio_rustls::client::TlsStream<tokio::net::TcpStream>>;

/// Trasporto IMAP: TLS in produzione, TCP semplice nei test col server finto.
pub(crate) trait ImapStream: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + std::fmt::Debug + Send> ImapStream for T {}

/// Legge il saluto del server (va consumato prima di qualsiasi comando) e fa login.
pub(crate) async fn login_su<S: ImapStream>(stream: S, user: &str, pass: &str) -> Result<async_imap::Session<S>, String> {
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

pub(crate) async fn imap_login(cfg: &PecConfig) -> Result<ImapSession, String> {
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

/// Risultato di un giro di lettura della casella.
#[derive(Debug, Default)]
struct Scarico {
    messaggi: usize,
    max_uid: i64,
    uid_validity: i64,
    /// (nome allegato, XML)
    notifiche: Vec<(String, String)>,
    indirizzo_sdi: Option<String>,
    fatture: Vec<crate::sdi_ricezione::FileRicevuto>,
    metadati: Vec<(String, String)>,
}

/// Cosa leggere dalla casella in un giro.
#[derive(Debug, Clone)]
struct Richiesta {
    /// Si leggono i messaggi con UID maggiore di questo.
    dopo_uid: i64,
    uid_validity: i64,
    da_data: String,
    /// Notifiche già registrate fino a questo UID (giri precedenti).
    notifiche_dopo_uid: i64,
    /// Fatture già lette fino a questo UID; `None` = ricezione spenta.
    fatture_dopo_uid: Option<i64>,
}

const MESSAGGI_PER_GIRO: usize = 300;
/// Un messaggio PEC non supera 30 MB (+ busta): oltre non si scarica.
pub(crate) const DIMENSIONE_MAX_MESSAGGIO: u32 = 40 * 1024 * 1024;
/// Tempo massimo per un giro (ricerca + intestazioni + messaggi dello SdI).
const TIMEOUT_GIRO: Duration = Duration::from_secs(180);

/// Legge i messaggi arrivati dopo `ultimo_uid` (e non prima di `da_data`) ed
/// estrae le notifiche SdI. Non segna nulla come letto (BODY.PEEK).
#[cfg(test)]
async fn scarica_notifiche<S: ImapStream>(
    session: &mut async_imap::Session<S>,
    ultimo_uid: i64,
    uid_validity: i64,
    da_data: &str,
) -> Result<Scarico, String> {
    let r = Richiesta {
        dopo_uid: ultimo_uid,
        uid_validity,
        da_data: da_data.to_string(),
        notifiche_dopo_uid: ultimo_uid,
        fatture_dopo_uid: None,
    };
    scarica(session, &r).await
}

/// Le intestazioni fanno pensare a un messaggio dello SdI: solo questi si
/// scaricano interi. La verifica vera (mittente certificato) la fa
/// `analizza_messaggio`; qui conta solo non perdere nulla.
fn intestazioni_dallo_sdi(header: &[u8]) -> bool {
    String::from_utf8_lossy(header).to_ascii_lowercase().contains("@pec.fatturapa.it")
}

/// Un giro di lettura: al massimo `MESSAGGI_PER_GIRO` messaggi dopo
/// `dopo_uid`, non prima di `da_data`. Prima le intestazioni di tutti, poi il
/// messaggio intero solo per quelli dello SdI. Estrae notifiche e, se la
/// ricezione è attiva, fatture e metadati. Non segna nulla come letto (PEEK).
async fn scarica<S: ImapStream>(session: &mut async_imap::Session<S>, r: &Richiesta) -> Result<Scarico, String> {
    use futures_util::StreamExt;

    let mailbox = session.select("INBOX").await.map_err(|e| format!("Apertura INBOX non riuscita: {e}"))?;
    let validity_server = mailbox.uid_validity.unwrap_or(0) as i64;
    // UIDVALIDITY cambiata = gli UID non sono più confrontabili: si riparte.
    let cambiata = r.uid_validity != 0 && validity_server != r.uid_validity;
    let azzera = |u: i64| if cambiata { 0 } else { u };
    let ultimo_uid = azzera(r.dopo_uid);
    let soglia_notifiche = azzera(r.notifiche_dopo_uid);
    let soglia_fatture = r.fatture_dopo_uid.map(azzera);

    let criterio = match data_imap(&r.da_data) {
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
    uids.truncate(MESSAGGI_PER_GIRO);

    // async-imap non segnala un FETCH rifiutato o interrotto: i messaggi
    // semplicemente mancano. Ogni UID chiesto va quindi ritrovato nella
    // risposta, e il cursore si ferma prima del primo mancante: altrimenti una
    // fattura mai letta risulterebbe letta per sempre.
    let mut mancante: Option<u32> = None;

    // 1) intestazioni: poche centinaia di byte a messaggio.
    let mut dallo_sdi: Vec<u32> = Vec::new();
    for blocco in uids.chunks(100) {
        let mut visti = std::collections::HashSet::new();
        let set = blocco.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
        let stream = session
            .uid_fetch(&set, "(RFC822.SIZE BODY.PEEK[HEADER])")
            .await
            .map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
        futures_util::pin_mut!(stream);
        while let Some(item) = stream.next().await {
            let fetch = item.map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
            if let (Some(uid), Some(h)) = (fetch.uid, fetch.header()) {
                visti.insert(uid);
                let troppo_grande = fetch.size.is_some_and(|d| d > DIMENSIONE_MAX_MESSAGGIO);
                if troppo_grande {
                    tracing::warn!("[sdi-pec] messaggio {uid} oltre {DIMENSIONE_MAX_MESSAGGIO} byte: non scaricato");
                } else if intestazioni_dallo_sdi(h) {
                    dallo_sdi.push(uid);
                }
            }
        }
        mancante = blocco.iter().copied().find(|u| !visti.contains(u));
        if mancante.is_some() {
            break;
        }
    }
    dallo_sdi.retain(|&u| mancante.map_or(true, |m| u < m));
    dallo_sdi.sort_unstable();

    // 2) messaggi dello SdI, interi.
    let mut letti: Vec<(u32, EsitoMessaggio)> = Vec::new();
    for blocco in dallo_sdi.chunks(25) {
        let set = blocco.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
        let stream = session
            .uid_fetch(&set, "BODY.PEEK[]")
            .await
            .map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
        futures_util::pin_mut!(stream);
        while let Some(item) = stream.next().await {
            let fetch = item.map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
            let (Some(uid), Some(body)) = (fetch.uid, fetch.body()) else { continue };
            letti.push((uid, analizza_messaggio(body)));
        }
        if let Some(m) = blocco.iter().copied().find(|u| !letti.iter().any(|(l, _)| l == u)) {
            mancante = Some(m);
            break;
        }
    }

    let buoni = uids.iter().filter(|&&u| mancante.map_or(true, |m| u < m)).count();
    if let Some(m) = mancante {
        tracing::warn!("[sdi-pec] messaggio {m} non ricevuto dal server: si riprende da lì al prossimo controllo");
        if buoni == 0 {
            return Err("La casella PEC ha interrotto la lettura dei messaggi: riprova tra poco".into());
        }
    }
    let mut out = Scarico { messaggi: buoni, max_uid: ultimo_uid, uid_validity: validity_server, ..Default::default() };
    if let Some(&ultimo) = uids[..buoni].last() {
        out.max_uid = out.max_uid.max(ultimo as i64);
    }
    for (uid, esito) in letti.into_iter().filter(|(u, _)| mancante.map_or(true, |m| *u < m)) {
        if out.indirizzo_sdi.is_none() {
            out.indirizzo_sdi = esito.indirizzo_sdi.clone();
        }
        if uid as i64 > soglia_notifiche {
            for (nome, xml) in esito.notifiche {
                if !out.notifiche.iter().any(|(x, _)| x == &nome) {
                    out.notifiche.push((nome, xml));
                }
            }
        }
        if soglia_fatture.is_some_and(|s| uid as i64 > s) {
            for (nome, dati) in esito.fatture {
                out.fatture.push(crate::sdi_ricezione::FileRicevuto { uid, nome, dati });
            }
            out.metadati.extend(esito.metadati);
        }
    }
    Ok(out)
}

static CONTROLLO_IN_CORSO: AtomicBool = AtomicBool::new(false);

/// Libera il "controllo in corso" anche se il controllo finisce con un errore
/// o un panic: altrimenti ogni controllo successivo risponderebbe "in corso".
struct GuardiaControllo;
impl Drop for GuardiaControllo {
    fn drop(&mut self) {
        CONTROLLO_IN_CORSO.store(false, Ordering::SeqCst);
    }
}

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
    if !crate::sdi_ricezione::data_valida(iso) {
        return None;
    }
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

/// Legge dalla casella PEC le notifiche SdI (e, se attiva, le fatture
/// ricevute) arrivate dopo l'ultimo controllo. Non segna i messaggi come letti.
pub async fn controlla_notifiche(state: &AppState) -> Result<Value, String> {
    if CONTROLLO_IN_CORSO.swap(true, Ordering::SeqCst) {
        return Ok(json!({ "ok": true, "inCorso": true, "aggiornati": [] }));
    }
    let _guardia = GuardiaControllo;
    controlla_notifiche_inner(state).await
}

/// Stato salvato della lettura casella.
#[derive(Debug, Clone, PartialEq)]
struct Cursori {
    notifiche_uid: i64,
    uid_validity: i64,
    /// (ultimo UID letto per le fatture, data di partenza) se la ricezione è attiva.
    ricezione: Option<(i64, String)>,
}

fn leggi_cursori(conn: &Connection) -> Result<Cursori, String> {
    conn.query_row(
        "SELECT COALESCE(pec_imap_last_uid,0), COALESCE(pec_imap_uidvalidity,0), COALESCE(pec_ricezione_attiva,0), \
                COALESCE(pec_ric_last_uid,0), COALESCE(pec_ric_da_data,'') FROM azienda WHERE id=1",
        [],
        |r| {
            let attiva = r.get::<_, i64>(2)? != 0;
            Ok(Cursori {
                notifiche_uid: r.get(0)?,
                uid_validity: r.get(1)?,
                ricezione: if attiva { Some((r.get(3)?, r.get(4)?)) } else { None },
            })
        },
    )
    .map_err(|e| e.to_string())
}

/// Data di partenza della ricezione: quella salvata o, se manca, il 1° gennaio.
fn inizio_ricezione(salvata: &str) -> String {
    if crate::sdi_ricezione::data_valida(salvata) {
        salvata.to_string()
    } else {
        format!("{}-01-01", &oggi()[..4])
    }
}

pub fn ricezione_attiva(state: &AppState) -> bool {
    tenant_conn(state)
        .ok()
        .and_then(|c| leggi_cursori(&crate::db::lock_conn(&c)).ok())
        .is_some_and(|c| c.ricezione.is_some())
}

/// Giri massimi per controllo (300 messaggi l'uno): oltre si continua al
/// controllo successivo, il cursore è già avanzato.
const GIRI_MAX: usize = 10;

/// Cosa leggere, dai cursori salvati e dai documenti in attesa di esito.
fn prepara_richiesta(cursori: &Cursori, attesa: Vec<String>) -> Richiesta {
    // Si cerca solo dal giorno prima dell'invio più vecchio in attesa (o
    // dall'inizio della ricezione), per non scaricare anni di posta.
    let mut date: Vec<String> = Vec::new();
    if let Some(piu_vecchio) = attesa.into_iter().filter(|d| !d.is_empty()).min() {
        date.push(crate::web::days_of(&piu_vecchio).map(|g| crate::web::iso_of_days(g - 1)).unwrap_or(piu_vecchio));
    }
    let mut dopo_uid = cursori.notifiche_uid;
    if let Some((ric_uid, da)) = &cursori.ricezione {
        date.push(inizio_ricezione(da));
        dopo_uid = dopo_uid.min(*ric_uid);
    }
    Richiesta {
        dopo_uid,
        uid_validity: cursori.uid_validity,
        da_data: date.into_iter().min().unwrap_or_else(oggi),
        notifiche_dopo_uid: cursori.notifiche_uid,
        fatture_dopo_uid: cursori.ricezione.as_ref().map(|(u, _)| *u),
    }
}

/// Fin dove la posta in arrivo di `anno` si può spostare in archivio senza
/// sottrarre messaggi alla lettura automatica: (ultimo UID letto, UIDVALIDITY).
/// `None` = la lettura parte da dopo quell'anno, non c'è nulla da proteggere.
pub fn limite_archivio(conn: &Connection, anno: i32) -> Result<Option<(i64, i64)>, String> {
    let r = prepara_richiesta(&leggi_cursori(conn)?, in_attesa(conn));
    let fine_anno = format!("{}-01-01", anno + 1);
    Ok((r.da_data < fine_anno).then_some((r.dopo_uid, r.uid_validity)))
}

/// Esito di un giro salvato nell'archivio.
#[derive(Debug, Default)]
struct Salvato {
    aggiornati: Vec<Value>,
    importate: Vec<Value>,
    doppioni: usize,
    errori: Vec<Value>,
    /// Le impostazioni della ricezione sono cambiate durante la lettura: il
    /// giro non vale per le fatture (lo rifarà il controllo successivo).
    superato: bool,
}

/// Salva un giro: notifiche, fatture, cursori. I cursori si rileggono qui,
/// sotto il lucchetto del database: se nel frattempo l'utente ha cambiato la
/// ricezione (spenta, nuova data), il giro non tocca fatture né cursore fatture.
fn salva_giro(conn: &mut Connection, letti: &Cursori, giro: &Scarico) -> Result<Salvato, String> {
    let ora = leggi_cursori(conn)?;
    let mut out = Salvato { aggiornati: registra(conn, &giro.notifiche), ..Default::default() };
    if let Some(addr) = &giro.indirizzo_sdi {
        let _ = conn.execute(
            "UPDATE azienda SET sdi_pec_destinatario=?1 WHERE id=1 AND COALESCE(sdi_pec_destinatario,'')=''",
            [addr],
        );
    }
    // Cursore notifiche: mai indietro nella stessa UIDVALIDITY.
    conn.execute(
        "UPDATE azienda SET pec_imap_last_uid = CASE WHEN COALESCE(pec_imap_uidvalidity,0)=?2 \
                THEN MAX(COALESCE(pec_imap_last_uid,0), ?1) ELSE ?1 END, \
                pec_imap_uidvalidity=?2, pec_ultimo_controllo=datetime('now') WHERE id=1",
        params![giro.max_uid, giro.uid_validity],
    )
    .map_err(|e| e.to_string())?;

    let ricezione_invariata = ora.ricezione.is_some() && ora.ricezione == letti.ricezione;
    if !ricezione_invariata {
        out.superato = letti.ricezione.is_some() || ora.ricezione.is_some();
        return Ok(out);
    }
    let r = crate::sdi_ricezione::registra_ricevuti(conn, &giro.fatture, &giro.metadati);
    out.importate = r.importate;
    out.doppioni = r.doppioni;
    out.errori = r.errori;
    // Un file non archiviato (database occupato, disco pieno) va riletto: il
    // cursore si ferma prima del suo messaggio.
    let fine = match r.primo_uid_non_archiviato {
        Some(u) => (u as i64 - 1).min(giro.max_uid),
        None => giro.max_uid,
    };
    conn.execute(
        "UPDATE azienda SET pec_ric_last_uid=?1, pec_ric_da_data=?2 WHERE id=1",
        params![fine, inizio_ricezione(&letti.ricezione.as_ref().map(|(_, d)| d.clone()).unwrap_or_default())],
    )
    .map_err(|e| e.to_string())?;
    Ok(out)
}

async fn controlla_notifiche_inner(state: &AppState) -> Result<Value, String> {
    let db_ko = |_| "Database non disponibile".to_string();
    let (cfg, mut cursori) = {
        let conn = tenant_conn(state).map_err(db_ko)?;
        let conn = crate::db::lock_conn(&conn);
        let cfg = leggi_config(&conn)?;
        let cursori = leggi_cursori(&conn)?;
        if in_attesa(&conn).is_empty() && cursori.ricezione.is_none() {
            return Ok(json!({ "ok": true, "messaggiLetti": 0, "aggiornati": [], "inAttesa": 0 }));
        }
        (cfg, cursori)
    };

    let mut session = imap_login(&cfg).await?;
    let mut tot = Salvato::default();
    let mut messaggi = 0usize;
    let mut indirizzo_sdi = None;
    let mut altri = false;
    let mut errore: Option<String> = None;
    for giro in 0..GIRI_MAX {
        let richiesta = {
            let conn = tenant_conn(state).map_err(db_ko)?;
            let conn = crate::db::lock_conn(&conn);
            prepara_richiesta(&cursori, in_attesa(&conn))
        };
        let letto = match tokio::time::timeout(TIMEOUT_GIRO, scarica(&mut session, &richiesta)).await {
            Ok(Ok(s)) => s,
            Ok(Err(e)) => {
                errore = Some(e);
                break;
            }
            Err(_) => {
                errore = Some("La casella PEC non risponde (tempo scaduto)".into());
                break;
            }
        };
        let pieno = letto.messaggi >= MESSAGGI_PER_GIRO;
        messaggi += letto.messaggi;
        indirizzo_sdi = indirizzo_sdi.or(letto.indirizzo_sdi.clone());
        let salvato = {
            let conn = tenant_conn(state).map_err(db_ko)?;
            let mut conn = crate::db::lock_conn(&conn);
            let s = salva_giro(&mut conn, &cursori, &letto)?;
            cursori = leggi_cursori(&conn)?;
            s
        };
        tot.aggiornati.extend(salvato.aggiornati);
        tot.importate.extend(salvato.importate);
        tot.doppioni += salvato.doppioni;
        tot.errori.extend(salvato.errori);
        tot.superato |= salvato.superato;
        if !pieno || salvato.superato {
            break;
        }
        altri = giro + 1 == GIRI_MAX;
    }
    let _ = session.logout().await;
    // Un errore dopo giri riusciti non butta via il lavoro fatto (già salvato).
    if let Some(e) = errore {
        if messaggi == 0 {
            return Err(e);
        }
        tracing::warn!("[sdi-pec] lettura interrotta dopo {messaggi} messaggi: {e}");
        altri = true;
    }

    let conn = tenant_conn(state).map_err(db_ko)?;
    let conn = crate::db::lock_conn(&conn);
    let ricevute = cursori.ricezione.is_some().then(|| {
        json!({ "importate": tot.importate, "doppioni": tot.doppioni, "errori": tot.errori })
    });
    Ok(json!({
        "ok": true,
        "messaggiLetti": messaggi,
        "aggiornati": tot.aggiornati,
        "inAttesa": in_attesa(&conn).len(),
        "indirizzoSdi": indirizzo_sdi,
        "ricevute": ricevute,
        "altriDaLeggere": altri || tot.superato,
    }))
}

/// Controllo periodico in background: ogni 30 minuti, solo se c'è qualcosa in
/// attesa di esito o se la ricezione fatture è attiva (altrimenti nessun
/// accesso alla casella).
pub fn spawn_watcher(state: AppState) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        loop {
            if ha_invii_in_attesa(&state) || ricezione_attiva(&state) {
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
        busta_trasporto("sdi23@pec.fatturapa.it", "sdi23@pec.fatturapa.it", &interno)
    }

    /// Busta di trasporto del gestore PEC (DPR 68/2005): `X-Trasporto`,
    /// `daticert.xml` col mittente certificato e il messaggio in postacert.eml.
    /// `intestazione` è ciò che compare in From/Reply-To (lo sceglie chi scrive).
    fn busta_trasporto(certificato: &str, intestazione: &str, interno: &str) -> Vec<u8> {
        format!(
            "From: \"Per conto di: {intestazione}\" <posta-certificata@pec.gestore.it>\r\n\
Reply-To: {intestazione}\r\nTo: azienda@pec.it\r\nSubject: POSTA CERTIFICATA: Notifica\r\nX-Trasporto: posta-certificata\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"EXT\"\r\n\r\n\
--EXT\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nMessaggio di posta certificata\r\n\
--EXT\r\nContent-Type: application/xml; name=\"daticert.xml\"\r\nContent-Disposition: attachment; filename=\"daticert.xml\"\r\n\r\n\
<?xml version=\"1.0\" encoding=\"UTF-8\"?><postacert tipo=\"posta-certificata\" errore=\"nessuno\"><intestazione>\
<mittente>{certificato}</mittente><destinatari tipo=\"certificato\">azienda@pec.it</destinatari><oggetto>Notifica</oggetto>\
</intestazione><dati><gestore-emittente>Gestore</gestore-emittente></dati></postacert>\r\n\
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
                    let solo_intestazioni = resto.to_uppercase().contains("[HEADER]");
                    for (seq, (uid, raw)) in messaggi.iter().enumerate() {
                        // Contenuto vuoto = il server non lo restituisce (FETCH interrotto).
                        if richiesti.contains(uid) && !raw.is_empty() {
                            let (sezione, dati): (&str, &[u8]) = if solo_intestazioni {
                                let fine = raw.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4).unwrap_or(raw.len());
                                ("BODY[HEADER]", &raw[..fine])
                            } else {
                                ("BODY[]", raw)
                            };
                            let dimensione = if solo_intestazioni { format!("RFC822.SIZE {} ", raw.len()) } else { String::new() };
                            w.write_all(format!("* {} FETCH (UID {uid} {dimensione}{sezione} {{{}}}\r\n", seq + 1, dati.len()).as_bytes()).await.unwrap();
                            w.write_all(dati).await.unwrap();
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

    async fn scarica_casella(messaggi: Vec<(u32, Vec<u8>)>) -> Result<Scarico, String> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(server_imap_finto(listener, messaggi, 42, Default::default()));
        let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        let mut session = login_su(tcp, "azienda@pec.it", "segreta").await.unwrap();
        scarica_notifiche(&mut session, 5, 42, "2026-10-13").await
    }

    /// Il server si interrompe a metà: il cursore non deve superare ciò che è
    /// stato letto davvero.
    #[tokio::test]
    async fn un_messaggio_non_ricevuto_ferma_il_cursore() {
        let mut casella = casella_di_prova();
        casella[2].1.clear(); // il 9 non arriva
        let s = scarica_casella(casella).await.unwrap();
        assert_eq!((s.max_uid, s.messaggi, s.notifiche.len()), (7, 1, 1));

        let mut casella = casella_di_prova();
        casella.iter_mut().for_each(|m| m.1.clear());
        assert!(scarica_casella(casella).await.is_err(), "niente letto: errore, non «tutto letto»");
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
        assert!(comandi.contains("UID FETCH 7,9,11 (RFC822.SIZE BODY.PEEK[HEADER])"), "comandi:\n{comandi}");
        // Il messaggio 11 (non dello SdI) non si scarica intero.
        assert!(comandi.contains("UID FETCH 7,9 BODY.PEEK[]"), "comandi:\n{comandi}");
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

    // ── ricezione fatture passive ─────────────────────────────────────────────

    #[test]
    fn riconosce_fatture_e_metadati_dal_nome() {
        assert!(e_nome_fattura("IT09876543210_00042.xml"));
        assert!(e_nome_fattura("IT09876543210_00042.xml.p7m"));
        assert!(e_nome_fattura("ITRSSMRA80A01H501U_a1B2c.XML.P7M"));
        assert!(!e_nome_fattura("IT09876543210_00042_MT_001.xml"));
        assert!(!e_nome_fattura("IT09876543210_00042_NS_001.xml"));
        assert!(!e_nome_fattura("daticert.xml"));
        assert!(!e_nome_fattura("fattura.pdf"));
        assert!(e_nome_metadati("IT09876543210_00042_MT_001.xml"));
        assert!(!e_nome_metadati("IT09876543210_00042.xml"));
    }

    const MT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<ns3:FileMetadati xmlns:ns3="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fattura/messaggi/v1.0" versione="1.0">
<IdentificativoSdI>4455667788</IdentificativoSdI><NomeFile>IT09876543210_00042.xml.p7m</NomeFile>
<CodiceDestinatario>0000000</CodiceDestinatario><Formato>FPR12</Formato><TentativiInvio>1</TentativiInvio><MessageId>1</MessageId>
</ns3:FileMetadati>"#;

    /// PEC dello SdI con fattura firmata (base64) + metadati, nella busta del gestore.
    fn busta_fattura(mittente: &str) -> Vec<u8> {
        busta_fattura_da(mittente, mittente)
    }

    fn busta_fattura_da(certificato: &str, mittente: &str) -> Vec<u8> {
        use base64::Engine;
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/p7m");
        let p7m = std::fs::read(dir.join("fattura_ber.xml.p7m")).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(p7m);
        let b64: String = b64.as_bytes().chunks(76).map(|c| format!("{}\r\n", String::from_utf8_lossy(c))).collect();
        let mt = MT.replace('\n', "\r\n");
        let interno = format!(
            "From: {mittente}\r\nTo: azienda@pec.it\r\nSubject: Invio File 4455667788\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"INT\"\r\n\r\n\
--INT\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nFattura dal SdI\r\n\
--INT\r\nContent-Type: application/octet-stream; name=\"IT09876543210_00042.xml.p7m\"\r\nContent-Transfer-Encoding: base64\r\n\
Content-Disposition: attachment; filename=\"IT09876543210_00042.xml.p7m\"\r\n\r\n{b64}\
--INT\r\nContent-Type: text/xml; name=\"IT09876543210_00042_MT_001.xml\"\r\n\
Content-Disposition: attachment; filename=\"IT09876543210_00042_MT_001.xml\"\r\n\r\n{mt}\r\n--INT--\r\n"
        );
        busta_trasporto(certificato, mittente, &interno)
    }

    #[test]
    fn estrae_fattura_e_metadati_solo_se_li_manda_lo_sdi() {
        let esito = analizza_messaggio(&busta_fattura("sdi07@pec.fatturapa.it"));
        assert_eq!(esito.fatture.len(), 1, "{:?}", esito.fatture.iter().map(|f| &f.0).collect::<Vec<_>>());
        assert_eq!(esito.fatture[0].0, "IT09876543210_00042.xml.p7m");
        assert_eq!(esito.metadati.len(), 1);
        assert!(esito.notifiche.is_empty(), "i metadati non sono notifiche");
        // Stessi allegati da un indirizzo qualunque: non è una fattura ricevuta dallo SdI.
        let esito = analizza_messaggio(&busta_fattura("truffa@pec.esempio.it"));
        assert!(esito.fatture.is_empty() && esito.metadati.is_empty());
        // PEC vera di un altro, che nelle intestazioni finge di essere lo SdI.
        let esito = analizza_messaggio(&busta_fattura_da("truffa@pec.esempio.it", "sdi07@pec.fatturapa.it"));
        assert!(esito.fatture.is_empty() && esito.indirizzo_sdi.is_none());
        // Mail normale (niente busta di trasporto) con Reply-To dello SdI.
        let finta = String::from_utf8(busta_fattura("sdi07@pec.fatturapa.it")).unwrap().replace("X-Trasporto: posta-certificata", "X-Trasporto: errore");
        assert!(analizza_messaggio(finta.as_bytes()).fatture.is_empty());
    }

    #[test]
    fn indirizzo_sdi_esatto() {
        assert!(e_indirizzo_sdi("sdi07@pec.fatturapa.it"));
        assert!(e_indirizzo_sdi("SDI123@PEC.FATTURAPA.IT"));
        assert!(!e_indirizzo_sdi("x.sdi01@pec.fatturapa.it"));
        assert!(!e_indirizzo_sdi("sdi01@pec.fatturapa.it.evil.com"));
        assert!(!e_indirizzo_sdi("sdi@pec.fatturapa.it"));
        assert!(!e_indirizzo_sdi("sdi1234@pec.fatturapa.it"));
    }

    /// Dalla casella all'acquisto: server IMAP finto, archivio vero.
    #[tokio::test]
    async fn la_fattura_ricevuta_via_pec_diventa_un_acquisto_una_volta_sola() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let messaggi = vec![
            (4, busta_fattura("sdi07@pec.fatturapa.it")),
            (5, busta_pec("IT01234567890_0000A_NS_001.xml", NS)),
            (6, busta_fattura("truffa@pec.esempio.it")),
        ];
        let srv = tokio::spawn(server_imap_finto(listener, messaggi, 42, Default::default()));
        let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        let mut session = login_su(tcp, "azienda@pec.it", "segreta").await.unwrap();
        // Notifiche già lette fino al 5, fatture mai lette: la NS non si riregistra.
        let r = Richiesta { dopo_uid: 0, uid_validity: 42, da_data: "2026-01-01".into(), notifiche_dopo_uid: 5, fatture_dopo_uid: Some(0) };
        let s = scarica(&mut session, &r).await.unwrap();
        session.logout().await.unwrap();
        srv.await.unwrap();
        assert!(s.notifiche.is_empty(), "{:?}", s.notifiche);
        assert_eq!(s.fatture.len(), 1);
        assert_eq!(s.max_uid, 6);

        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let mut conn = conn.lock().unwrap();
        let v = crate::sdi_ricezione::registra_ricevuti(&mut conn, &s.fatture, &s.metadati);
        assert_eq!(v.importate.len(), 1, "{v:?}");
        assert_eq!(v.importate[0]["numero"], "FB/118");
        let (ident, origine): (String, String) = conn
            .query_row("SELECT sdi_identificativo, origine FROM acquisti WHERE numero_fornitore='FB/118'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((ident.as_str(), origine.as_str()), ("4455667788", "PEC"));

        // Stesso messaggio riletto (cursore perso, UIDVALIDITY cambiata...): nessun doppione.
        let v = crate::sdi_ricezione::registra_ricevuti(&mut conn, &s.fatture, &s.metadati);
        assert!(v.importate.is_empty(), "{v:?}");
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM acquisti WHERE numero_fornitore='FB/118'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        let esito: String = conn.query_row("SELECT esito FROM sdi_file_ricevuti", [], |r| r.get(0)).unwrap();
        assert_eq!(esito, "IMPORTATA");
    }

    #[test]
    fn un_file_rotto_resta_in_archivio_con_l_errore_e_non_blocca_gli_altri() {
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let mut conn = conn.lock().unwrap();
        let fixture = std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/p7m/fattura.xml")).unwrap();
        let files = vec![
            crate::sdi_ricezione::FileRicevuto { uid: 1, nome: "IT11111111111_00001.xml.p7m".into(), dati: b"rotto".to_vec() },
            crate::sdi_ricezione::FileRicevuto { uid: 2, nome: "IT09876543210_00042.xml".into(), dati: fixture },
        ];
        let v = crate::sdi_ricezione::registra_ricevuti(&mut conn, &files, &[]);
        assert_eq!(v.importate.len(), 1, "{v:?}");
        assert_eq!(v.errori.len(), 1, "{v:?}");
        let (esito, errore): (String, String) = conn
            .query_row("SELECT esito, errore FROM sdi_file_ricevuti WHERE nome_file LIKE 'IT111%'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(esito, "ERRORE");
        assert!(!errore.is_empty());
    }

    /// L'utente cambia la ricezione mentre un controllo legge la casella: il
    /// giro vecchio non deve né importare né spostare il cursore delle fatture.
    #[test]
    fn un_giro_superato_dalle_impostazioni_non_tocca_le_fatture() {
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let mut conn = conn.lock().unwrap();
        conn.execute("UPDATE azienda SET pec_ricezione_attiva=1, pec_ric_last_uid=0, pec_ric_da_data='2026-01-01' WHERE id=1", []).unwrap();
        let letti = leggi_cursori(&conn).unwrap();
        // Nel frattempo: nuova data di partenza (PUT /ricezione).
        conn.execute("UPDATE azienda SET pec_ric_last_uid=0, pec_ric_da_data='2025-01-01' WHERE id=1", []).unwrap();
        let fixture = std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/p7m/fattura.xml")).unwrap();
        let giro = Scarico {
            messaggi: 1,
            max_uid: 4000,
            uid_validity: 42,
            fatture: vec![crate::sdi_ricezione::FileRicevuto { uid: 4000, nome: "IT09876543210_00042.xml".into(), dati: fixture }],
            ..Default::default()
        };
        let s = salva_giro(&mut conn, &letti, &giro).unwrap();
        assert!(s.superato && s.importate.is_empty());
        let (uid, data): (i64, String) = conn
            .query_row("SELECT pec_ric_last_uid, pec_ric_da_data FROM azienda WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((uid, data.as_str()), (0, "2025-01-01"), "la nuova data resta e il cursore riparte da capo");

        // Giro valido: importa e avanza.
        let letti = leggi_cursori(&conn).unwrap();
        let s = salva_giro(&mut conn, &letti, &giro).unwrap();
        assert_eq!(s.importate.len(), 1);
        let uid: i64 = conn.query_row("SELECT pec_ric_last_uid FROM azienda WHERE id=1", [], |r| r.get(0)).unwrap();
        assert_eq!(uid, 4000);
    }

    #[test]
    fn archivio_protegge_solo_la_posta_ancora_da_leggere() {
        let p = prepara();
        let conn = tenant_conn(&p.state).unwrap();
        let conn = conn.lock().unwrap();
        for t in TABELLE {
            conn.execute(&format!("UPDATE {t} SET stato_sdi='CONSEGNATA' WHERE stato_sdi='INVIATA'"), []).unwrap();
        }
        assert_eq!(limite_archivio(&conn, 2024).unwrap(), None, "ricezione spenta: nulla da proteggere");
        conn.execute(
            "UPDATE azienda SET pec_ricezione_attiva=1, pec_ric_da_data='2025-01-01', pec_ric_last_uid=70, pec_imap_last_uid=90, pec_imap_uidvalidity=42 WHERE id=1",
            [],
        )
        .unwrap();
        assert_eq!(limite_archivio(&conn, 2024).unwrap(), None, "prima della data di partenza");
        assert_eq!(limite_archivio(&conn, 2025).unwrap(), Some((70, 42)), "vale il cursore più indietro");
    }
}
