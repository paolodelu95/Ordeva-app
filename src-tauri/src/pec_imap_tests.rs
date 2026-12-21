//! Casella su un server IMAP finto: protocollo vero su TCP locale, senza TLS.

use super::*;
use crate::pec_casella::tests::{busta_pec, interno_html, mail_normale, ricevuta_consegna};
use crate::pec_casella::{criterio_ricerca, Filtro, TipoPec};
use std::sync::{Arc, Mutex};

type Comandi = Arc<Mutex<Vec<String>>>;

struct Msg {
    uid: u32,
    letto: bool,
    raw: Vec<u8>,
}

fn casella() -> Vec<Msg> {
    vec![
        Msg { uid: 3, letto: false, raw: busta_pec(&interno_html()) },
        Msg { uid: 5, letto: false, raw: ricevuta_consegna() },
        Msg { uid: 8, letto: true, raw: mail_normale() },
    ]
}

fn intestazioni(raw: &[u8]) -> &[u8] {
    let fine = raw.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4).unwrap_or(raw.len());
    &raw[..fine]
}

/// Ricerca semplificata: UNSEEN e FROM "x" (sottostringa delle intestazioni).
fn cerca(msgs: &[Msg], criterio: &str) -> Vec<u32> {
    let c = criterio.to_ascii_uppercase();
    let da = criterio.split("FROM \"").nth(1).and_then(|r| r.split('"').next()).map(str::to_ascii_lowercase);
    msgs.iter()
        .filter(|m| !c.contains("UNSEEN") || !m.letto)
        .filter(|m| da.as_ref().is_none_or(|d| String::from_utf8_lossy(intestazioni(&m.raw)).to_ascii_lowercase().contains(d)))
        .map(|m| m.uid)
        .collect()
}

/// Messaggi ricevuti con APPEND: (cartella, contenuto).
type Aggiunti = Arc<Mutex<Vec<(String, Vec<u8>)>>>;

async fn server(listener: tokio::net::TcpListener, comandi: Comandi, aggiunti: Aggiunti) {
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    let mut msgs = casella();
    let (sock, _) = listener.accept().await.unwrap();
    let (r, mut w) = sock.into_split();
    let mut r = BufReader::new(r);
    w.write_all(b"* OK IMAP4rev1 finto\r\n").await.unwrap();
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
        let cmd = parti.next().unwrap_or("").to_ascii_uppercase();
        let resto = parti.next().unwrap_or("").to_string();
        let su = resto.to_ascii_uppercase();
        let risposta = match cmd.as_str() {
            "LOGIN" | "NOOP" => format!("{tag} OK fatto\r\n"),
            "LIST" => format!(
                "* LIST (\\HasNoChildren) \"/\" \"Posta &AOA- inviata\"\r\n* LIST (\\Noselect) \"/\" \"[Gmail]\"\r\n\
* LIST (\\HasNoChildren \\Sent) \"/\" \"Sent\"\r\n* LIST () \"/\" INBOX\r\n{tag} OK LIST completed\r\n"
            ),
            "EXAMINE" | "SELECT" => format!(
                "* {} EXISTS\r\n* OK [UIDVALIDITY 42] ok\r\n{tag} OK [{}] fatto\r\n",
                msgs.len(),
                if cmd == "EXAMINE" { "READ-ONLY" } else { "READ-WRITE" }
            ),
            "UID" if su.starts_with("SEARCH") => {
                let ids: Vec<String> = cerca(&msgs, &resto).iter().map(u32::to_string).collect();
                format!("* SEARCH {}\r\n{tag} OK SEARCH completed\r\n", ids.join(" "))
            }
            "UID" if su.starts_with("STORE") => {
                let uid: u32 = resto.split(' ').nth(1).and_then(|u| u.parse().ok()).unwrap_or(0);
                if let Some(m) = msgs.iter_mut().find(|m| m.uid == uid) {
                    m.letto = su.contains("+FLAGS");
                }
                format!("{tag} OK STORE completed\r\n")
            }
            "UID" if su.starts_with("FETCH") => {
                let set = resto.split(' ').nth(1).unwrap_or("");
                let richiesti: Vec<u32> = set.split(',').filter_map(|s| s.parse().ok()).collect();
                for (seq, m) in msgs.iter().enumerate().filter(|(_, m)| richiesti.contains(&m.uid)) {
                    let mut voci = format!("UID {}", m.uid);
                    if su.contains("FLAGS") {
                        voci.push_str(if m.letto { " FLAGS (\\Seen)" } else { " FLAGS ()" });
                    }
                    if su.contains("RFC822.SIZE") {
                        voci.push_str(&format!(" RFC822.SIZE {}", m.raw.len()));
                    }
                    let dati: Option<(&str, &[u8])> = if su.contains("[HEADER]") {
                        Some(("BODY[HEADER]", intestazioni(&m.raw)))
                    } else if su.contains("BODY.PEEK[]") {
                        Some(("BODY[]", &m.raw))
                    } else {
                        None
                    };
                    match dati {
                        Some((sez, d)) => {
                            w.write_all(format!("* {} FETCH ({voci} {sez} {{{}}}\r\n", seq + 1, d.len()).as_bytes()).await.unwrap();
                            w.write_all(d).await.unwrap();
                            w.write_all(b")\r\n").await.unwrap();
                        }
                        None => w.write_all(format!("* {} FETCH ({voci})\r\n", seq + 1).as_bytes()).await.unwrap(),
                    }
                }
                format!("{tag} OK FETCH completed\r\n")
            }
            "APPEND" => {
                // APPEND "cartella" (\Seen) {N}: si aspetta il "+", poi N byte e CRLF.
                let cartella = resto.split('"').nth(1).unwrap_or_default().to_string();
                let n: usize = resto.rsplit('{').next().and_then(|x| x.trim_end_matches('}').parse().ok()).unwrap();
                w.write_all(b"+ pronto\r\n").await.unwrap();
                let mut dati = vec![0u8; n];
                r.read_exact(&mut dati).await.unwrap();
                let mut fine = String::new();
                r.read_line(&mut fine).await.unwrap();
                aggiunti.lock().unwrap().push((cartella, dati));
                format!("{tag} OK APPEND completed\r\n")
            }
            "LOGOUT" => {
                w.write_all(format!("* BYE\r\n{tag} OK LOGOUT completed\r\n").as_bytes()).await.unwrap();
                break;
            }
            _ => format!("{tag} BAD comando sconosciuto\r\n"),
        };
        w.write_all(risposta.as_bytes()).await.unwrap();
    }
}

async fn collegati() -> (async_imap::Session<tokio::net::TcpStream>, Comandi, tokio::task::JoinHandle<()>) {
    let (s, c, srv, _) = collegati_con_append().await;
    (s, c, srv)
}

async fn collegati_con_append() -> (async_imap::Session<tokio::net::TcpStream>, Comandi, tokio::task::JoinHandle<()>, Aggiunti) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let comandi: Comandi = Default::default();
    let aggiunti: Aggiunti = Default::default();
    let srv = tokio::spawn(server(listener, comandi.clone(), aggiunti.clone()));
    let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
    let s = crate::sdi_pec::login_su(tcp, "azienda@pec.it", "segreta").await.unwrap();
    (s, comandi, srv, aggiunti)
}

#[tokio::test]
async fn il_messaggio_spedito_va_in_inviata() {
    let (mut s, comandi, srv, aggiunti) = collegati_con_append().await;
    let bozza = crate::pec_invio::Bozza {
        a: vec!["cliente@pec.it".into()],
        cc: vec![],
        oggetto: "Preventivo".into(),
        testo: "In allegato.".into(),
        in_risposta_a: None,
        allegati: vec![("preventivo.pdf".into(), b"%PDF".to_vec())],
    };
    let (_m, grezzo) = crate::pec_invio::costruisci("azienda@pec.it", &bozza).unwrap();
    assert_eq!(salva_in_inviata(&mut s, &grezzo).await.unwrap().as_deref(), Some("Sent"), "la cartella marcata \\Sent");
    let log = comandi.lock().unwrap().join("\n");
    assert!(log.contains(&format!("APPEND \"Sent\" (\\Seen) {{{}}}", grezzo.len())), "{log}");
    let copie = aggiunti.lock().unwrap().clone();
    assert_eq!(copie.len(), 1);
    assert_eq!(copie[0].0, "Sent");
    assert_eq!(copie[0].1, grezzo, "la copia è il messaggio spedito, byte per byte");
    s.logout().await.unwrap();
    srv.await.unwrap();
}

#[test]
fn cartella_inviata_per_nome_se_il_server_non_la_marca() {
    let c = |nome: &str, speciale: &'static str| Cartella { nome: nome.into(), etichetta: nome.into(), speciale };
    assert_eq!(cartella_inviata(&[c("INBOX", "inbox"), c("INBOX.Posta inviata", "")]).unwrap().nome, "INBOX.Posta inviata");
    assert_eq!(cartella_inviata(&[c("Archivio", ""), c("Inviati2", "sent")]).unwrap().nome, "Inviati2");
    assert!(cartella_inviata(&[c("INBOX", "inbox"), c("Bozze", "")]).is_none());
    let con_sotto = [c("INBOX.Clienti.Inviata", ""), c("INBOX.Inviata", "")];
    assert_eq!(cartella_inviata(&con_sotto).unwrap().nome, "INBOX.Inviata", "non la sottocartella di un cliente");
}

#[tokio::test]
async fn leggere_la_casella_non_la_modifica() {
    let (mut s, comandi, srv) = collegati().await;

    let c = cartelle(&mut s).await.unwrap();
    let nomi: Vec<_> = c.iter().map(|c| (c.etichetta.as_str(), c.speciale)).collect();
    assert_eq!(nomi, vec![("INBOX", "inbox"), ("Sent", "sent"), ("Posta à inviata", "")], "[Gmail] non selezionabile esclusa");
    assert_eq!(c[2].nome, "Posta &AOA- inviata", "il nome IMAP resta quello del server");

    // Paginazione dal più recente.
    let p0 = elenco(&mut s, "INBOX", &criterio_ricerca(Filtro::Tutti, ""), 0, 2).await.unwrap();
    assert_eq!(p0.totale, 3);
    assert_eq!(p0.messaggi.iter().map(|m| m.uid).collect::<Vec<_>>(), vec![8, 5]);
    assert!(p0.messaggi[0].letto && !p0.messaggi[1].letto);
    assert_eq!(p0.messaggi[1].tipo, TipoPec::Consegna);
    let p1 = elenco(&mut s, "INBOX", &criterio_ricerca(Filtro::Tutti, ""), 1, 2).await.unwrap();
    assert_eq!(p1.messaggi.len(), 1);
    assert_eq!((p1.messaggi[0].uid, p1.messaggi[0].tipo, p1.messaggi[0].da.as_str()), (3, TipoPec::Messaggio, "fornitore@pec.it"));

    // Filtri fatti dal server.
    let non_letti = elenco(&mut s, "INBOX", &criterio_ricerca(Filtro::NonLetti, ""), 0, 50).await.unwrap();
    assert_eq!(non_letti.messaggi.iter().map(|m| m.uid).collect::<Vec<_>>(), vec![5, 3]);
    let cercati = elenco(&mut s, "INBOX", &criterio_ricerca(Filtro::Tutti, "mario"), 0, 50).await.unwrap();
    assert_eq!(cercati.messaggi.iter().map(|m| m.uid).collect::<Vec<_>>(), vec![8]);

    // Aprire un messaggio.
    let raw = scarica(&mut s, "INBOX", 3).await.unwrap();
    assert_eq!(crate::pec_casella::apri(&raw).unwrap().oggetto, "Fattura 12/2026");
    assert_eq!(scarica(&mut s, "INBOX", 99).await.unwrap_err(), NON_TROVATO);

    let log = comandi.lock().unwrap().join("\n");
    for vietato in ["SELECT", "STORE", "EXPUNGE", "MOVE", "DELETE", "BODY[]", "BODY[HEADER]"] {
        assert!(!log.lines().any(|l| l.contains(&format!(" {vietato}")) && !l.contains("PEEK")), "{vietato} durante la sola lettura:\n{log}");
    }
    assert!(log.contains("EXAMINE \"INBOX\""), "{log}");
    assert!(log.contains("UID FETCH 8,5 (UID FLAGS RFC822.SIZE BODY.PEEK[HEADER])"), "{log}");

    // Segnare come letto lo fa solo su richiesta, con SELECT.
    segna_letto(&mut s, "INBOX", 3, true).await.unwrap();
    let log = comandi.lock().unwrap().join("\n");
    assert!(log.contains("SELECT \"INBOX\"") && log.contains("UID STORE 3 +FLAGS.SILENT (\\Seen)"), "{log}");
    let dopo = elenco(&mut s, "INBOX", &criterio_ricerca(Filtro::NonLetti, ""), 0, 50).await.unwrap();
    assert_eq!(dopo.messaggi.iter().map(|m| m.uid).collect::<Vec<_>>(), vec![5]);

    s.logout().await.unwrap();
    srv.await.unwrap();
}
