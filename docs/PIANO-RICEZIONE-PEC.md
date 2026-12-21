# Piano — Ricezione fatture via PEC e casella integrata

Obiettivo: ricevere le fatture dei fornitori direttamente dalla casella PEC
dell'azienda, senza intermediario, e leggere/scrivere la posta PEC dentro Ordeva.

## Situazione attuale (verificata nel codice)

| Pezzo | Dove | Stato |
|---|---|---|
| Invio fatture allo SdI via PEC | `src-tauri/src/sdi_pec.rs` (`invia_xml`, SMTP con `lettre`) | Fatto |
| Lettura casella IMAP (TLS, UID, UIDVALIDITY, `BODY.PEEK`) | `sdi_pec.rs` `scarica_notifiche` | Fatto, ma estrae solo le notifiche |
| Fatture ricevute e metadati (`_MT_`) | `sdi_pec.rs` `e_nome_notifica` | Riconosciuti e **scartati** |
| Controllo automatico | `sdi_pec.rs` `spawn_watcher` | Ogni 30 min, **solo se ci sono invii in attesa** |
| Import fattura passiva da XML | `routes/sdi_passive.rs` `import_xml` | Fatto, ma: niente `.p7m`, niente anti-doppione, solo il primo `FatturaElettronicaBody` di un lotto, codice dentro l'handler HTTP |
| Elenco fatture ricevute | `sdi_passive.rs` `ricevute` + `components/sdi-passive` | Fatto (filtra per testo nelle note) |
| Password PEC/SMTP | colonne `azienda.pec_pass`, `azienda.smtp_pass` | In chiaro nel database |

## Come arrivano le fatture via PEC (specifiche SdI)

- Lo SdI manda alla PEC del destinatario un messaggio con **due allegati**: la
  fattura (`IT<piva>_<prog>.xml` oppure `.xml.p7m` se firmata) e il file
  metadati `IT<piva>_<prog>_MT_<nnn>.xml` con l'`IdentificativoSdI`.
- Il messaggio è dentro la busta PEC (`postacert.eml`): la stessa discesa
  annidata che `visita` già fa per le notifiche.
- Il destinatario privato **non** deve rispondere nulla allo SdI (la notifica
  esito committente `EC` vale solo per la PA).
- Perché arrivino lì serve una di queste: codice destinatario `0000000` + PEC
  comunicata al fornitore, oppure PEC registrata come indirizzo telematico nel
  portale Fatture e Corrispettivi (vale per tutte le fatture, vince sul resto).

---

## Fase 1 — Ricezione automatica delle fatture passive

### 1.1 Import riutilizzabile (refactor, nessun cambio di comportamento)
- Spostare la logica di `import_xml` in `fn importa_fattura_passiva(conn, xml, meta: Option<&MetaSdi>) -> Result<Vec<Importata>, String>`.
- L'handler HTTP diventa un guscio che chiama questa funzione.
- Gestire i **lotti**: un acquisto per ogni `FatturaElettronicaBody`.
- Test esistenti dell'import devono restare verdi.

### 1.2 Anti-doppione
- Nuove colonne in `acquisti` (via `add_missing_columns`): `sdi_identificativo TEXT`,
  `sdi_nome_file TEXT`, `origine TEXT` (`MANUALE` / `PEC` / provider).
- Indice unico parziale su `sdi_identificativo` quando non vuoto.
- Senza metadati (import manuale): doppione = stesso fornitore + numero + data.
- Un doppione non è un errore: si salta e si conta.

### 1.3 File firmati `.p7m`
- Nuovo modulo `src-tauri/src/p7m.rs`: estrae il contenuto da una busta CMS
  `SignedData` (CAdES), sia DER sia DER codificato in base64 (molti fornitori
  lo mandano così).
- Crate: `cms` + `der` di RustCrypto (puri Rust, niente OpenSSL).
- **Non** si verifica la firma: per registrare un acquisto non serve, e lo SdI
  l'ha già controllata. Si salva comunque il file originale.
- Test con file `.p7m` veri (DER e base64) in `tests/fixtures/`.

### 1.4 Estrazione dalla PEC
- `EsitoMessaggio` guadagna `fatture: Vec<FileRicevuto { nome, contenuto: Vec<u8> }>`
  e `metadati: Vec<(nome, xml)>`.
- Riconoscimento per nome secondo specifica: fattura = `IT…_<prog>.xml[.p7m]`
  senza codice notifica; metadati = `_MT_`.
- Abbinamento fattura ↔ metadati tramite `NomeFile` dentro l'MT.
- Limiti: file > 5 MB ignorato con avviso (lo SdI non li manda comunque).

### 1.5 Ciclo di controllo
- Cursore separato per la ricezione: `pec_ric_last_uid`, `pec_ric_uidvalidity`,
  `pec_ric_da_data` (data da cui iniziare, scelta dall'utente all'attivazione).
- Un solo passaggio IMAP legge notifiche **e** fatture, così non si scarica
  due volte la stessa posta; i due cursori restano indipendenti.
- `spawn_watcher` gira se ci sono invii in attesa **oppure** se la ricezione è
  attiva (`azienda.pec_ricezione_attiva`).
- Ogni fattura importata in una transazione; un file rotto non blocca gli altri
  (va in un registro errori visibile).

### 1.6 Archivio file originali
- Nuova tabella `sdi_file_ricevuti(id, acquisto_id, nome_file, sdi_identificativo,
  contenuto BLOB, metadati TEXT, ricevuto_il, esito, errore)`.
- Serve per: riaprire l'originale, rifare l'import, mostrare gli errori.
- Nota: è un archivio di comodo, **non** la conservazione a norma.

### 1.7 Interfaccia
- Impostazioni → PEC: interruttore "Ricevi le fatture dei fornitori da questa
  casella", data di partenza, spiegazione su codice `0000000` / indirizzo
  telematico.
- Pagina Fatture ricevute: colonna origine (PEC / manuale), pulsante "Controlla
  ora", elenco file non importati con il motivo e "Riprova".
- Dashboard: avviso "N nuove fatture ricevute".
- Testi nelle 5 lingue.

### 1.8 Test (integrazione, server IMAP finto già usato dai test esistenti)
- PEC con fattura `.xml` + MT → acquisto creato con `sdi_identificativo`.
- PEC con `.xml.p7m` (DER e base64) → acquisto creato.
- Lotto con 2 body → 2 acquisti.
- Stesso messaggio letto due volte → un solo acquisto.
- Messaggio con solo notifiche → nessun acquisto, notifiche registrate come oggi.
- File corrotto → riga in `sdi_file_ricevuti` con errore, gli altri importati.

---

## Fase 2 — Casella PEC integrata

Un client di posta **essenziale**, legato alla gestione, non un sostituto di
Outlook/Thunderbird.

### 2.1 Lettura
- Cartelle: Posta in arrivo, Inviata, più quelle del server (lista IMAP).
- Elenco messaggi con paginazione, ricerca (mittente, oggetto, data) fatta dal
  server IMAP (`UID SEARCH`), filtri rapidi: "dallo SdI", "fatture", "ricevute
  PEC".
- Lettura messaggio: per le PEC si mostra il messaggio originale dentro
  `postacert.eml`, con un badge "Accettazione / Consegna / Messaggio" invece
  della busta tecnica.
- HTML del messaggio mostrato **in sandbox** (iframe senza script, immagini
  esterne bloccate di default) — la posta è input non fidato.
- Allegati: scarica, apri, e "Importa come fattura" se è un XML FatturaPA.
- Collegamento ai documenti: se il mittente è un cliente/fornitore noto, link
  alla sua scheda.

### 2.2 Scrittura
- Nuovo messaggio, rispondi, inoltra; allegati da disco o da documenti Ordeva
  (PDF fattura, DDT, preventivo) riusando `send_mail_with_attachment`.
- Copia nella cartella Inviata tramite IMAP `APPEND` (molti gestori PEC non lo
  fanno da soli).

### 2.3 Cache e prestazioni
- Cache locale solo delle intestazioni (`pec_cache_messaggi`) per avere
  l'elenco istantaneo; corpo e allegati scaricati quando si apre il messaggio.
- Aggiornamento all'apertura della pagina e con il controllo periodico; IMAP
  `IDLE` solo se serve davvero (in una fase successiva).
- Segnare come letto solo su azione esplicita (pulsante nel lettore): Ordeva oggi non tocca lo stato
  dei messaggi e conviene mantenerlo (l'utente usa anche altri client).

### 2.4 Sicurezza
- `pec_pass` e `smtp_pass` cifrate con una **chiave locale** per computer
  (`segreti.rs`, decisione del 21/12/2026). Il portachiavi di sistema è stato
  scartato: senza certificato Apple Developer, macOS chiederebbe la password
  dopo ogni aggiornamento. La chiave sta in `chiave-locale.json` nella
  cartella di configurazione dell'app (fuori da dati e backup); nel database
  una copia cifrata per computer (`segreti_locali`). Su un altro PC la
  password si reinserisce una volta. Migrazione automatica all'apertura
  dell'archivio, colonne svuotate.
- Validare destinatari (già c'è `assert_safe_recipient`), limite dimensione
  allegati (PEC: 30 MB per messaggio), nessun errore interno mostrato all'utente.

### 2.5 Test
- Server IMAP finto con cartelle, messaggi HTML con script → script rimossi.
- Paginazione e ricerca.
- Invio con allegato + `APPEND` in Inviata.

---

## Ordine di lavoro proposto

1. Fase 1.1–1.3 (refactor import, anti-doppione, `.p7m`) — utile anche
   all'import manuale di oggi. Rilascio.
2. Fase 1.4–1.8 (ricezione automatica). Rilascio.
3. Fase 2.4 (password nel portachiavi) — prima di aggiungere altra posta.
4. Fase 2.1 (lettura), poi 2.2 (scrittura). Rilascio.

### 2.6 Archivio per anno
- Al cambio anno Ordeva propone di spostare i messaggi dell'anno precedente
  in una cartella `Archivio/<anno>` sul server (solo con IMAP `MOVE`:
  copia + cancellazione, se interrotta, lascerebbe doppioni).
- Solo su conferma dell'utente (cambia la casella anche per gli altri
  programmi), con riepilogo di quanti messaggi verranno spostati.
- Si può rifare a mano dalla pagina Casella PEC ("Archivia per anno").
- Il cursore di ricezione si basa su UID della sola INBOX: dopo lo spostamento
  non si rileggono i messaggi già importati (anti-doppione comunque attivo).

## Decisioni prese (23/11/2026)

1. **Solo PEC** per ora; la mail normale resta com'è.
2. **Import automatico diretto**: la fattura diventa subito un acquisto
   (stato `RICEVUTA`, come l'import manuale), senza carico di magazzino
   automatico, che resta un'azione esplicita come oggi.
3. **Prima lettura dall'inizio dell'anno corrente.**
4. **Archivio per anno** delle mail su conferma (§2.6).
5. **Conservazione a norma**: fuori da questo piano; l'archivio file è solo di
   comodo.
