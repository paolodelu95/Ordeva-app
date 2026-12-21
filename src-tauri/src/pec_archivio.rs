//! Archivio per anno della casella PEC (piano §2.6): sposta sul server i
//! messaggi di un anno passato nella cartella `Archivio/<anno>`.
//!
//! È l'unica funzione che sposta posta, quindi va con i piedi di piombo:
//! - solo anni conclusi e solo su conferma dell'utente;
//! - della posta in arrivo si spostano solo messaggi che la ricezione fatture
//!   ha già letto (`limite_uid`): gli altri finirebbero fuori dal suo raggio;
//! - `UID MOVE` se il server lo ha, altrimenti copia + cancellazione dei soli
//!   messaggi copiati (`UID EXPUNGE`). Se manca anche quello non si fa nulla: un
//!   `EXPUNGE` semplice cancellerebbe anche messaggi segnati da altri programmi.
//!
//! Si procede a blocchi, uno per richiesta: l'utente vede l'avanzamento e, se
//! cade la rete, si riprende da dove si era rimasti.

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
    /// Ancora da spostare: se > 0 va richiesto un altro blocco.
    pub rimasti: usize,
    /// Lasciati in arrivo perché la ricezione fatture non li ha ancora letti.
    pub non_letti_da_ordeva: usize,
    pub cartella: String,
}

/// Criterio per i messaggi arrivati in un anno (data di arrivo sul server).
fn criterio(anno: i32) -> String {
    format!("SINCE 1-Jan-{anno} BEFORE 1-Jan-{}", anno + 1)
}

async fn cerca<S: ImapStream>(s: &mut Sessione<S>, criterio: &str) -> Result<Vec<u32>, String> {
    let mut uids: Vec<u32> =
        s.uid_search(criterio).await.map_err(|e| format!("Ricerca non riuscita: {e}"))?.into_iter().collect();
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
    s.create(&destinazione).await.map_err(|e| format!("Il server non permette di creare la cartella «{destinazione}»: {e}"))?;
    // Senza iscrizione alcuni programmi di posta non la mostrano.
    let _ = s.subscribe(&destinazione).await;
    Ok(destinazione)
}

enum Metodo {
    Move,
    CopiaECancella,
}

async fn metodo<S: ImapStream>(s: &mut Sessione<S>) -> Result<Metodo, String> {
    let c = s.capabilities().await.map_err(|e| format!("Il server PEC non risponde: {e}"))?;
    if c.has_str("MOVE") {
        Ok(Metodo::Move)
    } else if c.has_str("UIDPLUS") {
        Ok(Metodo::CopiaECancella)
    } else {
        Err("Il server di questa casella non permette di spostare i messaggi in modo sicuro: archiviali dalla webmail del gestore.".into())
    }
}

async fn sposta<S: ImapStream>(s: &mut Sessione<S>, come: &Metodo, uids: &[u32], verso: &str) -> Result<(), String> {
    let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let ko = |e: async_imap::error::Error| format!("Spostamento non riuscito: {e}");
    match come {
        Metodo::Move => s.uid_mv(&set, verso).await.map_err(ko),
        Metodo::CopiaECancella => {
            // Si cancella solo dopo che il server ha confermato la copia.
            s.uid_copy(&set, verso).await.map_err(ko)?;
            {
                let stream = s.uid_store(&set, "+FLAGS.SILENT (\\Deleted)").await.map_err(ko)?;
                futures_util::pin_mut!(stream);
                while let Some(r) = stream.next().await {
                    r.map_err(ko)?;
                }
            }
            let stream = s.uid_expunge(&set).await.map_err(ko)?;
            futures_util::pin_mut!(stream);
            while let Some(r) = stream.next().await {
                r.map_err(ko)?;
            }
            Ok(())
        }
    }
}

/// Fin dove la ricezione ha letto la posta in arrivo: (ultimo UID, UIDVALIDITY).
#[derive(Debug, Clone, Copy)]
pub struct Limite {
    pub uid: i64,
    pub uid_validity: i64,
}

/// Sposta un blocco di messaggi di `anno`: prima la posta in arrivo, poi (se
/// richiesto) quella inviata. `limite`: `None` = la ricezione non è attiva.
pub async fn archivia_blocco<S: ImapStream>(
    s: &mut Sessione<S>,
    anno: i32,
    anche_inviata: bool,
    limite: Option<Limite>,
) -> Result<Blocco, String> {
    let come = metodo(s).await?;
    let elenco = cartelle(s).await?;
    let mut origini = vec![(in_arrivo(&elenco)?.nome.clone(), limite)];
    if let Some(c) = cartella_inviata(&elenco).filter(|_| anche_inviata) {
        origini.push((c.nome.clone(), None));
    }
    let mut out = Blocco { spostati: 0, rimasti: 0, non_letti_da_ordeva: 0, cartella: String::new() };
    let mut destinazione: Option<String> = None;
    for (origine, limite) in origini {
        let casella = s.select(&origine).await.map_err(|e| format!("Apertura della cartella non riuscita: {e}"))?;
        let tutti = cerca(s, &criterio(anno)).await?;
        let letti: Vec<u32> = match limite {
            None => tutti.clone(),
            // UIDVALIDITY diversa: gli UID salvati non valgono più, meglio non toccare nulla.
            Some(l) if i64::from(casella.uid_validity.unwrap_or(0)) != l.uid_validity => vec![],
            Some(l) => tutti.iter().copied().filter(|&u| i64::from(u) <= l.uid).collect(),
        };
        out.non_letti_da_ordeva += tutti.len() - letti.len();
        let blocco = &letti[..letti.len().min(PER_BLOCCO - out.spostati)];
        if !blocco.is_empty() {
            let verso = match &destinazione {
                Some(d) => d.clone(),
                None => prepara_cartella(s, &elenco, anno).await?,
            };
            sposta(s, &come, blocco, &verso).await?;
            destinazione = Some(verso);
            out.spostati += blocco.len();
        }
        out.rimasti += letti.len() - blocco.len();
    }
    out.cartella = destinazione.map(|d| crate::pec_casella::nome_cartella_leggibile(&d)).unwrap_or_default();
    Ok(out)
}

#[cfg(test)]
#[path = "pec_archivio_tests.rs"]
mod tests;
