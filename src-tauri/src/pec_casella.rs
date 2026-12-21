//! Casella PEC integrata: lettura dei messaggi (piano §2.1).
//!
//! Qui solo l'interpretazione dei messaggi, senza rete: tipo PEC dalle
//! intestazioni, busta "spacchettata" (si mostra `postacert.eml`), HTML
//! ripulito, allegati. La parte IMAP sta in `pec_imap.rs`.
//!
//! La posta è input non fidato: l'HTML passa da `ammonia` (niente script,
//! eventi, form, iframe) e il frontend lo mostra in un iframe in sandbox con
//! una CSP che blocca ogni caricamento esterno.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

use mail_parser::{Message, MessageParser, MessagePart, MimeHeaders};
use serde::Serialize;

/// Che cosa è un messaggio arrivato nella casella PEC.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TipoPec {
    /// Busta di trasporto con il messaggio di qualcuno dentro.
    Messaggio,
    /// Ricevuta di accettazione (o presa in carico) del proprio gestore.
    Accettazione,
    /// Ricevuta di avvenuta consegna.
    Consegna,
    /// Mancata accettazione o consegna, virus, tempo scaduto.
    Errore,
    /// Mail normale arrivata nella casella PEC (busta "anomalia").
    Anomalia,
    /// Nessuna intestazione PEC (es. messaggi in Inviata o Bozze).
    Normale,
}

pub fn tipo_da_intestazioni(trasporto: Option<&str>, ricevuta: Option<&str>) -> TipoPec {
    let norma = |v: Option<&str>| v.map(|s| s.trim().to_ascii_lowercase());
    match (norma(trasporto).as_deref(), norma(ricevuta).as_deref()) {
        (_, Some("accettazione" | "presa-in-carico")) => TipoPec::Accettazione,
        (_, Some("avvenuta-consegna")) => TipoPec::Consegna,
        (_, Some(_)) => TipoPec::Errore,
        (Some("posta-certificata"), None) => TipoPec::Messaggio,
        (Some("errore"), None) => TipoPec::Anomalia,
        _ => TipoPec::Normale,
    }
}

/// "POSTA CERTIFICATA: Fattura 12" → "Fattura 12". Il gestore premette un
/// prefisso tutto maiuscolo; il tipo lo mostra già il badge.
pub fn oggetto_senza_prefisso(oggetto: &str, tipo: TipoPec) -> String {
    if tipo == TipoPec::Normale {
        return oggetto.trim().to_string();
    }
    match oggetto.split_once(": ") {
        Some((pre, resto))
            if !pre.is_empty()
                && pre.len() <= 60
                && pre.chars().all(|c| c.is_uppercase() || c == ' ' || c == '.' || c == '\'') =>
        {
            resto.trim().to_string()
        }
        _ => oggetto.trim().to_string(),
    }
}

fn indirizzo(a: Option<&mail_parser::Address>) -> (String, String) {
    let Some(p) = a.and_then(|a| a.first()) else { return (String::new(), String::new()) };
    let addr = p.address().unwrap_or_default().trim().to_string();
    let nome = p.name().unwrap_or_default().trim().to_string();
    (if nome.is_empty() { addr.clone() } else { nome }, addr)
}

/// Nome tra virgolette se contiene segni come la virgola: queste stringhe
/// tornano indietro come destinatari di "Rispondi a tutti".
fn nome_quotato(n: &str) -> String {
    if n.chars().all(|c| c.is_alphanumeric() || c == ' ') {
        n.to_string()
    } else {
        format!("\"{}\"", n.replace('\\', "\\\\").replace('"', "\\\""))
    }
}

fn elenco(a: Option<&mail_parser::Address>) -> Vec<String> {
    a.map(|a| {
        a.iter()
            .filter_map(|p| {
                let addr = p.address()?.trim();
                Some(match p.name().map(str::trim).filter(|n| !n.is_empty() && *n != addr) {
                    Some(n) => format!("{} <{addr}>", nome_quotato(n)),
                    None => addr.to_string(),
                })
            })
            .collect()
    })
    .unwrap_or_default()
}

/// Mittente da mostrare per una busta PEC: il gestore scrive
/// `"Per conto di: mario@pec.it" <posta-certificata@gestore.it>` e mette il
/// mittente vero in Reply-To.
fn mittente_mostrato(msg: &Message, tipo: TipoPec) -> (String, String) {
    let (nome, addr) = indirizzo(msg.from());
    if tipo != TipoPec::Messaggio && tipo != TipoPec::Anomalia {
        return (nome, addr);
    }
    let (_, rispondi) = indirizzo(msg.reply_to());
    if !rispondi.is_empty() {
        return (rispondi.clone(), rispondi);
    }
    match nome.to_ascii_lowercase().find("per conto di:") {
        Some(i) => {
            let vero = nome[i + "per conto di:".len()..].trim().to_string();
            (vero.clone(), vero)
        }
        None => (nome, addr),
    }
}

fn data_iso(msg: &Message) -> String {
    msg.date().map(|d| d.to_rfc3339()).unwrap_or_default()
}

/// Una riga dell'elenco messaggi.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Intestazione {
    pub uid: u32,
    pub da: String,
    pub da_indirizzo: String,
    pub a: Vec<String>,
    pub oggetto: String,
    pub data: String,
    pub letto: bool,
    pub dimensione: u32,
    pub tipo: TipoPec,
}

pub fn intestazione(uid: u32, header: &[u8], letto: bool, dimensione: u32) -> Intestazione {
    let Some(msg) = MessageParser::default().parse_headers(header) else {
        return Intestazione {
            uid,
            da: String::new(),
            da_indirizzo: String::new(),
            a: vec![],
            oggetto: String::new(),
            data: String::new(),
            letto,
            dimensione,
            tipo: TipoPec::Normale,
        };
    };
    let tipo = tipo_da_intestazioni(msg.header_raw("X-Trasporto"), msg.header_raw("X-Ricevuta"));
    let (da, da_indirizzo) = mittente_mostrato(&msg, tipo);
    Intestazione {
        uid,
        da,
        da_indirizzo,
        a: elenco(msg.to()),
        oggetto: oggetto_senza_prefisso(msg.subject().unwrap_or_default(), tipo),
        data: data_iso(&msg),
        letto,
        dimensione,
        tipo,
    }
}

// ── ricerca ──────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Filtro {
    Tutti,
    /// Messaggi dello SdI (fatture e notifiche).
    Sdi,
    /// Ricevute PEC (accettazione, consegna, errori).
    Ricevute,
    NonLetti,
}

impl Filtro {
    pub fn da_testo(s: &str) -> Option<Self> {
        match s {
            "" | "tutti" => Some(Self::Tutti),
            "sdi" => Some(Self::Sdi),
            "ricevute" => Some(Self::Ricevute),
            "nonLetti" => Some(Self::NonLetti),
            _ => None,
        }
    }
}

pub const MAX_RICERCA: usize = 100;

/// Stringa IMAP tra virgolette: si tolgono i caratteri di controllo e si
/// proteggono `\` e `"`. Il testo arriva dall'utente e finisce in un comando.
fn quotata(s: &str) -> String {
    let pulita: String = s.chars().filter(|c| !c.is_control()).take(MAX_RICERCA).collect();
    format!("\"{}\"", pulita.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Testo da cercare senza lettere accentate: IMAP le vuole in un literal, che
/// molti server gestiscono male. Si usa il pezzo più lungo senza accenti
/// ("società" → "societ"): trova tutto quello che serve, al più qualcosa in più.
fn senza_accenti(cerca: &str) -> &str {
    cerca.split(|c: char| !c.is_ascii()).map(str::trim).max_by_key(|p| p.len()).unwrap_or_default()
}

/// Criterio per `UID SEARCH`: la ricerca la fa il server.
pub fn criterio_ricerca(filtro: Filtro, cerca: &str) -> String {
    let mut parti: Vec<String> = Vec::new();
    match filtro {
        Filtro::Tutti => {}
        Filtro::Sdi => parti.push("FROM \"fatturapa.it\"".into()),
        Filtro::Ricevute => parti.push("HEADER X-Ricevuta \"\"".into()),
        Filtro::NonLetti => parti.push("UNSEEN".into()),
    }
    let cerca = senza_accenti(cerca);
    if !cerca.is_empty() {
        let q = quotata(cerca);
        parti.push(format!("OR OR FROM {q} SUBJECT {q} TO {q}"));
    }
    if parti.is_empty() { "ALL".to_string() } else { parti.join(" ") }
}

// ── nomi delle cartelle ──────────────────────────────────────────────────────

/// Nome IMAP in UTF-7 modificato (RFC 3501 §5.1.3) → testo leggibile.
/// "Posta &AOA- inviata" → "Posta à inviata". Se non è valido resta com'è.
pub fn nome_cartella_leggibile(nome: &str) -> String {
    use base64::Engine;
    let mut out = String::new();
    let mut resto = nome;
    while let Some(i) = resto.find('&') {
        out.push_str(&resto[..i]);
        let dopo = &resto[i + 1..];
        let Some(fine) = dopo.find('-') else { return nome.to_string() };
        let codice = &dopo[..fine];
        if codice.is_empty() {
            out.push('&');
        } else {
            let b64 = codice.replace(',', "/");
            let Ok(byte) = base64::engine::general_purpose::STANDARD_NO_PAD.decode(b64.trim_end_matches('=')) else {
                return nome.to_string();
            };
            let unita: Vec<u16> = byte.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
            match String::from_utf16(&unita) {
                Ok(t) => out.push_str(&t),
                Err(_) => return nome.to_string(),
            }
        }
        resto = &dopo[fine + 1..];
    }
    out.push_str(resto);
    out
}

// ── messaggio aperto ─────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Allegato {
    pub indice: usize,
    pub nome: String,
    pub tipo: String,
    pub dimensione: usize,
    /// Sembra una fattura elettronica: si può importare come acquisto.
    pub fattura: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dettaglio {
    pub tipo: TipoPec,
    /// Mittente scritto dal gestore nei dati di certificazione (solo PEC vere).
    pub mittente_certificato: Option<String>,
    pub da: String,
    pub da_indirizzo: String,
    pub a: Vec<String>,
    pub cc: Vec<String>,
    pub oggetto: String,
    pub data: String,
    pub message_id: String,
    /// HTML già ripulito, da mostrare in sandbox.
    pub html: Option<String>,
    pub testo: Option<String>,
    pub immagini_esterne: bool,
    pub allegati: Vec<Allegato>,
}

/// Il messaggio "vero": per una busta PEC è `postacert.eml`. Alcuni gestori lo
/// allegano come application/octet-stream: allora lo si interpreta qui.
fn messaggio_interno<'a>(msg: &'a Message<'a>, tipo: TipoPec) -> Option<Message<'a>> {
    if tipo != TipoPec::Messaggio && tipo != TipoPec::Anomalia {
        return None;
    }
    msg.attachments().find_map(|p| {
        let nome = p.attachment_name().unwrap_or_default().trim().to_ascii_lowercase();
        match p.message() {
            Some(m) if nome.is_empty() || nome == "postacert.eml" => Some(m.clone()),
            None if nome == "postacert.eml" => MessageParser::default().parse(p.contents()),
            _ => None,
        }
    })
}

/// Allegati tecnici della busta, che non interessano a chi legge.
/// `postacert.eml` no: se si vede è perché non si è riusciti ad aprirlo, o
/// perché è l'originale allegato a una ricevuta di consegna.
fn tecnico(nome: &str) -> bool {
    matches!(nome.trim().to_ascii_lowercase().as_str(), "daticert.xml" | "smime.p7s")
}

/// Caratteri invisibili o che invertono il verso del testo: "Fattura<U+202E>fdp.exe"
/// si leggerebbe "Fatturaexe.pdf".
fn ingannevole(c: char) -> bool {
    c.is_control() || matches!(c, '\u{061C}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}')
}

fn nome_allegato(p: &MessagePart, n: usize) -> String {
    match p.attachment_name().map(str::trim).filter(|s| !s.is_empty()) {
        Some(nome) => nome.chars().filter(|&c| !ingannevole(c)).collect(),
        None if p.message().is_some() => format!("messaggio-{}.eml", n + 1),
        None => format!("allegato-{}", n + 1),
    }
}

fn mime(p: &MessagePart) -> String {
    p.content_type()
        .map(|ct| match ct.subtype() {
            Some(s) => format!("{}/{}", ct.ctype(), s),
            None => ct.ctype().to_string(),
        })
        .unwrap_or_else(|| "application/octet-stream".into())
        .to_ascii_lowercase()
}

fn contenuto<'a>(p: &'a MessagePart<'a>) -> &'a [u8] {
    match p.message() {
        Some(m) => m.raw_message(),
        None => p.contents(),
    }
}

/// Allegati da mostrare, nell'ordine (l'indice è la posizione qui): lo stesso
/// elenco serve per mostrarli e per scaricarli.
fn allegati_visibili<'a>(msg: &'a Message<'a>, busta: bool) -> Vec<&'a MessagePart<'a>> {
    msg.attachments()
        .filter(|p| !(busta && p.attachment_name().is_some_and(tecnico)))
        // Le immagini inline citate dall'HTML (cid:) non sono allegati per chi legge.
        .filter(|p| !(p.attachment_name().is_none() && incorporabile(p)))
        .collect()
}

fn sembra_fattura(nome: &str) -> bool {
    let n = nome.trim().to_ascii_lowercase();
    (n.ends_with(".xml") || n.ends_with(".xml.p7m") || n.ends_with(".p7m"))
        && !tecnico(&n)
        && !crate::sdi_pec::e_nome_notifica(nome)
        && !crate::sdi_pec::e_nome_metadati(nome)
}

const MAX_IMMAGINE_INLINE: usize = 2 * 1024 * 1024;
/// Tetto alle immagini scritte nell'HTML, contando ogni ripetizione: la stessa
/// immagine citata migliaia di volte esaurirebbe la memoria. Più di quanto stia
/// in un messaggio PEC, quindi non tocca la posta vera.
const MAX_IMMAGINI_HTML: usize = 45 * 1024 * 1024;
/// Il tipo finisce nell'URL `data:` e lo sceglie chi scrive: solo questi.
const TIPI_IMMAGINE: [&str; 6] = ["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp"];

/// Immagine che finisce dentro l'HTML; le altre (SVG, troppo grandi) restano
/// tra gli allegati, altrimenti sparirebbero del tutto.
fn incorporabile(p: &MessagePart) -> bool {
    let tipo = mime(p);
    p.content_id().is_some() && TIPI_IMMAGINE.contains(&tipo.as_str()) && p.contents().len() <= MAX_IMMAGINE_INLINE
}

/// Ripulisce l'HTML della mail. Si tengono stili e tabelle (le mail ne vivono),
/// si tolgono script, eventi, form, iframe, object. Le immagini `cid:` diventano
/// `data:` dai pezzi del messaggio; quelle esterne restano, ma la CSP del
/// frontend le blocca sempre.
pub fn html_sicuro(html: &str, inline: HashMap<String, String>) -> (String, bool) {
    let scritti = AtomicUsize::new(0);
    let out = ammonia::Builder::default()
        .add_tags(["style", "font", "center"])
        .rm_clean_content_tags(["style"])
        .add_generic_attributes([
            "style", "align", "valign", "bgcolor", "width", "height", "border", "cellpadding", "cellspacing", "color", "face", "size",
        ])
        .add_url_schemes(["cid"])
        .link_rel(Some("noopener noreferrer"))
        // Dentro il filtro, non con un replace sul risultato: così il valore
        // resta un attributo e viene sempre protetto dal serializzatore.
        .attribute_filter(move |_, attributo, valore| {
            let Some(cid) = valore.strip_prefix("cid:").filter(|_| attributo == "src") else {
                return Some(valore.into());
            };
            let dati = inline.get(cid)?;
            let prima = scritti.fetch_add(dati.len(), Ordering::Relaxed);
            (prima + dati.len() <= MAX_IMMAGINI_HTML).then(|| dati.clone().into())
        })
        .clean(html)
        .to_string();
    let esterne = out.contains("src=\"http://") || out.contains("src=\"https://") || out.contains("url(http");
    (out, esterne)
}

fn immagini_inline(msg: &Message) -> HashMap<String, String> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD;
    msg.attachments()
        .filter_map(|p| {
            let cid = p.content_id()?.trim().trim_start_matches('<').trim_end_matches('>').to_string();
            let tipo = mime(p);
            let dati = p.contents();
            (incorporabile(p) && !cid.is_empty()).then(|| (cid, format!("data:{tipo};base64,{}", b64.encode(dati))))
        })
        .collect()
}

fn corpo(msg: &Message) -> (Option<String>, Option<String>, bool) {
    let html = msg
        .html_bodies()
        .find(|p| mime(p) == "text/html")
        .and_then(|p| p.text_contents().map(str::to_string));
    let testo = msg
        .text_bodies()
        .find(|p| mime(p) == "text/plain" || p.content_type().is_none())
        .and_then(|p| p.text_contents().map(str::to_string));
    match html {
        Some(h) => {
            let (pulito, esterne) = html_sicuro(&h, immagini_inline(msg));
            (Some(pulito), testo, esterne)
        }
        None => (None, testo, false),
    }
}

pub fn apri(raw: &[u8]) -> Option<Dettaglio> {
    let busta = MessageParser::default().parse(raw)?;
    let tipo = tipo_da_intestazioni(busta.header_raw("X-Trasporto"), busta.header_raw("X-Ricevuta"));
    let certificato = crate::sdi_pec::mittente_certificato(&busta);
    let interno = messaggio_interno(&busta, tipo);
    let (mostrato, e_busta) = match &interno {
        Some(m) => (m, false),
        None => (&busta, tipo != TipoPec::Normale),
    };
    let (da, da_indirizzo) = match &interno {
        Some(m) => indirizzo(m.from()),
        None => mittente_mostrato(&busta, tipo),
    };
    let oggetto = match &interno {
        Some(m) => m.subject().unwrap_or_default().trim().to_string(),
        None => oggetto_senza_prefisso(busta.subject().unwrap_or_default(), tipo),
    };
    let (html, testo, immagini_esterne) = corpo(mostrato);
    let allegati = allegati_visibili(mostrato, e_busta)
        .into_iter()
        .enumerate()
        .map(|(i, p)| {
            let nome = nome_allegato(p, i);
            Allegato { indice: i, fattura: sembra_fattura(&nome), tipo: mime(p), dimensione: contenuto(p).len(), nome }
        })
        .collect();
    Some(Dettaglio {
        tipo,
        mittente_certificato: certificato,
        da,
        da_indirizzo,
        a: elenco(mostrato.to()),
        cc: elenco(mostrato.cc()),
        oggetto,
        data: if mostrato.date().is_some() { data_iso(mostrato) } else { data_iso(&busta) },
        message_id: mostrato.message_id().unwrap_or_default().to_string(),
        html,
        testo,
        immagini_esterne,
        allegati,
    })
}

/// Allegato `indice` come lo mostra `apri`: (nome, tipo MIME, contenuto).
pub fn allegato(raw: &[u8], indice: usize) -> Option<(String, String, Vec<u8>)> {
    let busta = MessageParser::default().parse(raw)?;
    let tipo = tipo_da_intestazioni(busta.header_raw("X-Trasporto"), busta.header_raw("X-Ricevuta"));
    let interno = messaggio_interno(&busta, tipo);
    let (mostrato, e_busta) = match &interno {
        Some(m) => (m, false),
        None => (&busta, tipo != TipoPec::Normale),
    };
    let p = *allegati_visibili(mostrato, e_busta).get(indice)?;
    Some((nome_allegato(p, indice), mime(p), contenuto(p).to_vec()))
}

#[cfg(test)]
#[path = "pec_casella_tests.rs"]
pub(crate) mod tests;
