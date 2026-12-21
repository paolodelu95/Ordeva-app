//! Archivio su un server IMAP finto che sposta davvero i messaggi in memoria.

use super::*;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(Default)]
struct Server {
    capacita: &'static str,
    /// cartella → (uid, anno di arrivo)
    cartelle: BTreeMap<String, Vec<(u32, i32)>>,
    comandi: Vec<String>,
    /// Comandi `UID <x>` a cui il server risponde NO, o che finge di eseguire.
    rifiuta: &'static str,
    finge: &'static str,
}

type Stato = Arc<Mutex<Server>>;

fn uids(testo: &str) -> Vec<u32> {
    testo.split(',').filter_map(|u| u.parse().ok()).collect()
}

fn anno_dopo(resto: &str, chiave: &str) -> Option<i32> {
    resto.split(&format!("{chiave} 1-Jan-")).nth(1)?.split(' ').next()?.parse().ok()
}

fn tra_virgolette(s: &str) -> String {
    s.split('"').nth(1).unwrap_or(s).to_string()
}

fn copia(srv: &mut Server, aperta: &str, set: &[u32], verso: &str) {
    let presi: Vec<_> = srv.cartelle[aperta].iter().filter(|m| set.contains(&m.0)).copied().collect();
    srv.cartelle.get_mut(verso).expect("cartella creata prima").extend(presi);
}

fn rispondi(srv: &mut Server, aperta: &mut String, tag: &str, cmd: &str, resto: &str) -> String {
    let ok = format!("{tag} OK fatto\r\n");
    let parti: Vec<&str> = resto.splitn(3, ' ').collect();
    if cmd == "UID" && parti[0] == srv.rifiuta {
        return format!("{tag} NO rifiutato\r\n");
    }
    if cmd == "UID" && parti[0] == srv.finge {
        return ok;
    }
    match cmd {
        "CAPABILITY" => format!("* CAPABILITY IMAP4rev1 {}\r\n{ok}", srv.capacita),
        "LIST" => {
            let solo_inbox = !resto.contains('*');
            let righe: String = srv
                .cartelle
                .keys()
                .filter(|n| !solo_inbox || *n == "INBOX")
                .map(|n| format!("* LIST ({}) \".\" \"{n}\"\r\n", if n.ends_with("Sent") { "\\Sent" } else { "" }))
                .collect();
            righe + &ok
        }
        "SELECT" | "EXAMINE" => {
            *aperta = tra_virgolette(resto);
            format!("* {} EXISTS\r\n* OK [UIDVALIDITY 42] ok\r\n{ok}", srv.cartelle[aperta.as_str()].len())
        }
        "CREATE" => {
            srv.cartelle.entry(tra_virgolette(resto)).or_default();
            ok
        }
        "UID" if parti[0] == "SEARCH" => {
            let (da, a) = (anno_dopo(resto, "SINCE").unwrap_or(0), anno_dopo(resto, "BEFORE").unwrap_or(9999));
            let solo = parti.get(2).filter(|_| parti[1] == "UID").map(|u| uids(u));
            let v: Vec<String> = srv.cartelle[aperta.as_str()]
                .iter()
                .filter(|m| m.1 >= da && m.1 < a && solo.as_ref().map_or(true, |s| s.contains(&m.0)))
                .map(|m| m.0.to_string())
                .collect();
            format!("* SEARCH {}\r\n{ok}", v.join(" "))
        }
        "UID" if parti[0] == "MOVE" => {
            let set = uids(parti[1]);
            copia(srv, aperta, &set, &tra_virgolette(parti[2]));
            srv.cartelle.get_mut(aperta.as_str()).unwrap().retain(|m| !set.contains(&m.0));
            ok
        }
        _ => ok,
    }
}

async fn collega(capacita: &'static str, cartelle: &[(&str, Vec<(u32, i32)>)]) -> (Sessione<tokio::net::TcpStream>, Stato) {
    let stato: Stato = Arc::new(Mutex::new(Server {
        capacita,
        cartelle: cartelle.iter().map(|(n, m)| (n.to_string(), m.clone())).collect(),
        ..Default::default()
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let srv = stato.clone();
    tokio::spawn(async move {
        let (sock, _) = listener.accept().await.unwrap();
        let (r, mut w) = sock.into_split();
        let mut righe = BufReader::new(r).lines();
        w.write_all(b"* OK finto\r\n").await.unwrap();
        let mut aperta = String::new();
        while let Ok(Some(l)) = righe.next_line().await {
            let mut p = l.splitn(3, ' ');
            let (tag, cmd, resto) = (p.next().unwrap(), p.next().unwrap_or(""), p.next().unwrap_or(""));
            let risposta = {
                let mut srv = srv.lock().unwrap();
                srv.comandi.push(format!("{cmd} {resto}"));
                rispondi(&mut srv, &mut aperta, tag, cmd, resto)
            };
            w.write_all(risposta.as_bytes()).await.unwrap();
        }
    });
    let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
    (crate::sdi_pec::login_su(tcp, "a@pec.it", "x").await.unwrap(), stato)
}

fn casella() -> Vec<(&'static str, Vec<(u32, i32)>)> {
    vec![
        ("INBOX", vec![(1, 2024), (2, 2025), (3, 2025), (4, 2025), (5, 2026)]),
        ("INBOX.Sent", vec![(1, 2025), (2, 2026)]),
    ]
}

fn contenuto(stato: &Stato, cartella: &str) -> Vec<(u32, i32)> {
    stato.lock().unwrap().cartelle.get(cartella).cloned().unwrap_or_default()
}

#[tokio::test]
async fn conta_i_messaggi_per_anno_senza_l_anno_in_corso() {
    let (mut s, stato) = collega("MOVE", &casella()).await;
    let a = anni(&mut s, 2026).await.unwrap();
    assert_eq!(a, vec![Anno { anno: 2025, arrivo: 3, inviata: 1 }, Anno { anno: 2024, arrivo: 1, inviata: 0 }]);
    let log = stato.lock().unwrap().comandi.join("\n");
    assert!(!log.contains("SELECT") && !log.contains("CREATE"), "contare non cambia nulla:\n{log}");
}

/// Come fa il client: un blocco alla volta finché `finito`.
async fn fino_in_fondo(s: &mut Sessione<tokio::net::TcpStream>, inviata: bool, limite: Option<Limite>) -> (Vec<usize>, Blocco) {
    let mut spostati = vec![];
    for _ in 0..20 {
        let b = archivia_blocco(s, 2025, inviata, || Ok(limite)).await.unwrap();
        if b.finito {
            return (spostati, b);
        }
        assert!(b.spostati > 0, "ogni giro deve avanzare");
        spostati.push(b.spostati);
    }
    panic!("non finisce mai: {spostati:?}");
}

#[tokio::test]
async fn sposta_solo_l_anno_scelto_e_solo_cio_che_ordeva_ha_letto() {
    let (mut s, stato) = collega("MOVE UIDPLUS", &casella()).await;
    let (spostati, ultimo) = fino_in_fondo(&mut s, true, Some(Limite { uid: 3, uid_validity: 42 })).await;
    assert_eq!((spostati, ultimo.non_letti_da_ordeva), (vec![2, 1], 1));
    assert_eq!(contenuto(&stato, "INBOX"), vec![(1, 2024), (4, 2025), (5, 2026)], "il 4 non era ancora letto");
    assert_eq!(contenuto(&stato, "INBOX.Sent"), vec![(2, 2026)]);
    assert_eq!(contenuto(&stato, "INBOX.Archivio.2025").len(), 3);
}

#[tokio::test]
async fn cursore_di_un_altra_casella_non_sposta_nulla() {
    let (mut s, stato) = collega("MOVE", &casella()).await;
    let (spostati, b) = fino_in_fondo(&mut s, false, Some(Limite { uid: 99, uid_validity: 7 })).await;
    assert_eq!((spostati.len(), b.non_letti_da_ordeva), (0, 3));
    assert_eq!(contenuto(&stato, "INBOX").len(), 5);
    assert!(!stato.lock().unwrap().cartelle.contains_key("INBOX.Archivio.2025"));
}

/// Copia + cancellazione può lasciare doppioni: senza MOVE non si tocca nulla.
#[tokio::test]
async fn server_senza_move_non_si_tocca() {
    for capacita in ["IDLE", "UIDPLUS"] {
        let (mut s, stato) = collega(capacita, &casella()).await;
        assert!(archivia_blocco(&mut s, 2025, true, || Ok(None)).await.unwrap_err().contains("webmail"));
        assert_eq!(contenuto(&stato, "INBOX").len(), 5);
        assert_eq!(stato.lock().unwrap().cartelle.len(), 2, "nessuna cartella creata");
    }
}

#[tokio::test]
async fn rifiuti_del_server_sono_errori_non_successi() {
    let (mut s, stato) = collega("MOVE", &casella()).await;
    stato.lock().unwrap().rifiuta = "SEARCH";
    assert!(anni(&mut s, 2026).await.is_err(), "ricerca rifiutata non è «nessun messaggio»");
    stato.lock().unwrap().rifiuta = "MOVE";
    assert!(archivia_blocco(&mut s, 2025, true, || Ok(None)).await.is_err());
    // Il server risponde OK ma non sposta.
    stato.lock().unwrap().rifiuta = "";
    stato.lock().unwrap().finge = "MOVE";
    assert!(archivia_blocco(&mut s, 2025, true, || Ok(None)).await.is_err());
    assert_eq!(contenuto(&stato, "INBOX").len(), 5);
}

#[tokio::test]
async fn una_casella_grande_va_a_blocchi() {
    let tanti: Vec<(u32, i32)> = (1..=450).map(|u| (u, 2025)).collect();
    let (mut s, stato) = collega("MOVE", &[("INBOX", tanti), ("Sent", vec![(1, 2025)])]).await;
    let (spostati, _) = fino_in_fondo(&mut s, true, None).await;
    assert_eq!(spostati, vec![200, 200, 50, 1]);
    assert_eq!(contenuto(&stato, "Archivio.2025").len(), 451);
}
