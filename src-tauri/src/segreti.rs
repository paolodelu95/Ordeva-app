//! Password di posta (PEC, SMTP) fuori dal database in chiaro.
//!
//! Ogni computer ha una propria chiave casuale in `chiave-locale.json`, nella
//! cartella di configurazione dell'app (non in quella dei dati, che può stare su
//! Dropbox). Nel database la password resta solo cifrata, una copia per computer
//! (`segreti_locali`): due PC che aprono lo stesso archivio non si sovrascrivono.
//! Un backup fatto dopo la migrazione contiene solo copie che altrove non si
//! aprono: Ordeva chiede di reinserire la password una volta. (Backup e
//! snapshot fatti PRIMA della migrazione hanno ancora la password in chiaro.)
//!
//! Ogni copia è legata a server e utente della casella: se qualcuno cambia il
//! server nel database (per esempio dalla cartella Dropbox) la password non
//! gli viene mandata, va reinserita.
//!
//! Niente portachiavi di sistema: senza certificato Apple Developer, macOS
//! chiederebbe la password del Mac dopo ogni aggiornamento dell'app.

use std::path::Path;
use std::sync::OnceLock;

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};

const FILE_CHIAVE: &str = "chiave-locale.json";

/// Segreti gestiti e colonna di `azienda` dove stavano in chiaro. Elenco chiuso:
/// il nome della colonna finisce in SQL, non deve mai arrivare da fuori.
const SEGRETI: [(&str, &str); 2] = [("pec_pass", "pec_pass"), ("smtp_pass", "smtp_pass")];

pub struct ChiaveLocale {
    pub id: String,
    chiave: [u8; 32],
}

static CHIAVE: OnceLock<Option<ChiaveLocale>> = OnceLock::new();

/// Carica (o crea) la chiave di questo computer. Da chiamare una volta all'avvio.
pub fn inizializza(cartella_config: &Path) {
    CHIAVE.get_or_init(|| match carica_o_crea(cartella_config) {
        Ok(c) => Some(c),
        Err(e) => {
            tracing::error!("[segreti] chiave locale non disponibile, password nel database come prima: {e:#}");
            None
        }
    });
}

pub fn chiave() -> Option<&'static ChiaveLocale> {
    CHIAVE.get().and_then(Option::as_ref)
}

fn colonna(nome: &str) -> Option<&'static str> {
    SEGRETI.iter().find(|(n, _)| *n == nome).map(|(_, c)| *c)
}

pub fn carica_o_crea(cartella: &Path) -> anyhow::Result<ChiaveLocale> {
    let percorso = cartella.join(FILE_CHIAVE);
    let letto = match std::fs::read_to_string(&percorso) {
        Ok(t) => Some(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        // Esiste ma non si legge (permessi, disco): non se ne crea un'altra.
        Err(e) => return Err(anyhow::anyhow!("lettura {FILE_CHIAVE}: {e}")),
    };
    if let Some(testo) = letto {
        match leggi_file(&testo) {
            Some(c) => return Ok(c),
            None => {
                // File rovinato: lo si mette da parte (non si cancella) e se ne crea
                // uno nuovo. Le password andranno reinserite su questo PC.
                let da_parte = cartella.join(format!("{FILE_CHIAVE}.rovinato"));
                std::fs::rename(&percorso, &da_parte)?;
                tracing::warn!("[segreti] {FILE_CHIAVE} illeggibile, spostato in {}", da_parte.display());
            }
        }
    }
    let mut chiave = [0u8; 32];
    let mut id = [0u8; 12];
    getrandom::getrandom(&mut chiave).map_err(|e| anyhow::anyhow!(e.to_string()))?;
    getrandom::getrandom(&mut id).map_err(|e| anyhow::anyhow!(e.to_string()))?;
    let c = ChiaveLocale { id: id.iter().map(|b| format!("{b:02x}")).collect(), chiave };
    let b64 = base64::engine::general_purpose::STANDARD;
    let testo = serde_json::json!({ "id": c.id, "chiave": b64.encode(c.chiave) }).to_string();
    std::fs::create_dir_all(cartella)?;
    scrivi_privato(&percorso, testo.as_bytes())?;
    Ok(c)
}

fn leggi_file(testo: &str) -> Option<ChiaveLocale> {
    let v: serde_json::Value = serde_json::from_str(testo).ok()?;
    let id = v.get("id")?.as_str()?.to_string();
    let grezza = base64::engine::general_purpose::STANDARD.decode(v.get("chiave")?.as_str()?).ok()?;
    let chiave: [u8; 32] = grezza.try_into().ok()?;
    (!id.is_empty()).then_some(ChiaveLocale { id, chiave })
}

/// Scrive il file leggibile solo dall'utente (0600 su macOS/Linux; su Windows
/// la cartella AppData del profilo è già privata).
fn scrivi_privato(percorso: &Path, dati: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut opzioni = std::fs::OpenOptions::new();
    opzioni.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opzioni.mode(0o600);
    }
    let mut f = opzioni.open(percorso)?;
    f.write_all(dati)?;
    f.sync_all()
}

/// Esito della lettura di un segreto.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Letto {
    pub valore: String,
    /// Salvato su un altro computer (o con una chiave persa): va reinserito qui.
    pub da_reinserire: bool,
}

/// Server e utente a cui la password è legata (vedi in cima al file).
fn legame(conn: &Connection, nome: &str) -> String {
    let sql = match nome {
        "pec_pass" => {
            "SELECT lower(trim(COALESCE(pec_imap_host,''))) || '|' || lower(trim(COALESCE(pec_smtp_host,''))) || '|' ||
                    lower(trim(COALESCE(NULLIF(trim(pec_user),''), pec, ''))) FROM azienda WHERE id=1"
        }
        _ => "SELECT lower(trim(COALESCE(smtp_host,''))) || '|' || lower(trim(COALESCE(smtp_user,''))) FROM azienda WHERE id=1",
    };
    conn.query_row(sql, [], |r| r.get(0)).optional().unwrap_or(None).unwrap_or_default()
}

fn cifra(ch: &ChiaveLocale, legame: &str, valore: &str) -> anyhow::Result<Vec<u8>> {
    let mut sale = [0u8; 16];
    getrandom::getrandom(&mut sale).map_err(|e| anyhow::anyhow!(e.to_string()))?;
    let chiaro = serde_json::json!({ "l": legame, "v": valore }).to_string();
    crate::backup::encrypt_buffer(chiaro.as_bytes(), &ch.chiave, &sale)
}

/// Valore, solo se la copia si apre con questa chiave ed è legata alla
/// configurazione attuale.
fn decifra(ch: &ChiaveLocale, legame: &str, dati: &[u8]) -> Option<String> {
    let chiaro = crate::backup::decrypt_buffer(dati, Some(ch.chiave), None).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&chiaro).ok()?;
    (v.get("l")?.as_str()? == legame).then(|| v.get("v")?.as_str().map(str::to_string))?
}

/// Copia cifrata di questo computer: `None` se non c'è, `Some(None)` se c'è ma
/// non si apre (chiave persa o server cambiato).
fn copia_locale(conn: &Connection, ch: &ChiaveLocale, nome: &str) -> Option<Option<String>> {
    conn.query_row("SELECT cifrato FROM segreti_locali WHERE nome=?1 AND macchina=?2", params![nome, ch.id], |r| {
        r.get::<_, Vec<u8>>(0)
    })
    .optional()
    .unwrap_or(None)
    .map(|dati| decifra(ch, &legame(conn, nome), &dati))
}

pub fn leggi(conn: &Connection, ch: Option<&ChiaveLocale>, nome: &str) -> Letto {
    let Some(col) = colonna(nome) else { return Letto::default() };
    // La colonna in chiaro, se c'è, è la più recente: l'ha scritta un archivio non
    // ancora migrato o un altro PC con una versione vecchia di Ordeva.
    let in_chiaro: String = conn
        .query_row(&format!("SELECT COALESCE({col},'') FROM azienda WHERE id=1"), [], |r| r.get(0))
        .optional()
        .unwrap_or(None)
        .unwrap_or_default();
    if !in_chiaro.is_empty() {
        return Letto { valore: in_chiaro, da_reinserire: false };
    }
    if let Some(mia) = ch.and_then(|ch| copia_locale(conn, ch, nome)) {
        return Letto { da_reinserire: mia.is_none(), valore: mia.unwrap_or_default() };
    }
    let altrove: i64 = conn
        .query_row("SELECT COUNT(*) FROM segreti_locali WHERE nome=?1", [nome], |r| r.get(0))
        .unwrap_or(0);
    Letto { valore: String::new(), da_reinserire: altrove > 0 }
}

/// Salva per questo computer (valore vuoto = cancella ovunque).
///
/// Le copie degli altri computer si tolgono solo se qui la password si
/// leggeva ed è cambiata: reinserirla su un PC che non l'aveva non deve
/// toglierla agli altri, altrimenti rimbalzerebbe da un PC all'altro.
/// Senza chiave locale non si salva: meglio un errore che il chiaro.
pub fn salva(conn: &Connection, ch: Option<&ChiaveLocale>, nome: &str, valore: &str) -> anyhow::Result<()> {
    let col = colonna(nome).ok_or_else(|| anyhow::anyhow!("segreto sconosciuto: {nome}"))?;
    if valore.is_empty() {
        conn.execute("DELETE FROM segreti_locali WHERE nome=?1", [nome])?;
    } else {
        let ch = ch.ok_or_else(|| anyhow::anyhow!("chiave locale non disponibile su questo computer"))?;
        if copia_locale(conn, ch, nome).flatten().is_some_and(|prima| prima != valore) {
            conn.execute("DELETE FROM segreti_locali WHERE nome=?1 AND macchina<>?2", params![nome, ch.id])?;
        }
        conn.execute(
            "INSERT INTO segreti_locali (nome, macchina, cifrato) VALUES (?1, ?2, ?3)
             ON CONFLICT(nome, macchina) DO UPDATE SET cifrato=excluded.cifrato, aggiornato_il=datetime('now')",
            params![nome, ch.id, cifra(ch, &legame(conn, nome), valore)?],
        )?;
    }
    conn.execute(&format!("UPDATE azienda SET {col}='' WHERE id=1"), [])?;
    Ok(())
}

/// Sposta nella forma cifrata le password ancora in chiaro (archivi vecchi),
/// poi compatta il database: i byte della password in chiaro non devono
/// restare nelle pagine libere né nel WAL (che finiscono su Dropbox).
pub fn migra(conn: &Connection, ch: Option<&ChiaveLocale>) {
    let Some(ch) = ch else { return };
    let mut spostate = 0;
    for (nome, col) in SEGRETI {
        let in_chiaro: String = conn
            .query_row(&format!("SELECT COALESCE({col},'') FROM azienda WHERE id=1"), [], |r| r.get(0))
            .optional()
            .unwrap_or(None)
            .unwrap_or_default();
        if in_chiaro.is_empty() {
            continue;
        }
        let esito = conn
            .execute_batch("BEGIN IMMEDIATE")
            .map_err(anyhow::Error::from)
            .and_then(|_| salva(conn, Some(ch), nome, &in_chiaro))
            .and_then(|_| conn.execute_batch("COMMIT").map_err(anyhow::Error::from));
        match esito {
            Ok(()) => spostate += 1,
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                tracing::error!("[segreti] {nome} non spostata, resta nel database: {e:#}");
            }
        }
    }
    if spostate > 0 {
        if let Err(e) = conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);") {
            tracing::warn!("[segreti] compattazione dopo la migrazione non riuscita: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema/tenant.sql")).unwrap();
        c.execute_batch(include_str!("schema/seed.sql")).unwrap();
        c
    }

    fn colonna_db(c: &Connection, col: &str) -> String {
        c.query_row(&format!("SELECT COALESCE({col},'') FROM azienda WHERE id=1"), [], |r| r.get(0)).unwrap()
    }

    fn cartella() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ordeva-segreti-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn la_password_in_chiaro_viene_spostata_e_si_rilegge() {
        let c = db();
        let pc = carica_o_crea(&cartella().join("a")).unwrap();
        c.execute("UPDATE azienda SET pec_pass='segreta', smtp_pass='smtp!' WHERE id=1", []).unwrap();
        migra(&c, Some(&pc));
        assert_eq!(colonna_db(&c, "pec_pass"), "", "nel database non deve restare in chiaro");
        assert_eq!(colonna_db(&c, "smtp_pass"), "");
        let blob: Vec<u8> = c.query_row("SELECT cifrato FROM segreti_locali WHERE nome='pec_pass'", [], |r| r.get(0)).unwrap();
        assert!(!blob.windows(7).any(|w| w == b"segreta"));
        assert_eq!(leggi(&c, Some(&pc), "pec_pass"), Letto { valore: "segreta".into(), da_reinserire: false });
        assert_eq!(leggi(&c, Some(&pc), "smtp_pass").valore, "smtp!");
    }

    #[test]
    fn due_computer_sullo_stesso_archivio() {
        let c = db();
        let base = cartella();
        let (pc1, pc2) = (carica_o_crea(&base.join("1")).unwrap(), carica_o_crea(&base.join("2")).unwrap());
        salva(&c, Some(&pc1), "pec_pass", "uno").unwrap();
        // Sul secondo PC la copia del primo non si apre: va reinserita.
        assert_eq!(leggi(&c, Some(&pc2), "pec_pass"), Letto { valore: String::new(), da_reinserire: true });
        // Reinserita sul secondo: il primo tiene la sua (niente rimbalzo tra i PC).
        salva(&c, Some(&pc2), "pec_pass", "uno").unwrap();
        assert_eq!(leggi(&c, Some(&pc2), "pec_pass").valore, "uno");
        assert_eq!(leggi(&c, Some(&pc1), "pec_pass").valore, "uno");
        // Cambiata sul primo, che la leggeva: la copia vecchia del secondo si toglie.
        salva(&c, Some(&pc1), "pec_pass", "tre").unwrap();
        assert!(leggi(&c, Some(&pc2), "pec_pass").da_reinserire);
        assert_eq!(leggi(&c, Some(&pc1), "pec_pass").valore, "tre");
        // Cancellata: niente da reinserire da nessuna parte.
        salva(&c, Some(&pc2), "pec_pass", "").unwrap();
        assert_eq!(leggi(&c, Some(&pc1), "pec_pass"), Letto::default());
    }

    #[test]
    fn la_chiave_resta_la_stessa_e_un_file_rovinato_non_blocca() {
        let d = cartella().join("k");
        let a = carica_o_crea(&d).unwrap();
        let b = carica_o_crea(&d).unwrap();
        assert_eq!((a.id.as_str(), a.chiave), (b.id.as_str(), b.chiave));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let modo = std::fs::metadata(d.join(FILE_CHIAVE)).unwrap().permissions().mode() & 0o777;
            assert_eq!(modo, 0o600);
        }
        std::fs::write(d.join(FILE_CHIAVE), "non json").unwrap();
        let nuova = carica_o_crea(&d).unwrap();
        assert_ne!(nuova.id, a.id);
        assert!(d.join(format!("{FILE_CHIAVE}.rovinato")).exists());
    }

    #[test]
    fn la_password_scritta_da_una_versione_vecchia_vince_sulla_copia() {
        let c = db();
        let pc = carica_o_crea(&cartella().join("v")).unwrap();
        salva(&c, Some(&pc), "smtp_pass", "vecchia").unwrap();
        c.execute("UPDATE azienda SET smtp_pass='nuova' WHERE id=1", []).unwrap();
        assert_eq!(leggi(&c, Some(&pc), "smtp_pass").valore, "nuova");
        migra(&c, Some(&pc));
        assert_eq!(colonna_db(&c, "smtp_pass"), "");
        assert_eq!(leggi(&c, Some(&pc), "smtp_pass").valore, "nuova");
    }

    #[test]
    fn senza_chiave_locale_non_si_salva_in_chiaro() {
        let c = db();
        assert!(salva(&c, None, "smtp_pass", "x").is_err());
        assert_eq!(colonna_db(&c, "smtp_pass"), "");
        // Un archivio vecchio si legge ancora.
        c.execute("UPDATE azienda SET smtp_pass='vecchia' WHERE id=1", []).unwrap();
        assert_eq!(leggi(&c, None, "smtp_pass").valore, "vecchia");
        assert!(salva(&c, None, "p_iva", "1").is_err(), "solo i segreti previsti");
    }

    #[test]
    fn la_password_non_va_a_un_server_cambiato_di_nascosto() {
        let c = db();
        let pc = carica_o_crea(&cartella().join("s")).unwrap();
        c.execute("UPDATE azienda SET pec='a@pec.it', pec_imap_host='imaps.pec.it', pec_smtp_host='smtps.pec.it' WHERE id=1", []).unwrap();
        salva(&c, Some(&pc), "pec_pass", "segreta").unwrap();
        assert_eq!(leggi(&c, Some(&pc), "pec_pass").valore, "segreta");
        c.execute("UPDATE azienda SET pec_imap_host='imap.cattivo.example' WHERE id=1", []).unwrap();
        assert_eq!(leggi(&c, Some(&pc), "pec_pass"), Letto { valore: String::new(), da_reinserire: true });
        // Rimesso il server giusto, torna leggibile.
        c.execute("UPDATE azienda SET pec_imap_host='IMAPS.pec.it ' WHERE id=1", []).unwrap();
        assert_eq!(leggi(&c, Some(&pc), "pec_pass").valore, "segreta");
    }
}
