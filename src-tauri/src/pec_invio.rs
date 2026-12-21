//! Casella PEC integrata: scrittura (piano §2.2). Qui la costruzione del
//! messaggio e i controlli, senza rete; l'invio e la copia in Inviata li fa la
//! route (`routes/pec_casella.rs`).

use lettre::message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart};

/// Limite dei gestori PEC per messaggio, allegati e codifica compresi.
pub const MAX_MESSAGGIO: usize = 30 * 1024 * 1024;
pub const MAX_DESTINATARI: usize = 50;
const MAX_OGGETTO: usize = 500;
const MAX_TESTO: usize = 1024 * 1024;
const MAX_NOME_ALLEGATO: usize = 200;

pub struct Bozza {
    pub a: Vec<String>,
    pub cc: Vec<String>,
    pub oggetto: String,
    pub testo: String,
    /// Message-ID (senza `<>`) del messaggio a cui si risponde.
    pub in_risposta_a: Option<String>,
    /// (nome, contenuto)
    pub allegati: Vec<(String, Vec<u8>)>,
}

fn indirizzo_valido(s: &str) -> Result<Mailbox, String> {
    let s = s.trim();
    if s.is_empty() || s.chars().any(char::is_control) || !s.contains('@') {
        return Err(format!("Indirizzo non valido: {s}"));
    }
    s.parse::<Mailbox>().map_err(|_| format!("Indirizzo non valido: {s}"))
}

/// Nome file sicuro per l'intestazione dell'allegato: niente percorsi né a capo.
pub fn nome_allegato(nome: &str) -> String {
    let base = nome.rsplit(['/', '\\']).next().unwrap_or_default();
    let pulito: String = base.chars().filter(|c| !c.is_control() && *c != '"').take(MAX_NOME_ALLEGATO).collect();
    let pulito = pulito.trim().trim_start_matches('.').to_string();
    if pulito.is_empty() { "allegato".into() } else { pulito }
}

fn tipo_mime(nome: &str) -> ContentType {
    let est = nome.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    let t = match est.as_str() {
        "pdf" => "application/pdf",
        "xml" => "application/xml",
        "p7m" => "application/pkcs7-mime",
        "zip" => "application/zip",
        "txt" | "csv" => "text/plain",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        _ => "application/octet-stream",
    };
    ContentType::parse(t).unwrap_or(ContentType::TEXT_PLAIN)
}

/// Il Message-ID lo ha scelto chi ha scritto l'originale: se è malformato si
/// lascia fuori (la risposta parte senza riferimento) e non entra nelle intestazioni.
fn riferimento_valido(id: &str) -> bool {
    !id.is_empty() && id.len() <= 500 && id.chars().all(|c| c.is_ascii_graphic() && c != '<' && c != '>')
}

/// Costruisce il messaggio: (messaggio, byte RFC 822 per la copia in Inviata).
/// Il mittente è sempre la casella PEC configurata, mai un valore dal client.
pub fn costruisci(mittente: &str, b: &Bozza) -> Result<(lettre::Message, Vec<u8>), String> {
    if b.a.is_empty() {
        return Err("Indica almeno un destinatario".into());
    }
    if b.a.len() + b.cc.len() > MAX_DESTINATARI {
        return Err(format!("Troppi destinatari (massimo {MAX_DESTINATARI})"));
    }
    let oggetto = b.oggetto.trim();
    if oggetto.is_empty() {
        return Err("Scrivi l'oggetto del messaggio".into());
    }
    if oggetto.chars().count() > MAX_OGGETTO || oggetto.chars().any(char::is_control) {
        return Err("Oggetto non valido".into());
    }
    if b.testo.len() > MAX_TESTO {
        return Err("Testo troppo lungo".into());
    }
    let da = mittente.parse::<Mailbox>().map_err(|_| format!("Indirizzo PEC mittente non valido: {mittente}"))?;
    let mut m = lettre::Message::builder().from(da).subject(oggetto);
    for a in &b.a {
        m = m.to(indirizzo_valido(a)?);
    }
    for c in &b.cc {
        m = m.cc(indirizzo_valido(c)?);
    }
    if let Some(id) = b.in_risposta_a.as_deref().map(str::trim).filter(|id| riferimento_valido(id)) {
        m = m.in_reply_to(format!("<{id}>")).references(format!("<{id}>"));
    }
    let corpo = SinglePart::plain(b.testo.replace("\r\n", "\n"));
    let email = if b.allegati.is_empty() {
        m.singlepart(corpo)
    } else {
        let mut parti = MultiPart::mixed().singlepart(corpo);
        for (nome, dati) in &b.allegati {
            let nome = nome_allegato(nome);
            let tipo = tipo_mime(&nome);
            parti = parti.singlepart(Attachment::new(nome).body(dati.clone(), tipo));
        }
        m.multipart(parti)
    }
    .map_err(|e| format!("Messaggio non valido: {e}"))?;
    let grezzo = email.formatted();
    if grezzo.len() > MAX_MESSAGGIO {
        return Err(format!(
            "Messaggio troppo grande per la PEC: {} MB, il massimo è 30 MB (allegati compresi)",
            grezzo.len().div_ceil(1024 * 1024)
        ));
    }
    Ok((email, grezzo))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bozza() -> Bozza {
        Bozza {
            a: vec!["Cliente <cliente@pec.it>".into()],
            cc: vec!["ufficio@pec.it".into()],
            oggetto: "Ordine n. 5 – conferma".into(),
            testo: "Buongiorno,\nconfermiamo l'ordine.".into(),
            in_risposta_a: Some("orig-1@pec.it".into()),
            allegati: vec![("../../Ordine 5.pdf".into(), b"%PDF-1.4 prova".to_vec())],
        }
    }

    #[test]
    fn messaggio_con_risposta_e_allegato() {
        let (_m, raw) = costruisci("azienda@pec.it", &bozza()).unwrap();
        let d = crate::pec_casella::apri(&raw).unwrap();
        assert_eq!(d.da_indirizzo, "azienda@pec.it");
        assert_eq!(d.a, vec!["Cliente <cliente@pec.it>".to_string()]);
        assert_eq!(d.cc, vec!["ufficio@pec.it".to_string()]);
        assert_eq!(d.oggetto, "Ordine n. 5 – conferma");
        assert!(d.testo.unwrap().contains("confermiamo l'ordine."));
        assert_eq!(d.allegati.len(), 1);
        assert_eq!(d.allegati[0].nome, "Ordine 5.pdf", "niente percorso nel nome");
        assert_eq!(d.allegati[0].tipo, "application/pdf");
        let testo = String::from_utf8_lossy(&raw);
        assert!(testo.contains("In-Reply-To: <orig-1@pec.it>") && testo.contains("References: <orig-1@pec.it>"), "{testo}");
    }

    #[test]
    fn controlli_prima_di_spedire() {
        let con = |f: &dyn Fn(&mut Bozza)| {
            let mut b = bozza();
            f(&mut b);
            costruisci("azienda@pec.it", &b).err().unwrap_or_default()
        };
        assert!(con(&|b| b.a.clear()).contains("destinatario"));
        assert!(con(&|b| b.a = vec!["a@b.it\r\nBcc: spia@x.it".into()]).contains("non valido"));
        assert!(con(&|b| b.cc = vec!["senza-chiocciola".into()]).contains("non valido"));
        assert!(con(&|b| b.oggetto = "  ".into()).contains("oggetto"));
        assert!(con(&|b| b.oggetto = "ciao\r\nBcc: spia@x.it".into()).contains("Oggetto non valido"));
        assert!(con(&|b| b.a = (0..51).map(|i| format!("u{i}@pec.it")).collect()).contains("Troppi"));
        assert!(con(&|b| b.allegati = vec![("grande.bin".into(), vec![0u8; 23 * 1024 * 1024])]).contains("30 MB"));
        assert_eq!(con(&|_| {}), "", "la bozza di prova è valida");
        assert!(costruisci("non-un-indirizzo", &bozza()).is_err());
    }

    #[test]
    fn un_riferimento_malformato_si_omette_senza_bloccare_la_risposta() {
        for id in ["x>\r\nBcc: spia@x.it", "con spazio@pec.it", ""] {
            let (_m, raw) = costruisci("azienda@pec.it", &Bozza { in_risposta_a: Some(id.into()), ..bozza() }).unwrap();
            let testo = String::from_utf8_lossy(&raw).to_string();
            assert!(!testo.contains("In-Reply-To") && !testo.contains("spia@x.it"), "{testo}");
        }
    }

    #[test]
    fn si_risponde_a_tutti_con_i_nomi_mostrati_dalla_casella() {
        let raw = "From: \"Rossi, Mario\" <m@pec.it>\r\nTo: \"Societ\u{e0} S.r.l. (sede)\" <s@pec.it>, \"Rossi, Mario\" <m@pec.it>\r\nSubject: x\r\n\r\nciao\r\n";
        let d = crate::pec_casella::apri(raw.as_bytes()).unwrap();
        assert_eq!(d.a.len(), 2);
        let (_m, raw) = costruisci("azienda@pec.it", &Bozza { a: d.a.clone(), ..bozza() }).unwrap();
        assert_eq!(crate::pec_casella::apri(&raw).unwrap().a, d.a);
    }

    #[test]
    fn nomi_degli_allegati() {
        assert_eq!(nome_allegato("C:\\Users\\x\\fattura.pdf"), "fattura.pdf");
        assert_eq!(nome_allegato("..\\..\\.bashrc"), "bashrc");
        assert_eq!(nome_allegato("a\"b\r\n.pdf"), "ab.pdf");
        assert_eq!(nome_allegato("/"), "allegato");
    }
}
