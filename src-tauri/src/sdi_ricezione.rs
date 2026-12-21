//! Import delle fatture passive FatturaPA in acquisti, con anti-doppione.
//!
//! Lo usano l'import manuale (`/api/sdi-passive/import-xml`) e la ricezione
//! automatica dalla casella PEC (`sdi_pec`). Un file può essere:
//! - XML in chiaro o firmato `.p7m` (binario o base64);
//! - un lotto con più `FatturaElettronicaBody` → un acquisto per ognuno.
//!
//! Doppione: stesso `IdentificativoSdI` (dai metadati MT dello SdI) oppure
//! stesso fornitore + numero. Un doppione si salta, non è un errore.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use crate::web;

pub const LIMITE_FILE: usize = 5 * 1024 * 1024;
const MAX_RIGHE: usize = 5000;
const MAX_BODY: usize = 500;

/// Dati del file metadati SdI (`..._MT_001.xml`) che accompagna la fattura.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MetaSdi {
    pub identificativo: String,
    pub nome_file: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Importata {
    pub acquisto_id: i64,
    pub numero: String,
    pub fornitore_id: i64,
    pub rag_soc: String,
    pub righe: usize,
    pub abbinate: i64,
    pub imponibile: f64,
}

impl Importata {
    pub fn json(&self) -> Value {
        json!({
            "id": self.acquisto_id,
            "numero": self.numero,
            "fornitoreId": self.fornitore_id,
            "ragSoc": self.rag_soc,
            "righe": self.righe,
            "abbinate": self.abbinate,
            "imponibile": web::num((self.imponibile * 100.0).round() / 100.0),
        })
    }
}

#[derive(Debug, Default)]
pub struct EsitoImport {
    pub importate: Vec<Importata>,
    /// Acquisti già presenti (id), uno per ogni body doppione.
    pub doppioni: Vec<i64>,
}

#[derive(Debug)]
pub enum ErroreImport {
    /// Il file non è una fattura leggibile: errore dell'utente o del mittente.
    NonValido(String),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for ErroreImport {
    fn from(e: rusqlite::Error) -> Self {
        ErroreImport::Db(e)
    }
}

impl std::fmt::Display for ErroreImport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ErroreImport::NonValido(m) => f.write_str(m),
            ErroreImport::Db(_) => f.write_str("Errore del database durante l'import"),
        }
    }
}

// ── decodifica file ──────────────────────────────────────────────────────────

/// Data `AAAA-MM-GG` plausibile (il parser comune accetta anche il mese 13).
pub fn data_valida(s: &str) -> bool {
    s.len() == 10
        && web::parse_ymd(s).is_some_and(|(y, m, d)| (2000..=2100).contains(&y) && (1..=12).contains(&m) && (1..=31).contains(&d))
        // 31 febbraio & co.: andata e ritorno dal numero di giorni.
        && web::days_of(s).map(web::iso_of_days).as_deref() == Some(s)
}

/// Il nome indica un file firmato (`.p7m`, in qualunque maiuscolo).
pub fn e_firmato(nome: &str) -> bool {
    nome.trim().to_lowercase().ends_with(".p7m")
}

/// Da byte del file (XML o `.p7m`) a testo XML. Gestisce BOM e file dichiarati
/// ISO-8859-1 / non UTF-8 (capita con software datati).
pub fn decodifica(dati: &[u8], nome: &str) -> Result<String, String> {
    if dati.len() > LIMITE_FILE * 2 {
        return Err("File troppo grande".into());
    }
    let senza_bom_iniziale = dati.strip_prefix(b"\xef\xbb\xbf".as_slice()).unwrap_or(dati);
    let sembra_xml = senza_bom_iniziale.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'<');
    let grezzo = if e_firmato(nome) || !sembra_xml { crate::p7m::estrai(dati)? } else { dati.to_vec() };
    let senza_bom = grezzo.strip_prefix(b"\xef\xbb\xbf".as_slice()).unwrap_or(&grezzo);
    Ok(match std::str::from_utf8(senza_bom) {
        Ok(s) => s.to_string(),
        // Latin-1: ogni byte è il code point corrispondente.
        Err(_) => senza_bom.iter().map(|&b| b as char).collect(),
    })
}

// ── XML non fidato ───────────────────────────────────────────────────────────

/// Annidamento massimo accettato: FatturaPA arriva a ~8 livelli, le buste e le
/// notifiche SdI a meno. roxmltree analizza ricorsivamente: un file annidato
/// a migliaia di livelli esaurirebbe lo stack e chiuderebbe l'app intera.
const PROFONDITA_XML_MAX: usize = 64;
/// Nodi massimi: un file di 5 MB ne ha al più qualche centinaio di migliaia.
const NODI_XML_MAX: u32 = 1_000_000;

fn salta_fino(b: &[u8], da: usize, fine: &[u8]) -> Option<usize> {
    b.get(da..)?.windows(fine.len()).position(|w| w == fine).map(|p| da + p + fine.len())
}

/// Profondità massima degli elementi, senza costruire l'albero (iterativo).
/// Commenti, CDATA, istruzioni e dichiarazioni non contano.
fn profondita_xml(testo: &str) -> Option<usize> {
    let b = testo.as_bytes();
    let (mut i, mut prof, mut max) = (0usize, 0usize, 0usize);
    while let Some(off) = b.get(i..)?.iter().position(|&c| c == b'<') {
        i += off;
        let resto = &b[i..];
        if resto.starts_with(b"<!--") {
            i = salta_fino(b, i + 4, b"-->")?;
        } else if resto.starts_with(b"<![CDATA[") {
            i = salta_fino(b, i + 9, b"]]>")?;
        } else if resto.starts_with(b"<?") || resto.starts_with(b"<!") {
            i = salta_fino(b, i + 2, b">")?;
        } else if resto.starts_with(b"</") {
            prof = prof.saturating_sub(1);
            i = salta_fino(b, i + 2, b">")?;
        } else {
            // Fine del tag: '>' fuori dalle virgolette degli attributi.
            let mut j = i + 1;
            let mut virgolette: Option<u8> = None;
            loop {
                let c = *b.get(j)?;
                match (virgolette, c) {
                    (None, b'"' | b'\'') => virgolette = Some(c),
                    (Some(q), c) if c == q => virgolette = None,
                    (None, b'>') => break,
                    _ => {}
                }
                j += 1;
            }
            if b[j - 1] != b'/' {
                prof += 1;
                max = max.max(prof);
            }
            i = j + 1;
        }
    }
    Some(max)
}

/// Analizza XML che arriva da fuori (posta, file importati) con limiti di
/// annidamento e di nodi. DTD rifiutate (niente entità né riferimenti esterni).
pub fn xml_sicuro(testo: &str) -> Result<roxmltree::Document<'_>, String> {
    match profondita_xml(testo) {
        Some(p) if p <= PROFONDITA_XML_MAX => {}
        Some(_) => return Err("XML annidato oltre il consentito".into()),
        None => return Err("XML non valido".into()),
    }
    let opzioni = roxmltree::ParsingOptions { allow_dtd: false, nodes_limit: NODI_XML_MAX };
    roxmltree::Document::parse_with_options(testo, opzioni).map_err(|e| format!("XML non valido: {e}"))
}

/// Legge `IdentificativoSdI` e `NomeFile` dal file metadati MT.
pub fn leggi_metadati(xml: &str) -> Option<MetaSdi> {
    let doc = xml_sicuro(xml).ok()?;
    let testo = |nome: &str| {
        doc.descendants()
            .find(|n| n.is_element() && n.tag_name().name() == nome)
            .and_then(|n| n.text())
            .map(|t| t.trim().to_string())
            .unwrap_or_default()
    };
    let meta = MetaSdi { identificativo: testo("IdentificativoSdI"), nome_file: testo("NomeFile") };
    (!meta.identificativo.is_empty()).then_some(meta)
}

// ── lettura XML ──────────────────────────────────────────────────────────────

fn child<'a, 'input>(n: roxmltree::Node<'a, 'input>, name: &str) -> Option<roxmltree::Node<'a, 'input>> {
    n.children().find(|c| c.is_element() && c.tag_name().name() == name)
}

fn child_text(n: roxmltree::Node, name: &str) -> String {
    child(n, name).and_then(|c| c.text()).unwrap_or("").trim().to_string()
}

fn norm(s: &str) -> String {
    s.trim().to_lowercase()
}

/// parseFloat tollerante (numero in testa). "" / non numerico → None.
pub fn parse_f(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    t.parse::<f64>().ok().or_else(|| {
        let end = t.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == '+')).unwrap_or(t.len());
        t[..end].parse::<f64>().ok()
    })
}

#[derive(Debug, Default)]
struct Cedente {
    p_iva: String,
    id_paese: String,
    rag_soc: String,
    via: String,
    cap: String,
    comune: String,
    provincia: String,
    nazione: String,
}

fn leggi_cedente(root: roxmltree::Node) -> Cedente {
    let ced = child(root, "FatturaElettronicaHeader").and_then(|h| child(h, "CedentePrestatore"));
    let anag = ced.and_then(|c| child(c, "DatiAnagrafici"));
    let sede = ced.and_then(|c| child(c, "Sede"));
    let nomi = anag.and_then(|c| child(c, "Anagrafica"));
    let idfisc = anag.and_then(|c| child(c, "IdFiscaleIVA"));
    let t = |n: Option<roxmltree::Node>, k: &str| n.map(|n| child_text(n, k)).unwrap_or_default();
    let o_it = |v: String| if v.is_empty() { "IT".to_string() } else { v };
    let denom = t(nomi, "Denominazione");
    let rag_soc = if !denom.is_empty() {
        denom
    } else {
        let nc = format!("{} {}", t(nomi, "Nome"), t(nomi, "Cognome")).trim().to_string();
        if nc.is_empty() { "(senza nome)".to_string() } else { nc }
    };
    Cedente {
        p_iva: t(idfisc, "IdCodice"),
        id_paese: o_it(t(idfisc, "IdPaese")),
        rag_soc,
        via: t(sede, "Indirizzo"),
        cap: t(sede, "CAP"),
        comune: t(sede, "Comune"),
        provincia: t(sede, "Provincia"),
        nazione: o_it(t(sede, "Nazione")),
    }
}

fn trova_o_crea_fornitore(conn: &Connection, c: &Cedente) -> rusqlite::Result<i64> {
    if !c.p_iva.is_empty() {
        let id: Option<i64> = conn
            .query_row(
                "SELECT id FROM fornitori WHERE p_iva=? OR p_iva=? ORDER BY id LIMIT 1",
                params![c.p_iva, format!("{}{}", c.id_paese, c.p_iva)],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(id) = id {
            return Ok(id);
        }
    }
    // Per nome solo se la P.IVA non distingue: fattura senza P.IVA, oppure
    // fornitore registrato a mano senza P.IVA. Due "Rossi Srl" con P.IVA
    // diverse sono due fornitori.
    let id: Option<i64> = conn
        .query_row(
            "SELECT id FROM fornitori WHERE LOWER(TRIM(ragione_sociale))=?1 AND (?2='' OR COALESCE(TRIM(p_iva),'')='') ORDER BY id LIMIT 1",
            params![c.rag_soc.to_lowercase().trim(), c.p_iva],
            |r| r.get(0),
        )
        .optional()?;
    // L'anagrafica esistente non si tocca: la fattura non è una fonte fidata
    // per i dati del fornitore.
    if let Some(id) = id {
        return Ok(id);
    }
    conn.execute(
        "INSERT INTO fornitori (ragione_sociale, p_iva, via, cap, citta, provincia, stato, estero) VALUES (?,?,?,?,?,?,?,?)",
        params![c.rag_soc, c.p_iva, c.via, c.cap, c.comune, c.provincia, c.nazione, i64::from(c.id_paese != "IT")],
    )?;
    Ok(conn.last_insert_rowid())
}

fn alias_fornitore(conn: &Connection, fornitore_id: i64) -> rusqlite::Result<HashMap<String, i64>> {
    let mut stmt = conn.prepare("SELECT prodotto_id, codice_norm FROM fornitore_codice_alias WHERE fornitore_id=?")?;
    let rows = stmt.query_map(params![fornitore_id], |r| Ok((r.get::<_, String>(1)?, r.get::<_, i64>(0)?)))?;
    rows.collect()
}

fn millis() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

// ── import ───────────────────────────────────────────────────────────────────

/// Origine dell'acquisto, salvata in `acquisti.origine`.
pub const ORIGINE_MANUALE: &str = "XML";
pub const ORIGINE_PEC: &str = "PEC";

/// Importa una fattura passiva (anche lotto). Tutto in una transazione: o
/// entrano tutti i body nuovi o nessuno.
pub fn importa(conn: &mut Connection, xml: &str, meta: Option<&MetaSdi>, origine: &str) -> Result<EsitoImport, ErroreImport> {
    if xml.trim().is_empty() {
        return Err(ErroreImport::NonValido("XML mancante".into()));
    }
    if xml.len() > LIMITE_FILE {
        return Err(ErroreImport::NonValido("XML troppo grande (max 5 MB)".into()));
    }
    let doc = xml_sicuro(xml).map_err(ErroreImport::NonValido)?;
    let root = doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name() == "FatturaElettronica")
        .ok_or_else(|| ErroreImport::NonValido("Non sembra un XML FatturaPA".into()))?;
    let bodies: Vec<_> = root.children().filter(|c| c.is_element() && c.tag_name().name() == "FatturaElettronicaBody").collect();
    if bodies.is_empty() {
        return Err(ErroreImport::NonValido("Fattura senza corpo (FatturaElettronicaBody)".into()));
    }
    if bodies.len() > MAX_BODY {
        return Err(ErroreImport::NonValido("Troppi documenti nel lotto".into()));
    }

    let ident = meta.map(|m| m.identificativo.trim()).filter(|s| !s.is_empty());
    if let Some(ident) = ident {
        let mut stmt = conn.prepare("SELECT id FROM acquisti WHERE sdi_identificativo=?1 ORDER BY id")?;
        let gia: Vec<i64> = stmt.query_map([ident], |r| r.get(0))?.collect::<Result<_, _>>()?;
        if !gia.is_empty() {
            return Ok(EsitoImport { importate: vec![], doppioni: gia });
        }
    }

    let cedente = leggi_cedente(root);
    let tx = conn.transaction()?;
    let fornitore_id = trova_o_crea_fornitore(&tx, &cedente)?;
    let alias = alias_fornitore(&tx, fornitore_id)?;
    let mut esito = EsitoImport::default();
    for (indice, body) in bodies.into_iter().enumerate() {
        let gen = child(body, "DatiGenerali").and_then(|g| child(g, "DatiGeneraliDocumento"));
        let numero = gen.map(|g| child_text(g, "Numero")).filter(|s| !s.is_empty());
        let data = gen.map(|g| child_text(g, "Data")).filter(|s| !s.is_empty()).unwrap_or_else(web::oggi);
        let numero = match numero {
            Some(n) => n,
            None => format!("IMPORT-{}-{}", millis(), indice + 1),
        };
        let tipo = gen.map(|g| child_text(g, "TipoDocumento")).unwrap_or_default();
        if let Some(id) = doppione(&tx, &numero, &data, &tipo, fornitore_id, ident)? {
            esito.doppioni.push(id);
            continue;
        }
        let doc = Documento { numero: &numero, data: &data, tipo: &tipo };
        esito.importate.push(inserisci_body(&tx, body, &doc, fornitore_id, &cedente.rag_soc, &alias, meta, origine)?);
    }
    tx.commit()?;
    Ok(esito)
}

/// Note di credito e di debito ricevute (TD04, TD08): le prime vanno in negativo.
fn e_nota_credito(tipo: &str) -> bool {
    matches!(tipo.trim(), "TD04" | "TD08")
}

/// Stesso documento già registrato? La numerazione riparte ogni anno e le
/// note di credito hanno spesso una serie a parte: conta fornitore + numero +
/// anno + tipo (vuoto = acquisto inserito a mano, vale per tutti). Con due
/// identificativi SdI diversi sono per forza due documenti diversi.
fn doppione(tx: &Connection, numero: &str, data: &str, tipo: &str, fornitore_id: i64, ident: Option<&str>) -> rusqlite::Result<Option<i64>> {
    let mut stmt = tx.prepare(
        "SELECT id, COALESCE(sdi_identificativo,'') FROM acquisti \
         WHERE COALESCE(NULLIF(numero_fornitore,''), numero)=?1 AND fornitore_id=?2 AND substr(data_emissione,1,4)=substr(?3,1,4) \
           AND (COALESCE(tipo_documento,'')='' OR ?4='' OR tipo_documento=?4) ORDER BY id",
    )?;
    let righe: Vec<(i64, String)> = stmt.query_map(params![numero, fornitore_id, data, tipo], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    Ok(righe
        .into_iter()
        .find(|(_, altro)| match ident {
            Some(i) => altro.is_empty() || altro == i,
            None => true,
        })
        .map(|(id, _)| id))
}

struct Documento<'a> {
    numero: &'a str,
    data: &'a str,
    tipo: &'a str,
}

#[allow(clippy::too_many_arguments)]
fn inserisci_body(
    tx: &Connection,
    body: roxmltree::Node,
    doc: &Documento,
    fornitore_id: i64,
    rag_soc: &str,
    alias: &HashMap<String, i64>,
    meta: Option<&MetaSdi>,
    origine: &str,
) -> Result<Importata, ErroreImport> {
    let linee: Vec<roxmltree::Node> = child(body, "DatiBeniServizi")
        .map(|d| d.children().filter(|c| c.is_element() && c.tag_name().name() == "DettaglioLinee").collect())
        .unwrap_or_default();
    if linee.len() > MAX_RIGHE {
        return Err(ErroreImport::NonValido("Troppe righe nel documento".into()));
    }
    let credito = e_nota_credito(doc.tipo);
    let base = if origine == ORIGINE_PEC { "Ricevuta via PEC dallo SdI (FatturaPA passiva)" } else { "Importato da XML FatturaPA passiva" };
    let nota = if credito { format!("Nota di credito ({}) — {base}", doc.tipo) } else { base.to_string() };
    // `numero` è la numerazione interna degli acquisti (unica): il numero del
    // fornitore va in `numero_fornitore`, altrimenti due fornitori con la
    // loro fattura "1" si scontrerebbero.
    let interno = crate::numerazione::get_next_numero(tx, "acquisti", "acquisti", 0)?;
    tx.execute(
        "INSERT INTO acquisti (numero, numero_fornitore, data_emissione, fornitore_id, note, stato, sdi_identificativo, sdi_nome_file, origine, tipo_documento, pec_vista) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        params![
            interno,
            doc.numero,
            doc.data,
            fornitore_id,
            nota,
            "RICEVUTA",
            meta.map(|m| m.identificativo.as_str()).unwrap_or(""),
            meta.map(|m| m.nome_file.as_str()).unwrap_or(""),
            origine,
            doc.tipo,
            // Solo quelle arrivate da sole dalla PEC sono "nuove" da segnalare.
            i64::from(origine != ORIGINE_PEC)
        ],
    )?;
    let acquisto_id = tx.last_insert_rowid();
    let mut imponibile = 0.0f64;
    let mut abbinate = 0i64;
    for l in &linee {
        let q = parse_f(&child_text(*l, "Quantita")).filter(|v| *v != 0.0 && !v.is_nan()).unwrap_or(1.0);
        // Nota di credito: importi in negativo, così riduce il dovuto al fornitore.
        let pu = parse_f(&child_text(*l, "PrezzoUnitario")).map(|v| if credito { -v.abs() } else { v }).unwrap_or(0.0);
        let aliq = parse_f(&child_text(*l, "AliquotaIVA")).unwrap_or(0.0);
        let descr = child_text(*l, "Descrizione");
        let codice = child(*l, "CodiceArticolo").map(|c| child_text(c, "CodiceValore")).unwrap_or_default();
        let chiave = norm(if codice.is_empty() { &descr } else { &codice });
        let prodotto_id = if chiave.is_empty() { None } else { alias.get(&chiave).copied() };
        abbinate += i64::from(prodotto_id.is_some());
        tx.execute(
            "INSERT INTO acquisti_righe (acquisto_id, descrizione, quantita, prezzo, iva, unita_misura, prodotto_id, codice_prodotto) VALUES (?,?,?,?,?,?,?,?)",
            params![acquisto_id, descr, q, pu, aliq, child_text(*l, "UnitaMisura"), prodotto_id, codice],
        )?;
        imponibile += q * pu;
    }
    Ok(Importata {
        acquisto_id,
        numero: doc.numero.to_string(),
        fornitore_id,
        rag_soc: rag_soc.to_string(),
        righe: linee.len(),
        abbinate,
        imponibile,
    })
}

// ── ricezione dalla casella PEC ──────────────────────────────────────────────

/// Allegato fattura letto dalla casella PEC.
#[derive(Debug, Clone)]
pub struct FileRicevuto {
    pub uid: u32,
    pub nome: String,
    pub dati: Vec<u8>,
}

fn base_nome(n: &str) -> String {
    let l = n.trim().to_lowercase();
    let l = l.strip_suffix(".p7m").unwrap_or(&l).to_string();
    l.strip_suffix(".xml").unwrap_or(&l).to_string()
}

/// Metadati del giro, indicizzati per nome base della fattura: per `NomeFile`
/// dentro l'MT e, in mancanza, per nome (`X_MT_001.xml` → `X`). Ogni MT si
/// legge una volta sola.
fn indice_metadati(metadati: &[(String, String)]) -> HashMap<String, (MetaSdi, String)> {
    let mut out = HashMap::new();
    for (nome_mt, xml) in metadati {
        let Some(meta) = leggi_metadati(xml) else { continue };
        let per_nome = base_nome(nome_mt).split("_mt_").next().unwrap_or_default().to_string();
        let per_contenuto = (!meta.nome_file.is_empty()).then(|| base_nome(&meta.nome_file));
        for chiave in per_contenuto.into_iter().chain(std::iter::once(per_nome)) {
            out.entry(chiave).or_insert_with(|| (meta.clone(), xml.clone()));
        }
    }
    out
}

fn segna(conn: &Connection, id: i64, esito: &str, errore: &str, acquisto: Option<i64>) {
    if let Err(e) = conn.execute(
        "UPDATE sdi_file_ricevuti SET esito=?2, errore=?3, acquisto_id=?4 WHERE id=?1",
        params![id, esito, errore, acquisto],
    ) {
        tracing::warn!("[sdi-ricezione] stato file {id} non aggiornato: {e}");
    }
}

/// Importa un file già archiviato in `sdi_file_ricevuti` e ne aggiorna l'esito.
pub fn importa_archiviato(conn: &mut Connection, id: i64) -> Result<EsitoImport, ErroreImport> {
    let (nome, dati, metadati): (String, Vec<u8>, String) = conn.query_row(
        "SELECT nome_file, contenuto, COALESCE(metadati,'') FROM sdi_file_ricevuti WHERE id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let meta = leggi_metadati(&metadati);
    let esito = decodifica(&dati, &nome)
        .map_err(ErroreImport::NonValido)
        .and_then(|xml| importa(conn, &xml, meta.as_ref(), ORIGINE_PEC));
    match &esito {
        Ok(e) if !e.importate.is_empty() => segna(conn, id, "IMPORTATA", "", Some(e.importate[0].acquisto_id)),
        Ok(e) => segna(conn, id, "DOPPIONE", "", e.doppioni.first().copied()),
        Err(err) => segna(conn, id, "ERRORE", &err.to_string(), None),
    }
    esito
}

/// Esito dell'archiviazione + import di un giro.
#[derive(Debug, Default)]
pub struct Ricevuti {
    pub importate: Vec<Value>,
    pub doppioni: usize,
    pub errori: Vec<Value>,
    /// Primo messaggio con un file che non si è potuto archiviare: va riletto.
    pub primo_uid_non_archiviato: Option<u32>,
}

/// Archivia i file ricevuti e li importa. Un file già importato (o doppione)
/// si salta; uno in errore o non ancora importato prende il contenuto nuovo
/// (una copia rotta o senza metadati non resta per sempre) e si ritenta.
pub fn registra_ricevuti(conn: &mut Connection, files: &[FileRicevuto], metadati: &[(String, String)]) -> Ricevuti {
    let indice = indice_metadati(metadati);
    let mut out = Ricevuti::default();
    for f in files {
        let meta = indice.get(&base_nome(&f.nome));
        let ident = meta.map(|(m, _)| m.identificativo.as_str()).unwrap_or("");
        let xml_mt = meta.map(|(_, x)| x.as_str()).unwrap_or("");
        let archiviato: rusqlite::Result<(i64, String)> = conn
            .execute(
                "INSERT INTO sdi_file_ricevuti (nome_file, sdi_identificativo, contenuto, metadati, imap_uid) VALUES (?1,?2,?3,?4,?5) \
                 ON CONFLICT(nome_file) DO UPDATE SET contenuto=excluded.contenuto, imap_uid=excluded.imap_uid, \
                   metadati=CASE WHEN excluded.metadati<>'' THEN excluded.metadati ELSE metadati END, \
                   sdi_identificativo=CASE WHEN excluded.sdi_identificativo<>'' THEN excluded.sdi_identificativo ELSE sdi_identificativo END \
                 WHERE esito IN ('ERRORE','DA_IMPORTARE')",
                params![f.nome, ident, f.dati, xml_mt, f.uid],
            )
            .and_then(|_| {
                conn.query_row("SELECT id, esito FROM sdi_file_ricevuti WHERE nome_file=?1", [&f.nome], |r| Ok((r.get(0)?, r.get(1)?)))
            });
        let (id, stato) = match archiviato {
            Ok(v) => v,
            Err(e) => {
                tracing::warn!("[sdi-ricezione] {} non archiviato: {e}", f.nome);
                out.errori.push(json!({ "nome": f.nome, "errore": "Archiviazione non riuscita: verrà ritentata" }));
                out.primo_uid_non_archiviato = Some(out.primo_uid_non_archiviato.map_or(f.uid, |u| u.min(f.uid)));
                continue;
            }
        };
        if stato == "IMPORTATA" || stato == "DOPPIONE" {
            continue;
        }
        match importa_archiviato(conn, id) {
            Ok(e) => {
                out.doppioni += e.doppioni.len();
                out.importate.extend(e.importate.iter().map(Importata::json));
            }
            Err(e) => {
                tracing::warn!("[sdi-ricezione] {} non importata: {e:?}", f.nome);
                out.errori.push(json!({ "nome": f.nome, "errore": e.to_string() }));
            }
        }
    }
    out
}

/// Avvisi per la dashboard e la barra: fatture arrivate dalla PEC non ancora
/// viste e file PEC che non è stato possibile importare.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Avvisi {
    pub nuove: i64,
    pub errori: i64,
}

pub fn conta_avvisi(conn: &Connection) -> Avvisi {
    let conta = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
    Avvisi {
        nuove: conta("SELECT COUNT(*) FROM acquisti WHERE pec_vista = 0"),
        errori: conta("SELECT COUNT(*) FROM sdi_file_ricevuti WHERE esito = 'ERRORE'"),
    }
}

/// L'utente ha aperto le fatture ricevute: diventano viste quelle fino
/// all'ultima mostrata. Una arrivata nel frattempo (id più alto) resta nuova.
pub fn segna_viste(conn: &Connection, fino_a_id: i64) -> rusqlite::Result<usize> {
    conn.execute("UPDATE acquisti SET pec_vista = 1 WHERE pec_vista = 0 AND id <= ?1", [fino_a_id])
}

/// File che non si potrà importare (versione non gestita, firma rotta...):
/// l'utente lo mette da parte e smette di essere segnalato.
pub fn ignora_file(conn: &Connection, id: i64) -> rusqlite::Result<usize> {
    conn.execute("UPDATE sdi_file_ricevuti SET esito = 'IGNORATO' WHERE id = ?1 AND esito = 'ERRORE'", [id])
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../tests/fixtures/p7m/fattura.xml");

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema/tenant.sql")).unwrap();
        c
    }

    fn conta(c: &Connection, sql: &str) -> i64 {
        c.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn importa_fornitore_righe_e_metadati() {
        let mut c = db();
        let meta = MetaSdi { identificativo: "987654321".into(), nome_file: "IT09876543210_00042.xml".into() };
        let e = importa(&mut c, FIXTURE, Some(&meta), ORIGINE_PEC).unwrap();
        assert_eq!(e.importate.len(), 1);
        let i = &e.importate[0];
        assert_eq!((i.numero.as_str(), i.righe, i.rag_soc.as_str()), ("FB/118", 2, "Forniture Bianchi Srl"));
        assert!((i.imponibile - 20.0).abs() < 1e-9, "{}", i.imponibile);
        let (ident, origine, data): (String, String, String) = c
            .query_row("SELECT sdi_identificativo, origine, data_emissione FROM acquisti WHERE id=?1", [i.acquisto_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap();
        assert_eq!((ident.as_str(), origine.as_str(), data.as_str()), ("987654321", "PEC", "2026-11-10"));
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM fornitori WHERE p_iva='09876543210'"), 1);
    }

    #[test]
    fn avvisi_pec_contano_solo_le_nuove_arrivate_dalla_pec() {
        let mut c = db();
        assert_eq!(conta_avvisi(&c), Avvisi { nuove: 0, errori: 0 });
        // Import manuale: l'utente l'ha appena caricata, non è una novità.
        importa(&mut c, FIXTURE, None, ORIGINE_MANUALE).unwrap();
        assert_eq!(conta_avvisi(&c).nuove, 0);
        // Arrivata dalla PEC: nuova finché non si apre la pagina.
        let altra = FIXTURE.replace("FB/118", "FB/200");
        let meta = MetaSdi { identificativo: "555".into(), nome_file: "IT1_00001.xml".into() };
        importa(&mut c, &altra, Some(&meta), ORIGINE_PEC).unwrap();
        assert_eq!(conta_avvisi(&c).nuove, 1);
        // File PEC rimasto in errore: avviso a parte.
        c.execute(
            "INSERT INTO sdi_file_ricevuti (nome_file, contenuto, esito, errore) VALUES ('IT1_00002.xml.p7m', X'00', 'ERRORE', 'illeggibile')",
            [],
        )
        .unwrap();
        assert_eq!(conta_avvisi(&c), Avvisi { nuove: 1, errori: 1 });
        // Una seconda arriva mentre la pagina era già caricata (id più alto
        // dell'ultima mostrata): non va segnata come vista.
        let mostrata: i64 = c.query_row("SELECT MAX(id) FROM acquisti", [], |r| r.get(0)).unwrap();
        let terza = FIXTURE.replace("FB/118", "FB/201");
        let meta3 = MetaSdi { identificativo: "556".into(), nome_file: "IT1_00003.xml".into() };
        importa(&mut c, &terza, Some(&meta3), ORIGINE_PEC).unwrap();
        assert_eq!(conta_avvisi(&c).nuove, 2);
        // Aperta la pagina: viste fino all'ultima mostrata, gli errori restano.
        assert_eq!(segna_viste(&c, mostrata).unwrap(), 1);
        assert_eq!(conta_avvisi(&c), Avvisi { nuove: 1, errori: 1 });
        // File che non si importerà mai: ignorato, non è più segnalato.
        let id_err: i64 = c.query_row("SELECT id FROM sdi_file_ricevuti WHERE esito='ERRORE'", [], |r| r.get(0)).unwrap();
        assert_eq!(ignora_file(&c, id_err).unwrap(), 1);
        assert_eq!(conta_avvisi(&c), Avvisi { nuove: 1, errori: 0 });
        assert_eq!(ignora_file(&c, id_err).unwrap(), 0);
    }

    #[test]
    fn la_stessa_fattura_non_entra_due_volte() {
        let mut c = db();
        let meta = MetaSdi { identificativo: "111".into(), nome_file: "a.xml".into() };
        let primo = importa(&mut c, FIXTURE, Some(&meta), ORIGINE_PEC).unwrap();
        // Stesso identificativo SdI (stesso messaggio letto due volte).
        let e = importa(&mut c, FIXTURE, Some(&meta), ORIGINE_PEC).unwrap();
        assert!(e.importate.is_empty());
        assert_eq!(e.doppioni, vec![primo.importate[0].acquisto_id]);
        // Senza metadati (import manuale della stessa fattura): fornitore + numero.
        let e = importa(&mut c, FIXTURE, None, ORIGINE_MANUALE).unwrap();
        assert!(e.importate.is_empty());
        assert_eq!(e.doppioni.len(), 1);
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM acquisti"), 1);
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM fornitori"), 1);
    }

    #[test]
    fn un_lotto_diventa_un_acquisto_per_documento() {
        let mut c = db();
        let body = FIXTURE.split("<FatturaElettronicaBody>").nth(1).unwrap().split("</FatturaElettronicaBody>").next().unwrap();
        let secondo = body.replace("FB/118", "FB/119");
        let lotto = FIXTURE.replace(
            "</FatturaElettronicaBody>",
            &format!("</FatturaElettronicaBody><FatturaElettronicaBody>{secondo}</FatturaElettronicaBody>"),
        );
        let e = importa(&mut c, &lotto, None, ORIGINE_MANUALE).unwrap();
        let numeri: Vec<_> = e.importate.iter().map(|i| i.numero.as_str()).collect();
        assert_eq!(numeri, vec!["FB/118", "FB/119"]);
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM acquisti_righe"), 4);
    }

    #[test]
    fn decodifica_p7m_bom_e_latin1() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/p7m");
        let p7m = std::fs::read(dir.join("fattura_ber.xml.p7m")).unwrap();
        assert_eq!(decodifica(&p7m, "IT09876543210_00042.xml.p7m").unwrap(), FIXTURE);
        // Firmato ma con nome senza .p7m: riconosciuto dal contenuto.
        assert_eq!(decodifica(&p7m, "fattura.xml").unwrap(), FIXTURE);
        let con_bom = [b"\xef\xbb\xbf".as_slice(), FIXTURE.as_bytes()].concat();
        assert_eq!(decodifica(&con_bom, "x.xml").unwrap(), FIXTURE);
        let bom_e_a_capo = [b"\xef\xbb\xbf\r\n".as_slice(), FIXTURE.as_bytes()].concat();
        assert!(decodifica(&bom_e_a_capo, "x.xml").unwrap().contains("FB/118"));
        let latin1 = b"<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><a>Societ\xe0</a>";
        assert!(decodifica(latin1, "x.xml").unwrap().contains("Società"));
    }

    #[test]
    fn stesso_numero_l_anno_dopo_e_una_fattura_nuova() {
        let mut c = db();
        let m1 = MetaSdi { identificativo: "1".into(), nome_file: "a.xml".into() };
        importa(&mut c, FIXTURE, Some(&m1), ORIGINE_PEC).unwrap();
        let anno_dopo = FIXTURE.replace("2026-11-10", "2027-11-10");
        let m2 = MetaSdi { identificativo: "2".into(), nome_file: "b.xml".into() };
        let e = importa(&mut c, &anno_dopo, Some(&m2), ORIGINE_PEC).unwrap();
        assert_eq!(e.importate.len(), 1, "{e:?}");
        // Stesso anno ma identificativo SdI diverso: due documenti diversi.
        let m3 = MetaSdi { identificativo: "3".into(), nome_file: "c.xml".into() };
        assert_eq!(importa(&mut c, FIXTURE, Some(&m3), ORIGINE_PEC).unwrap().importate.len(), 1);
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM acquisti"), 3);
    }

    #[test]
    fn nota_di_credito_in_negativo_e_serie_separata() {
        let mut c = db();
        importa(&mut c, FIXTURE, None, ORIGINE_MANUALE).unwrap();
        let nc = FIXTURE.replace("<TipoDocumento>TD01</TipoDocumento>", "<TipoDocumento>TD04</TipoDocumento>");
        let e = importa(&mut c, &nc, None, ORIGINE_MANUALE).unwrap();
        assert_eq!(e.importate.len(), 1, "stesso numero ma è una nota di credito: {e:?}");
        assert!((e.importate[0].imponibile + 20.0).abs() < 1e-9, "{}", e.importate[0].imponibile);
        let tipo: String = c.query_row("SELECT tipo_documento FROM acquisti WHERE id=?1", [e.importate[0].acquisto_id], |r| r.get(0)).unwrap();
        assert_eq!(tipo, "TD04");
    }

    #[test]
    fn omonimi_con_partita_iva_diversa_sono_fornitori_diversi() {
        let mut c = db();
        c.execute_batch(
            "INSERT INTO fornitori (id, ragione_sociale, p_iva) VALUES (50,'Forniture Bianchi Srl','11111111111');
             INSERT INTO acquisti (numero, data_emissione, fornitore_id) VALUES ('FB/118','2026-01-05',50);",
        )
        .unwrap();
        let e = importa(&mut c, FIXTURE, None, ORIGINE_MANUALE).unwrap();
        assert_eq!(e.importate.len(), 1, "{e:?}");
        assert_ne!(e.importate[0].fornitore_id, 50);
        // Fornitore inserito a mano senza P.IVA: è lui, ma la sua anagrafica
        // non cambia per una fattura importata.
        let mut c = db();
        c.execute("INSERT INTO fornitori (id, ragione_sociale) VALUES (60,'Forniture Bianchi Srl')", []).unwrap();
        let e = importa(&mut c, FIXTURE, None, ORIGINE_MANUALE).unwrap();
        assert_eq!(e.importate[0].fornitore_id, 60);
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM fornitori WHERE id=60 AND COALESCE(p_iva,'')=''"), 1);
    }

    #[test]
    fn una_copia_buona_sostituisce_quella_rotta_in_archivio() {
        let mut c = db();
        let nome = "IT09876543210_00042.xml".to_string();
        let rotto = vec![FileRicevuto { uid: 1, nome: nome.clone(), dati: b"rotto".to_vec() }];
        assert_eq!(registra_ricevuti(&mut c, &rotto, &[]).errori.len(), 1);
        let buono = vec![FileRicevuto { uid: 9, nome, dati: FIXTURE.as_bytes().to_vec() }];
        let r = registra_ricevuti(&mut c, &buono, &[]);
        assert_eq!(r.importate.len(), 1, "{r:?}");
        assert_eq!(conta(&c, "SELECT COUNT(*) FROM sdi_file_ricevuti WHERE esito='IMPORTATA'"), 1);
    }

    /// Un file annidato a migliaia di livelli non deve far crollare l'app
    /// (stack esaurito = processo chiuso, non un errore recuperabile).
    #[test]
    fn xml_troppo_annidato_rifiutato_senza_crash() {
        let profondo = format!("{}{}", "<a>".repeat(200_000), "</a>".repeat(200_000));
        assert!(xml_sicuro(&profondo).is_err());
        let mut c = db();
        assert!(matches!(importa(&mut c, &profondo, None, ORIGINE_MANUALE), Err(ErroreImport::NonValido(_))));
        assert_eq!(leggi_metadati(&profondo), None);
        // Annidamento non chiuso, commenti, CDATA e attributi con '>' contati bene.
        assert!(xml_sicuro(&"<a>".repeat(100)).is_err());
        assert_eq!(profondita_xml(r#"<?xml version="1.0"?><!-- <x><x> --><a b="1>2"><c/><![CDATA[<y><y>]]></a>"#), Some(1));
        assert!(xml_sicuro(FIXTURE).is_ok());
    }

    #[test]
    fn date_di_partenza() {
        assert!(data_valida("2026-01-01"));
        assert!(!data_valida("2026-13-40"));
        assert!(!data_valida("2026-02-31"));
        assert!(!data_valida("2026-1-1"));
        assert!(!data_valida(""));
    }

    #[test]
    fn metadati_sdi() {
        let mt = r#"<?xml version="1.0"?><ns3:FileMetadati xmlns:ns3="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fattura/messaggi/v1.0" versione="1.0">
            <IdentificativoSdI>4455667788</IdentificativoSdI><NomeFile>IT09876543210_00042.xml.p7m</NomeFile>
            <CodiceDestinatario>0000000</CodiceDestinatario><Formato>FPR12</Formato><TentativiInvio>1</TentativiInvio>
            <MessageId>abc</MessageId></ns3:FileMetadati>"#;
        assert_eq!(
            leggi_metadati(mt),
            Some(MetaSdi { identificativo: "4455667788".into(), nome_file: "IT09876543210_00042.xml.p7m".into() })
        );
        assert_eq!(leggi_metadati("<x/>"), None);
    }

    #[test]
    fn file_non_fattura_rifiutato() {
        let mut c = db();
        assert!(matches!(importa(&mut c, "<a/>", None, ORIGINE_MANUALE), Err(ErroreImport::NonValido(_))));
        assert!(matches!(importa(&mut c, "non xml", None, ORIGINE_MANUALE), Err(ErroreImport::NonValido(_))));
    }
}
