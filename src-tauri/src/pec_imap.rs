//! Casella PEC integrata: operazioni IMAP (cartelle, elenco, messaggio).
//!
//! Le cartelle si aprono con `EXAMINE` (sola lettura) e i messaggi con
//! `BODY.PEEK`: guardare la casella da Ordeva non cambia lo stato "letto",
//! che l'utente vede anche negli altri programmi (piano §2.3).
//!
//! Una connessione resta aperta qualche minuto e si riusa tra una richiesta e
//! l'altra: aprire un messaggio dopo l'elenco non rifà il login. Le richieste
//! passano una alla volta (i gestori PEC limitano le connessioni).

use std::time::{Duration, SystemTime};

use futures_util::future::BoxFuture;
use futures_util::StreamExt;
use serde::Serialize;

use crate::pec_casella::{intestazione, nome_cartella_leggibile, Intestazione};
use crate::sdi_pec::{ImapSession, ImapStream, PecConfig, DIMENSIONE_MAX_MESSAGGIO};

pub const PER_PAGINA_MAX: usize = 100;
const INATTIVITA_MAX: Duration = Duration::from_secs(4 * 60);
const ATTESA_NOOP: Duration = Duration::from_secs(5);
const ATTESA_LOGIN: Duration = Duration::from_secs(40);
/// Un messaggio da 40 MB su una linea lenta ci sta; una rete morta no.
const ATTESA_OPERAZIONE: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cartella {
    /// Nome IMAP: va rimandato così com'è.
    pub nome: String,
    pub etichetta: String,
    /// inbox, sent, drafts, trash, junk, archive o vuoto.
    pub speciale: &'static str,
}

pub async fn cartelle<S: ImapStream>(s: &mut async_imap::Session<S>) -> Result<Vec<Cartella>, String> {
    use async_imap::types::NameAttribute as A;
    let mut out = Vec::new();
    {
        let stream = s.list(Some(""), Some("*")).await.map_err(|e| format!("Elenco cartelle non riuscito: {e}"))?;
        futures_util::pin_mut!(stream);
        while let Some(n) = stream.next().await {
            let n = n.map_err(|e| format!("Elenco cartelle non riuscito: {e}"))?;
            if n.attributes().iter().any(|a| matches!(a, A::NoSelect)) {
                continue;
            }
            let nome = n.name().to_string();
            let speciale = if nome.eq_ignore_ascii_case("INBOX") {
                "inbox"
            } else {
                n.attributes()
                    .iter()
                    .find_map(|a| match a {
                        A::Sent => Some("sent"),
                        A::Drafts => Some("drafts"),
                        A::Trash => Some("trash"),
                        A::Junk => Some("junk"),
                        A::Archive => Some("archive"),
                        _ => None,
                    })
                    .unwrap_or("")
            };
            let etichetta = nome_cartella_leggibile(&nome);
            out.push(Cartella { nome, etichetta, speciale });
        }
    }
    // Prima la posta in arrivo, poi le cartelle speciali, poi le altre in ordine.
    let peso = |c: &Cartella| match c.speciale {
        "inbox" => 0,
        "sent" => 1,
        "drafts" => 2,
        "archive" => 3,
        "junk" => 4,
        "trash" => 5,
        _ => 6,
    };
    out.sort_by(|a, b| peso(a).cmp(&peso(b)).then_with(|| a.etichetta.to_lowercase().cmp(&b.etichetta.to_lowercase())));
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pagina {
    pub totale: usize,
    pub pagina: usize,
    pub per_pagina: usize,
    pub messaggi: Vec<Intestazione>,
}

fn esamina_errore(cartella: &str, e: impl std::fmt::Display) -> String {
    format!("Apertura della cartella «{}» non riuscita: {e}", nome_cartella_leggibile(cartella))
}

/// Una pagina di messaggi, dal più recente. `criterio` viene da
/// `pec_casella::criterio_ricerca` (mai testo dell'utente così com'è).
pub async fn elenco<S: ImapStream>(
    s: &mut async_imap::Session<S>,
    cartella: &str,
    criterio: &str,
    pagina: usize,
    per_pagina: usize,
) -> Result<Pagina, String> {
    let per_pagina = per_pagina.clamp(1, PER_PAGINA_MAX);
    s.examine(cartella).await.map_err(|e| esamina_errore(cartella, e))?;
    let mut uids: Vec<u32> = s
        .uid_search(criterio)
        .await
        .map_err(|e| format!("Ricerca non riuscita: {e}"))?
        .into_iter()
        .collect();
    uids.sort_unstable_by(|a, b| b.cmp(a));
    let totale = uids.len();
    let scelti: Vec<u32> = uids.into_iter().skip(pagina.saturating_mul(per_pagina)).take(per_pagina).collect();
    let mut messaggi = Vec::with_capacity(scelti.len());
    if !scelti.is_empty() {
        let set = scelti.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        let stream = s
            .uid_fetch(&set, "(UID FLAGS RFC822.SIZE BODY.PEEK[HEADER])")
            .await
            .map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
        futures_util::pin_mut!(stream);
        while let Some(f) = stream.next().await {
            let f = f.map_err(|e| format!("Lettura messaggi non riuscita: {e}"))?;
            let Some(uid) = f.uid else { continue };
            let letto = f.flags().any(|fl| matches!(fl, async_imap::types::Flag::Seen));
            messaggi.push(intestazione(uid, f.header().unwrap_or_default(), letto, f.size.unwrap_or(0)));
        }
    }
    // Il server può rispondere in un altro ordine.
    messaggi.sort_by_key(|m| std::cmp::Reverse(m.uid));
    Ok(Pagina { totale, pagina, per_pagina, messaggi })
}

/// Messaggio intero (senza segnarlo come letto).
pub async fn scarica<S: ImapStream>(s: &mut async_imap::Session<S>, cartella: &str, uid: u32) -> Result<Vec<u8>, String> {
    s.examine(cartella).await.map_err(|e| esamina_errore(cartella, e))?;
    let mut dimensione = None;
    {
        let stream = s.uid_fetch(uid.to_string(), "(UID RFC822.SIZE)").await.map_err(|e| format!("Lettura non riuscita: {e}"))?;
        futures_util::pin_mut!(stream);
        while let Some(f) = stream.next().await {
            let f = f.map_err(|e| format!("Lettura non riuscita: {e}"))?;
            if f.uid == Some(uid) {
                dimensione = f.size;
            }
        }
    }
    match dimensione {
        None => return Err(NON_TROVATO.into()),
        Some(d) if d > DIMENSIONE_MAX_MESSAGGIO => {
            return Err(format!("Messaggio troppo grande per aprirlo in Ordeva ({} MB)", d / (1024 * 1024)))
        }
        Some(_) => {}
    }
    let stream = s.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").await.map_err(|e| format!("Lettura non riuscita: {e}"))?;
    futures_util::pin_mut!(stream);
    let mut corpo = None;
    while let Some(f) = stream.next().await {
        let f = f.map_err(|e| format!("Lettura non riuscita: {e}"))?;
        if f.uid == Some(uid) {
            corpo = f.body().map(<[u8]>::to_vec);
        }
    }
    corpo.ok_or_else(|| NON_TROVATO.into())
}

pub const NON_TROVATO: &str = "Messaggio non trovato: forse è stato spostato o cancellato";

/// Segna letto / da leggere: l'unica operazione che cambia la casella, e solo
/// su richiesta esplicita. Qui serve `SELECT` (EXAMINE è in sola lettura).
pub async fn segna_letto<S: ImapStream>(s: &mut async_imap::Session<S>, cartella: &str, uid: u32, letto: bool) -> Result<(), String> {
    s.select(cartella).await.map_err(|e| esamina_errore(cartella, e))?;
    let comando = if letto { "+FLAGS.SILENT (\\Seen)" } else { "-FLAGS.SILENT (\\Seen)" };
    let stream = s.uid_store(uid.to_string(), comando).await.map_err(|e| format!("Modifica non riuscita: {e}"))?;
    futures_util::pin_mut!(stream);
    while let Some(r) = stream.next().await {
        r.map_err(|e| format!("Modifica non riuscita: {e}"))?;
    }
    Ok(())
}

/// Nomi comuni della cartella della posta inviata, per i server che non la
/// marcano con `\Sent` (RFC 6154).
const NOMI_INVIATA: [&str; 6] = ["sent", "inviata", "posta inviata", "sent items", "elementi inviati", "sent messages"];

/// Cartella della posta inviata: quella marcata dal server, altrimenti per nome.
/// Solo al primo livello: "Clienti/Inviata" è una cartella fatta dall'utente.
pub fn cartella_inviata(cartelle: &[Cartella]) -> Option<&Cartella> {
    cartelle.iter().find(|c| c.speciale == "sent").or_else(|| {
        cartelle.iter().find(|c| {
            let nome = c.etichetta.trim().to_lowercase();
            let nome = nome.strip_prefix("inbox").and_then(|n| n.strip_prefix(['/', '.'])).unwrap_or(&nome);
            NOMI_INVIATA.contains(&nome)
        })
    })
}

/// Copia del messaggio spedito nella cartella Inviata (molti gestori PEC non
/// la fanno da soli). Restituisce la cartella usata, `None` se non ce n'è una.
pub async fn salva_in_inviata<S: ImapStream>(s: &mut async_imap::Session<S>, grezzo: &[u8]) -> Result<Option<String>, String> {
    let elenco = cartelle(s).await?;
    let Some(inviata) = cartella_inviata(&elenco) else { return Ok(None) };
    s.append(&inviata.nome, Some("(\\Seen)"), None, grezzo)
        .await
        .map_err(|e| format!("Copia in «{}» non riuscita: {e}", inviata.etichetta))?;
    Ok(Some(inviata.etichetta.clone()))
}

// ── connessione riusata ──────────────────────────────────────────────────────

struct Aperta {
    chiave: String,
    sessione: ImapSession,
    /// Orologio di sistema e non `Instant`, che si ferma con il computer in stop.
    usata: SystemTime,
}

impl Aperta {
    fn recente(&self) -> bool {
        self.usata.elapsed().is_ok_and(|d| d < INATTIVITA_MAX)
    }
}

static CONNESSIONE: tokio::sync::Mutex<Option<Aperta>> = tokio::sync::Mutex::const_new(None);

/// La connessione vale per server, utente e password: se cambiano nelle
/// impostazioni se ne apre un'altra.
fn chiave(cfg: &PecConfig) -> String {
    use sha2::Digest;
    let impronta = sha2::Sha256::digest(format!("{}\n{}\n{}\n{}", cfg.imap_host, cfg.imap_port, cfg.user, cfg.pass));
    impronta.iter().map(|b| format!("{b:02x}")).collect()
}

/// Attende `f` al massimo `max`: con la rete caduta una lettura IMAP resta
/// appesa per minuti, e la connessione è una sola per tutte le richieste.
async fn entro<T>(max: Duration, f: impl std::future::Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(max, f).await.unwrap_or_else(|_| Err("Il server PEC non risponde, riprova tra poco".into()))
}

/// Se un errore sulla connessione riusata si può ritentare con una nuova.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Ritenta {
    Si,
    /// Operazioni che ripetute lasciano un doppione (APPEND).
    No,
}

/// Esegue `op` su una connessione alla casella: riusa quella aperta se è
/// ancora buona, altrimenti fa login.
pub async fn con_sessione<T: Send>(
    cfg: &PecConfig,
    ritenta: Ritenta,
    op: impl for<'a> Fn(&'a mut ImapSession) -> BoxFuture<'a, Result<T, String>>,
) -> Result<T, String> {
    let mut posto = CONNESSIONE.lock().await;
    let chiave = chiave(cfg);
    if let Some(mut a) = posto.take().filter(|a| a.chiave == chiave && a.recente()) {
        // NOOP: se il server ha chiuso la connessione lo si scopre qui, non a metà.
        let viva = matches!(tokio::time::timeout(ATTESA_NOOP, a.sessione.noop()).await, Ok(Ok(_)));
        if viva {
            match entro(ATTESA_OPERAZIONE, op(&mut a.sessione)).await {
                Ok(v) => {
                    *posto = Some(Aperta { usata: SystemTime::now(), ..a });
                    return Ok(v);
                }
                // Messaggio sparito o troppo grande: riprovare non cambia nulla.
                Err(e) if e == NON_TROVATO || e.starts_with("Messaggio troppo grande") => {
                    *posto = Some(Aperta { usata: SystemTime::now(), ..a });
                    return Err(e);
                }
                Err(e) if ritenta == Ritenta::No => return Err(e),
                // Altri errori possono voler dire connessione caduta a metà: si riprova da capo.
                Err(e) => tracing::debug!("[pec-casella] connessione riusata, errore: {e}; nuovo login"),
            }
        }
    }
    let mut sessione = entro(ATTESA_LOGIN, crate::sdi_pec::imap_login(cfg)).await?;
    let esito = entro(ATTESA_OPERAZIONE, op(&mut sessione)).await;
    if esito.is_ok() {
        *posto = Some(Aperta { chiave, sessione, usata: SystemTime::now() });
    } else {
        let _ = tokio::time::timeout(ATTESA_NOOP, sessione.logout()).await;
    }
    esito
}

#[cfg(test)]
#[path = "pec_imap_tests.rs"]
mod tests;
