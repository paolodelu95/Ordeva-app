use super::*;

/// Messaggio "vero" di un fornitore: HTML con script, evento, form, immagine
/// inline (cid) ed esterna, più una fattura XML allegata.
pub(crate) fn interno_html() -> String {
    "From: Fornitore Srl <fornitore@pec.it>\r\n\
To: azienda@pec.it\r\n\
Cc: Ufficio <ufficio@pec.it>\r\n\
Subject: Fattura 12/2026\r\n\
Date: Mon, 14 Dec 2026 10:00:00 +0100\r\n\
Message-ID: <orig-1@pec.it>\r\n\
MIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"MIX\"\r\n\
\r\n\
--MIX\r\n\
Content-Type: multipart/related; boundary=\"REL\"\r\n\
\r\n\
--REL\r\n\
Content-Type: text/html; charset=utf-8\r\n\
\r\n\
<html><head><script>alert(1)</script><style>p{color:red}</style></head>\
<body><p onclick=\"rubaTutto()\" style=\"font-weight:bold\">Buongiorno, in allegato la fattura.</p>\
<img src=\"cid:logo@pec\"><img src=\"https://traccia.example/pixel.gif\">\
<form action=\"https://phish.example\"><input name=\"pw\"></form>\
<a href=\"javascript:alert(2)\">clic</a><iframe src=\"https://x.example\"></iframe></body></html>\r\n\
--REL\r\n\
Content-Type: image/png\r\n\
Content-ID: <logo@pec>\r\n\
Content-Transfer-Encoding: base64\r\n\
\r\n\
iVBORw0KGgo=\r\n\
--REL--\r\n\
--MIX\r\n\
Content-Type: application/xml; name=\"IT01234567890_00001.xml\"\r\n\
Content-Disposition: attachment; filename=\"IT01234567890_00001.xml\"\r\n\
\r\n\
<FatturaElettronica/>\r\n\
--MIX--\r\n"
        .to_string()
}

pub(crate) fn busta_pec(interno: &str) -> Vec<u8> {
    format!(
        "From: \"Per conto di: fornitore@pec.it\" <posta-certificata@pec.gestore.it>\r\n\
Reply-To: fornitore@pec.it\r\n\
To: azienda@pec.it\r\n\
Subject: POSTA CERTIFICATA: Fattura 12/2026\r\n\
Date: Mon, 14 Dec 2026 10:00:05 +0100\r\n\
X-Trasporto: posta-certificata\r\n\
MIME-Version: 1.0\r\n\
Content-Type: multipart/signed; protocol=\"application/pkcs7-signature\"; boundary=\"SIG\"\r\n\
\r\n\
--SIG\r\n\
Content-Type: multipart/mixed; boundary=\"BUSTA\"\r\n\
\r\n\
--BUSTA\r\n\
Content-Type: text/plain; charset=utf-8\r\n\
\r\n\
Messaggio di posta certificata\r\n\
--BUSTA\r\n\
Content-Type: application/xml; name=\"daticert.xml\"\r\n\
Content-Disposition: attachment; filename=\"daticert.xml\"\r\n\
\r\n\
<postacert tipo=\"posta-certificata\" errore=\"nessuno\"><intestazione><mittente>fornitore@pec.it</mittente></intestazione></postacert>\r\n\
--BUSTA\r\n\
Content-Type: message/rfc822; name=\"postacert.eml\"\r\n\
Content-Disposition: attachment; filename=\"postacert.eml\"\r\n\
\r\n\
{interno}\r\n\
--BUSTA--\r\n\
--SIG\r\n\
Content-Type: application/pkcs7-signature; name=\"smime.p7s\"\r\n\
Content-Disposition: attachment; filename=\"smime.p7s\"\r\n\
Content-Transfer-Encoding: base64\r\n\
\r\n\
AAAA\r\n\
--SIG--\r\n"
    )
    .into_bytes()
}

pub(crate) fn ricevuta_consegna() -> Vec<u8> {
    b"From: posta-certificata@pec.gestore.it\r\n\
To: azienda@pec.it\r\n\
Subject: CONSEGNA: Ordine 5\r\n\
Date: Tue, 15 Dec 2026 09:00:00 +0100\r\n\
X-Ricevuta: avvenuta-consegna\r\n\
Content-Type: text/plain; charset=utf-8\r\n\
\r\n\
Il messaggio \"Ordine 5\" e' stato consegnato.\r\n"
        .to_vec()
}

pub(crate) fn mail_normale() -> Vec<u8> {
    b"From: Mario Rossi <mario@example.it>\r\n\
To: azienda@pec.it\r\n\
Subject: Ciao: domanda\r\n\
Date: Wed, 16 Dec 2026 08:00:00 +0100\r\n\
Content-Type: text/plain; charset=utf-8\r\n\
\r\n\
Testo semplice.\r\n"
        .to_vec()
}

#[test]
fn tipo_dalle_intestazioni_pec() {
    assert_eq!(tipo_da_intestazioni(Some("posta-certificata"), None), TipoPec::Messaggio);
    assert_eq!(tipo_da_intestazioni(Some(" Errore "), None), TipoPec::Anomalia);
    assert_eq!(tipo_da_intestazioni(None, Some("accettazione")), TipoPec::Accettazione);
    assert_eq!(tipo_da_intestazioni(None, Some("presa-in-carico")), TipoPec::Accettazione);
    assert_eq!(tipo_da_intestazioni(None, Some("avvenuta-consegna")), TipoPec::Consegna);
    assert_eq!(tipo_da_intestazioni(None, Some("errore-consegna")), TipoPec::Errore);
    assert_eq!(tipo_da_intestazioni(None, None), TipoPec::Normale);
}

#[test]
fn prefisso_del_gestore_tolto_solo_dalle_pec() {
    assert_eq!(oggetto_senza_prefisso("POSTA CERTIFICATA: Fattura 12", TipoPec::Messaggio), "Fattura 12");
    assert_eq!(oggetto_senza_prefisso("AVVISO DI MANCATA CONSEGNA: Ordine", TipoPec::Errore), "Ordine");
    // Un oggetto normale con i due punti non si tocca.
    assert_eq!(oggetto_senza_prefisso("Ciao: domanda", TipoPec::Normale), "Ciao: domanda");
    assert_eq!(oggetto_senza_prefisso("Re: fattura", TipoPec::Messaggio), "Re: fattura");
}

#[test]
fn elenco_mostra_il_mittente_vero_della_busta() {
    let raw = busta_pec(&interno_html());
    let fine = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
    let i = intestazione(7, &raw[..fine], false, raw.len() as u32);
    assert_eq!((i.da.as_str(), i.da_indirizzo.as_str()), ("fornitore@pec.it", "fornitore@pec.it"));
    assert_eq!(i.oggetto, "Fattura 12/2026");
    assert_eq!(i.tipo, TipoPec::Messaggio);
    assert!(i.data.starts_with("2026-12-14"), "{}", i.data);
}

#[test]
fn la_busta_pec_si_apre_sul_messaggio_originale_e_l_html_e_ripulito() {
    let d = apri(&busta_pec(&interno_html())).expect("messaggio leggibile");
    assert_eq!(d.tipo, TipoPec::Messaggio);
    assert_eq!(d.mittente_certificato.as_deref(), Some("fornitore@pec.it"));
    assert_eq!((d.da.as_str(), d.da_indirizzo.as_str()), ("Fornitore Srl", "fornitore@pec.it"));
    assert_eq!(d.oggetto, "Fattura 12/2026");
    assert_eq!(d.cc, vec!["Ufficio <ufficio@pec.it>".to_string()]);
    assert_eq!(d.message_id, "orig-1@pec.it");

    let html = d.html.expect("html");
    for vietato in ["<script", "alert(1)", "onclick", "rubaTutto", "<form", "<input", "javascript:", "<iframe"] {
        assert!(!html.contains(vietato), "{vietato} rimasto in: {html}");
    }
    assert!(html.contains("Buongiorno, in allegato la fattura."));
    assert!(html.contains("font-weight:bold"), "gli stili restano: {html}");
    assert!(html.contains("src=\"data:image/png;base64,iVBORw0KGgo=\""), "cid → data: {html}");
    assert!(d.immagini_esterne, "c'è un'immagine esterna da bloccare");

    // Della busta non si vedono daticert.xml, smime.p7s, postacert.eml; l'immagine inline non è un allegato.
    let nomi: Vec<_> = d.allegati.iter().map(|a| (a.nome.as_str(), a.fattura)).collect();
    assert_eq!(nomi, vec![("IT01234567890_00001.xml", true)]);
    let (nome, _tipo, dati) = allegato(&busta_pec(&interno_html()), 0).unwrap();
    assert_eq!((nome.as_str(), dati.as_slice()), ("IT01234567890_00001.xml", b"<FatturaElettronica/>".as_slice()));
    assert!(allegato(&busta_pec(&interno_html()), 1).is_none());
}

#[test]
fn ricevuta_e_mail_normale() {
    let r = apri(&ricevuta_consegna()).unwrap();
    assert_eq!((r.tipo, r.oggetto.as_str()), (TipoPec::Consegna, "Ordine 5"));
    assert!(r.html.is_none() && r.testo.unwrap().contains("consegnato"));
    assert!(r.mittente_certificato.is_none());

    let n = apri(&mail_normale()).unwrap();
    assert_eq!((n.tipo, n.oggetto.as_str(), n.da.as_str()), (TipoPec::Normale, "Ciao: domanda", "Mario Rossi"));
    assert!(n.allegati.is_empty());
}

#[test]
fn una_busta_finta_non_ha_mittente_certificato() {
    // X-Trasporto scritto da chiunque, ma senza daticert: il badge c'è, la certificazione no.
    let finta = String::from_utf8(mail_normale()).unwrap().replacen("Subject:", "X-Trasporto: posta-certificata\r\nSubject:", 1);
    let d = apri(finta.as_bytes()).unwrap();
    assert!(d.mittente_certificato.is_none());
}

#[test]
fn criterio_di_ricerca_imap() {
    assert_eq!(criterio_ricerca(Filtro::Tutti, "  "), "ALL");
    assert_eq!(criterio_ricerca(Filtro::NonLetti, ""), "UNSEEN");
    assert_eq!(criterio_ricerca(Filtro::Sdi, "rossi"), "FROM \"fatturapa.it\" OR OR FROM \"rossi\" SUBJECT \"rossi\" TO \"rossi\"");
    // Virgolette, barre e a capo non escono dalla stringa.
    assert_eq!(
        criterio_ricerca(Filtro::Tutti, "a\"b\\c\r\nUID 1:*"),
        "OR OR FROM \"a\\\"b\\\\cUID 1:*\" SUBJECT \"a\\\"b\\\\cUID 1:*\" TO \"a\\\"b\\\\cUID 1:*\""
    );
    assert_eq!(criterio_ricerca(Filtro::Tutti, "società"), "OR OR FROM \"societ\" SUBJECT \"societ\" TO \"societ\"");
    assert_eq!(Filtro::da_testo("x"), None);
}

#[test]
fn nomi_cartella_in_utf7() {
    assert_eq!(nome_cartella_leggibile("INBOX"), "INBOX");
    assert_eq!(nome_cartella_leggibile("Posta &AOA- inviata"), "Posta à inviata");
    assert_eq!(nome_cartella_leggibile("A &- B"), "A & B");
    assert_eq!(nome_cartella_leggibile("rotto &AOA"), "rotto &AOA");
}

#[test]
fn postacert_allegato_come_file_generico_si_apre_lo_stesso() {
    let raw = String::from_utf8(busta_pec(&interno_html()))
        .unwrap()
        .replace("Content-Type: message/rfc822;", "Content-Type: application/octet-stream;");
    let d = apri(raw.as_bytes()).unwrap();
    assert_eq!((d.oggetto.as_str(), d.da.as_str()), ("Fattura 12/2026", "Fornitore Srl"));
    assert_eq!(d.allegati.iter().map(|a| a.nome.as_str()).collect::<Vec<_>>(), vec!["IT01234567890_00001.xml"]);
    assert_eq!(allegato(raw.as_bytes(), 0).unwrap().2, b"<FatturaElettronica/>");
}

#[test]
fn immagine_non_incorporabile_resta_tra_gli_allegati() {
    let raw = String::from_utf8(busta_pec(&interno_html())).unwrap().replace("Content-Type: image/png", "Content-Type: image/svg+xml");
    let d = apri(raw.as_bytes()).unwrap();
    assert_eq!(d.allegati.len(), 2, "{:?}", d.allegati);
}

fn con_immagine(html: &str, tipo: &str, dati: &str) -> Dettaglio {
    let raw = format!(
        "From: a@pec.it\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=\"R\"\r\n\r\n\
--R\r\nContent-Type: text/html; charset=utf-8\r\n\r\n{html}\r\n\
--R\r\nContent-Type: {tipo}\r\nContent-ID: <a>\r\nContent-Transfer-Encoding: base64\r\n\r\n{dati}\r\n--R--\r\n"
    );
    apri(raw.as_bytes()).unwrap()
}

#[test]
fn stessa_immagine_ripetuta_migliaia_di_volte_non_esaurisce_la_memoria() {
    // 1,5 MB citata 10.000 volte: senza tetto sarebbero 20 GB.
    let dati = "QUFB".repeat(500_000);
    let d = con_immagine(&"<img src=\"cid:a\">".repeat(10_000), "image/png", &dati);
    let html = d.html.unwrap();
    assert!(html.contains("src=\"data:image/png;base64,QUFB"));
    assert!(html.len() < MAX_IMMAGINI_HTML + 1024 * 1024, "{}", html.len());
}

#[test]
fn il_tipo_dell_immagine_non_inietta_markup() {
    for tipo in ["image/png\"><a href=\"javascript:alert(1)\"><form>", "image/png\"onerror=\"x"] {
        let d = con_immagine("<p>src=\"cid:a\"</p><img src=\"cid:a\">", tipo, "QUFB");
        let html = d.html.unwrap();
        assert!(!html.contains("javascript:") && !html.contains("<form") && !html.contains("onerror"), "{html}");
        assert!(!html.contains("data:"), "{html}");
    }
}

#[test]
fn nome_allegato_senza_caratteri_ingannevoli() {
    let raw = interno_html().replace("name=\"IT01234567890_00001.xml\"", "name=\"Fattura\u{202E}fdp.exe\"");
    let d = apri(raw.as_bytes()).unwrap();
    assert_eq!(d.allegati[0].nome, "Fatturafdp.exe");
}
