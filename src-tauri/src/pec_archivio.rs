//! Archivio per anno della casella PEC (piano §2.6): sposta sul server i
//! messaggi di un anno passato nella cartella `Archivio/<anno>`.
//!
//! È l'unica funzione che sposta posta, quindi va con i piedi di piombo:
//! - solo anni conclusi e solo su conferma dell'utente;
//! - della posta in arrivo si spostano solo messaggi che la ricezione fatture
//!   ha già letto (`limite_uid`): gli altri finirebbero fuori dal suo raggio;
//! - solo con `UID MOVE`, che il server esegue per intero messaggio per
//!   messaggio. Copia + cancellazione, se si interrompe a metà, lascia doppioni:
//!   sui server senza MOVE si rimanda alla webmail;
//! - dopo ogni spostamento si ricontrolla cosa è sparito davvero dall'origine.
//!
//! Si procede a blocchi, uno per richiesta e da una sola cartella: l'utente
//! vede l'avanzamento e, se cade la rete, si riprende da dove si era rimasti.

use futures_util::StreamExt;
use serde::Serialize;

use crate::pec_imap::{cartella_inviata, cartelle, Cartella};
use crate::sdi_pec::ImapStream;

pub const PER_BLOCCO: usize = 200;
const ANNI_MAX: i32 = 20;
const NOMI_ARCHIVIO: [&str; 3] = ["archivio", "archive", "archives"];

type Sessione<S> = async_imap::Session<S>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Anno {
    pub anno: i32,
    pub arrivo: usize,
    pub inviata: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blocco {
    pub spostati: usize,
    /// `false`: va richiesto un altro blocco.
    pub finito: bool,
    /// Lasciati in arrivo perché la ricezione fatture non li ha ancora letti.
    pub non_letti_da_ordeva: usize,
    pub cartella: String,
}

/// Criterio per i messaggi arrivati in un anno (data di arrivo sul server).
fn criterio(anno: i32) -> String {
    format!("SINCE 1-Jan-{anno} BEFORE 1-Jan-{}", anno + 1)
}

/// `UID SEARCH` che distingue "nessun messaggio" da "ricerca rifiutata":
/// `uid_search` di async-imap restituisce un elenco vuoto in entrambi i casi.
async fn cerca<S: ImapStream>(s: &mut Sessione<S>, criterio: &str) -> Result<Vec<u32>, String> {
    use async_imap::imap_proto::{MailboxDatum, Response, Status};
    let ko = |e: String| format!("Ricerca non riuscita: {e}");
    let id = s.run_command(format!("UID SEARCH {criterio}")).await.map_err(|e| ko(e.to_string()))?;
    let mut uids: Vec<u32> = Vec::new();
    loop {
        let Some(r) = s.read_response().await.map_err(|e| ko(e.to_string()))? else {
            return Err(ko("connessione interrotta".into()));
        };
        match r.parsed() {
            Response::MailboxData(MailboxDatum::Search(trovati)) => uids.extend(trovati),
            Response::Done { tag, status, information, .. } if *tag == id => {
                if *status != Status::Ok {
                    return Err(ko(information.as_deref().unwrap_or("rifiutata dal server").to_string()));
                }
                break;
            }
            _ => {}
        }
    }
    uids.sort_unstable();
    Ok(uids)
}

fn in_arrivo(elenco: &[Cartella]) -> Result<&Cartella, String> {
    elenco.iter().find(|c| c.speciale == "inbox").ok_or_else(|| "Posta in arrivo non trovata".to_string())
}

/// Messaggi per anno, dal più recente, prima di `anno_corrente`.
pub async fn anni<S: ImapStream>(s: &mut Sessione<S>, anno_corrente: i32) -> Result<Vec<Anno>, String> {
    let elenco = cartelle(s).await?;
    let mut out: Vec<Anno> = Vec::new();
    let coppie = [(Some(in_arrivo(&elenco)?), true), (cartella_inviata(&elenco), false)];
    for (cartella, arrivo) in coppie {
        let Some(c) = cartella else { continue };
        s.examine(&c.nome).await.map_err(|e| format!("Apertura di «{}» non riuscita: {e}", c.etichetta))?;
        let mut mancano = cerca(s, &format!("BEFORE 1-Jan-{anno_corrente}")).await?.len();
        for anno in (anno_corrente - ANNI_MAX..anno_corrente).rev() {
            if mancano == 0 {
                break;
            }
            let n = cerca(s, &criterio(anno)).await?.len();
            mancano = mancano.saturating_sub(n);
            if n == 0 {
                continue;
            }
            let i = out.iter().position(|a| a.anno == anno).unwrap_or_else(|| {
                out.push(Anno { anno, arrivo: 0, inviata: 0 });
                out.len() - 1
            });
            if arrivo {
                out[i].arrivo = n;
            } else {
                out[i].inviata = n;
            }
        }
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.anno));
    Ok(out)
}

/// Nomi IMAP di (cartella Archivio, cartella dell'anno). Usa un archivio già
/// presente; se il server tiene tutto sotto INBOX ("INBOX.Sent") fa lo stesso.
fn percorso(elenco: &[Cartella], delimitatore: &str, anno: i32) -> (String, String) {
    let d = delimitatore;
    let base = elenco
        .iter()
        .find(|c| c.speciale == "archive")
        .or_else(|| {
            elenco.iter().find(|c| {
                let nome = c.etichetta.to_lowercase();
                let nome = nome.strip_prefix(&format!("inbox{d}")).unwrap_or(&nome);
                NOMI_ARCHIVIO.contains(&nome)
            })
        })
        .map(|c| c.nome.clone())
        .unwrap_or_else(|| {
            let altre: Vec<&Cartella> = elenco.iter().filter(|c| c.speciale != "inbox").collect();
            let prefisso = format!("INBOX{d}");
            let sotto_inbox = !altre.is_empty() && altre.iter().all(|c| c.nome.to_uppercase().starts_with(&prefisso));
            if sotto_inbox { format!("INBOX{d}Archivio") } else { "Archivio".to_string() }
        });
    let anno = format!("{base}{d}{anno}");
    (base, anno)
}

async fn delimitatore<S: ImapStream>(s: &mut Sessione<S>) -> Result<String, String> {
    let stream = s.list(Some(""), Some("INBOX")).await.map_err(|e| format!("Elenco cartelle non riuscito: {e}"))?;
    futures_util::pin_mut!(stream);
    let mut out = None;
    while let Some(n) = stream.next().await {
        let n = n.map_err(|e| format!("Elenco cartelle non riuscito: {e}"))?;
        out = out.or(n.delimiter().map(str::to_string));
    }
    Ok(out.unwrap_or_else(|| "/".into()))
}

/// Crea (se manca) `Archivio/<anno>` e ne restituisce il nome IMAP.
async fn prepara_cartella<S: ImapStream>(s: &mut Sessione<S>, elenco: &[Cartella], anno: i32) -> Result<String, String> {
    let d = delimitatore(s).await?;
    let (base, destinazione) = percorso(elenco, &d, anno);
    let esiste = |n: &str| elenco.iter().any(|c| c.nome == n);
    if esiste(&destinazione) {
        return Ok(destinazione);
    }
    if !esiste(&base) {
        // Può fallire se c'è già ma non è selezionabile: conta la cartella dell'anno.
        let _ = s.create(&base).await;
        let _ = s.subscribe(&base).await;
    }
    let mut destinazione = destinazione;
    if let Err(e) = s.create(&destinazione).await {
        // Alcuni server accettano cartelle solo sotto INBOX.
        let sotto_inbox = format!("INBOX{d}{destinazione}");
        if destinazione.to_uppercase().starts_with("INBOX") {
            return Err(format!("Il server non permette di creare la cartella «{destinazione}»: {e}"));
        }
        if !esiste(&sotto_inbox) {
            let _ = s.create(format!("INBOX{d}{base}")).await;
            s.create(&sotto_inbox).await.map_err(|e| format!("Il server non permette di creare la cartella «{destinazione}»: {e}"))?;
        }
        destinazione = sotto_inbox;
    }
    // Senza iscrizione alcuni programmi di posta non la mostrano.
    let _ = s.subscribe(&destinazione).await;
    Ok(destinazione)
}

async fn richiede_move<S: ImapStream>(s: &mut Sessione<S>) -> Result<(), String> {
    let c = s.capabilities().await.map_err(|e| format!("Il server PEC non risponde: {e}"))?;
    if c.has_str("MOVE") {
        Ok(())
    } else if !c.has_str("IMAP4rev1") {
        // Nessuna risposta valida: connessione caduta, non un limite del server.
        Err("Il server PEC non risponde: riprova".into())
    } else {
        Err("Il server di questa casella non permette di spostare i messaggi in modo sicuro: archiviali dalla webmail del gestore.".into())
    }
}

/// Sposta e restituisce quanti messaggi sono davvero spariti dall'origine.
async fn sposta<S: ImapStream>(s: &mut Sessione<S>, uids: &[u32], verso: &str) -> Result<usize, String> {
    let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    s.uid_mv(&set, verso).await.map_err(|e| format!("Spostamento non riuscito: {e}"))?;
    let restano = cerca(s, &format!("UID {set}")).await?.into_iter().filter(|u| uids.contains(u)).count();
    if restano >= uids.len() {
        return Err("Il server PEC non ha spostato i messaggi: archiviali dalla webmail del gestore.".into());
    }
    Ok(uids.len() - restano)
}

/// Fin dove la ricezione ha letto la posta in arrivo: (ultimo UID, UIDVALIDITY).
#[derive(Debug, Clone, Copy)]
pub struct Limite {
    pub uid: i64,
    pub uid_validity: i64,
}

/// Sposta un blocco di messaggi di `anno`: prima dalla posta in arrivo e, quando
/// lì non resta nulla, (se richiesto) da quella inviata. `limite` si rilegge a
/// cartella aperta, subito prima di spostare; `None` = nulla da proteggere.
pub async fn archivia_blocco<S: ImapStream>(
    s: &mut Sessione<S>,
    anno: i32,
    anche_inviata: bool,
    limite: impl Fn() -> Result<Option<Limite>, String> + Send,
) -> Result<Blocco, String> {
    richiede_move(s).await?;
    let elenco = cartelle(s).await?;
    let mut origini = vec![(in_arrivo(&elenco)?.nome.clone(), true)];
    if let Some(c) = cartella_inviata(&elenco).filter(|_| anche_inviata) {
        origini.push((c.nome.clone(), false));
    }
    let mut out = Blocco { spostati: 0, finito: true, non_letti_da_ordeva: 0, cartella: String::new() };
    for (origine, arrivo) in origini {
        let casella = s.select(&origine).await.map_err(|e| format!("Apertura della cartella non riuscita: {e}"))?;
        let tutti = cerca(s, &criterio(anno)).await?;
        let letti: Vec<u32> = match if arrivo { limite()? } else { None } {
            None => tutti.clone(),
            // UIDVALIDITY diversa: gli UID salvati non valgono più, meglio non toccare nulla.
            Some(l) if i64::from(casella.uid_validity.unwrap_or(0)) != l.uid_validity => vec![],
            Some(l) => tutti.iter().copied().filter(|&u| i64::from(u) <= l.uid).collect(),
        };
        out.non_letti_da_ordeva += tutti.len() - letti.len();
        if letti.is_empty() {
            continue;
        }
        let verso = prepara_cartella(s, &elenco, anno).await?;
        out.spostati = sposta(s, &letti[..letti.len().min(PER_BLOCCO)], &verso).await?;
        out.cartella = crate::pec_casella::nome_cartella_leggibile(&verso);
        out.finito = false;
        break;
    }
    Ok(out)
}

#[cfg(test)]
#[path = "pec_archivio_tests.rs"]
mod tests;
