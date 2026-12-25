//! /api/ddt — documenti di trasporto (cliente/reso fornitore) con scarico scorte,
//! conversione in fattura e stampa. Parità con routes/ddt.js.

use axum::{
    extract::{Path, State},
    routing::get,
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};

use crate::audit::audit;
use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::numerazione::get_next_numero;
use crate::stock::{applica_righe_stock, check_riordino, StockCtx};
use crate::web::{num, oggi, opt_num, raw_opt, str_def, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/non-fatturati", get(non_fatturati))
        .route("/conto-vendita", get(conto_vendita))
        .route("/:id", get(detail).put(update).delete(remove))
        .route("/:id/print", get(print))
        .route("/:id/to-fattura", axum::routing::post(to_fattura))
        .route("/:id/stato", axum::routing::patch(patch_stato))
}

// La fattura collegata al DDT sta in due posti: la colonna storica `fatture.ddt_id`
// (un DDT solo, da quando il legame era 1:1) e la tabella `fatture_ddt`, usata dalla
// fatturazione differita che mette più DDT in una fattura sola. Guardando solo la
// prima, di tre DDT fatturati insieme ne risultava fatturato uno: gli altri due
// sembravano ancora da fatturare. Le sottoquery (non JOIN) non moltiplicano le righe.
const SELECT_LIST: &str = "SELECT d.*, c.ragione_sociale as cliente_nome, fo.ragione_sociale as fornitore_nome, \
    COALESCE(f.id, (SELECT fd.fattura_id FROM fatture_ddt fd WHERE fd.ddt_id = d.id LIMIT 1)) as fattura_id, \
    COALESCE(f.numero, (SELECT fx.numero FROM fatture_ddt fd2 JOIN fatture fx ON fx.id = fd2.fattura_id \
                        WHERE fd2.ddt_id = d.id LIMIT 1)) as fattura_numero \
    FROM ddt d LEFT JOIN clienti c ON d.cliente_id = c.id \
    LEFT JOIN fornitori fo ON d.fornitore_id = fo.id LEFT JOIN fatture f ON f.ddt_id = d.id";

// Il dettaglio (come Node) NON fa la JOIN su fatture: fatturaId/Numero restano null.
const SELECT_DETAIL: &str = "SELECT d.*, c.ragione_sociale as cliente_nome, fo.ragione_sociale as fornitore_nome \
    FROM ddt d LEFT JOIN clienti c ON d.cliente_id = c.id LEFT JOIN fornitori fo ON d.fornitore_id = fo.id";

async fn list(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(&format!("{SELECT_LIST} ORDER BY d.data_emissione DESC"))?;
    let rows = stmt.query_map([], |r| to_dto(&conn, r))?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn non_fatturati(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT d.*, c.ragione_sociale as cliente_nome, c.tipo_pagamento_id as cliente_tipo_pagamento_id \
         FROM ddt d LEFT JOIN clienti c ON d.cliente_id = c.id \
         WHERE d.stato != 'ANNULLATO' AND COALESCE(d.tipo,'CLIENTE') = 'CLIENTE' \
           AND NOT EXISTS (SELECT 1 FROM fatture f WHERE f.ddt_id = d.id) \
           AND NOT EXISTS (SELECT 1 FROM fatture_ddt fd WHERE fd.ddt_id = d.id) \
         ORDER BY d.cliente_id, d.data_emissione",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let mut dto = to_dto(&conn, r)?;
            dto["clienteTipoPagamentoId"] = json!(r.get::<_, Option<i64>>("cliente_tipo_pagamento_id")?);
            Ok(dto)
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

/// Causali con cui la merce esce dal magazzino ma resta del mittente finché il
/// cliente non la vende (conto vendita) o non decide se tenerla (conto visione).
const CAUSALI_CONTO_VENDITA: &str = "'C/Conto vendita','C/Conto visione'";

/// Stessa merce in documenti diversi: lo stesso prodotto (e variante) se la riga
/// viene dal catalogo, altrimenti la descrizione, senza maiuscole né spazi in più.
const CHIAVE_RIGA: &str = "CASE WHEN r.prodotto_id IS NOT NULL \
    THEN 'p' || r.prodotto_id || '-' || COALESCE(r.variante_id, 0) \
    ELSE 'd' || lower(trim(COALESCE(r.descrizione, ''))) END";

#[derive(Default)]
struct VoceContoVendita {
    cliente_id: i64,
    cliente_nome: String,
    prodotto_id: Option<i64>,
    codice: String,
    descrizione: String,
    variante: String,
    unita_misura: String,
    uscita: f64,
    fatturata: f64,
    rientrata: f64,
    valore_uscito: f64,
    prima_data: String,
    ddt: Vec<Value>,
}

/// GET /api/ddt/conto-vendita — la merce che è dai clienti in conto vendita (o
/// conto visione) e non è ancora tornata indietro né stata fatturata, per
/// cliente e prodotto. Per ogni coppia:
///   fuori = uscita con i DDT in conto vendita
///         − fatturata nelle fatture che nascono da quei DDT
///         − rientrata con i DDT di reso dello stesso cliente.
/// Restano fuori le righe-nota e i documenti annullati; le coppie già chiuse
/// (fuori a zero) non si elencano.
async fn conto_vendita(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let voci = calcola_conto_vendita(&conn)?;
    Ok(Json(Value::Array(voci)))
}

fn calcola_conto_vendita(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    use std::collections::HashMap;
    let mut voci: HashMap<(i64, String), VoceContoVendita> = HashMap::new();
    let cv = format!(
        "SELECT id FROM ddt WHERE COALESCE(tipo,'CLIENTE')='CLIENTE' AND stato != 'ANNULLATO' \
         AND causale IN ({CAUSALI_CONTO_VENDITA})"
    );

    // Uscite: le righe dei DDT in conto vendita.
    let mut stmt = conn.prepare(&format!(
        "SELECT d.id AS ddt_id, d.numero, d.data_emissione, d.cliente_id, c.ragione_sociale, \
                r.prodotto_id, COALESCE(NULLIF(r.codice_prodotto,''), p.codice) AS codice, \
                r.descrizione, r.variante_taglia, r.variante_colore, r.unita_misura, \
                r.quantita, r.prezzo, r.sconto, {CHIAVE_RIGA} AS chiave \
         FROM ddt_righe r JOIN ddt d ON d.id = r.ddt_id \
         LEFT JOIN clienti c ON c.id = d.cliente_id LEFT JOIN prodotti p ON p.id = r.prodotto_id \
         WHERE d.id IN ({cv}) AND d.cliente_id IS NOT NULL AND COALESCE(r.tipo,'PRODOTTO') != 'NOTA' \
         ORDER BY d.data_emissione, d.id"
    ))?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let cliente_id: i64 = r.get("cliente_id")?;
        let chiave: String = r.get("chiave")?;
        let q = r.get::<_, Option<f64>>("quantita")?.unwrap_or(0.0);
        let prezzo = r.get::<_, Option<f64>>("prezzo")?.unwrap_or(0.0);
        let sconto = r.get::<_, Option<f64>>("sconto")?.unwrap_or(0.0);
        let data: String = r.get::<_, Option<String>>("data_emissione")?.unwrap_or_default();
        let v = voci.entry((cliente_id, chiave)).or_insert_with(|| VoceContoVendita {
            cliente_id,
            prima_data: data.clone(),
            ..Default::default()
        });
        if v.descrizione.is_empty() {
            v.cliente_nome = r.get::<_, Option<String>>("ragione_sociale")?.unwrap_or_default();
            v.prodotto_id = r.get("prodotto_id")?;
            v.codice = r.get::<_, Option<String>>("codice")?.unwrap_or_default();
            v.descrizione = r.get::<_, Option<String>>("descrizione")?.unwrap_or_default();
            v.variante = [r.get::<_, Option<String>>("variante_taglia")?, r.get::<_, Option<String>>("variante_colore")?]
                .into_iter()
                .flatten()
                .filter(|s| !s.trim().is_empty())
                .collect::<Vec<_>>()
                .join(" / ");
            v.unita_misura = r.get::<_, Option<String>>("unita_misura")?.unwrap_or_default();
        }
        v.uscita += q;
        v.valore_uscito += q * prezzo * (1.0 - sconto / 100.0);
        let ddt_id: i64 = r.get("ddt_id")?;
        if !v.ddt.iter().any(|d| d["id"] == json!(ddt_id)) {
            v.ddt.push(json!({
                "id": ddt_id,
                "numero": r.get::<_, Option<String>>("numero")?,
                "dataEmissione": data,
            }));
        }
    }
    drop(rows);
    drop(stmt);
    if voci.is_empty() {
        return Ok(vec![]);
    }

    // Fatturata: righe delle fatture nate da quei DDT. La riga porta il suo DDT
    // quando la fattura ne raccoglie più d'uno (differita); altrimenti vale il
    // legame della fattura (colonna storica ddt_id o tabella fatture_ddt).
    let mut stmt = conn.prepare(&format!(
        "SELECT f.cliente_id, {CHIAVE_RIGA} AS chiave, SUM(COALESCE(r.quantita,0)) AS q \
         FROM fatture_righe r JOIN fatture f ON f.id = r.fattura_id \
         WHERE f.stato != 'ANNULLATA' AND COALESCE(r.tipo,'PRODOTTO') != 'NOTA' AND f.cliente_id IS NOT NULL \
           AND (r.ddt_id IN ({cv}) \
                OR (r.ddt_id IS NULL AND (f.ddt_id IN ({cv}) \
                    OR EXISTS (SELECT 1 FROM fatture_ddt fd WHERE fd.fattura_id = f.id AND fd.ddt_id IN ({cv}))))) \
         GROUP BY f.cliente_id, chiave"
    ))?;
    let fatturate = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    for (cid, chiave, q) in fatturate {
        if let Some(v) = voci.get_mut(&(cid, chiave)) {
            v.fatturata += q;
        }
    }

    // Rientrata: i DDT di reso dello stesso cliente.
    let mut stmt = conn.prepare(&format!(
        "SELECT d.cliente_id, {CHIAVE_RIGA} AS chiave, SUM(COALESCE(r.quantita,0)) AS q \
         FROM ddt_righe r JOIN ddt d ON d.id = r.ddt_id \
         WHERE COALESCE(d.tipo,'CLIENTE')='CLIENTE' AND d.stato != 'ANNULLATO' AND d.cliente_id IS NOT NULL \
           AND d.causale LIKE 'Reso%' AND COALESCE(r.tipo,'PRODOTTO') != 'NOTA' \
         GROUP BY d.cliente_id, chiave"
    ))?;
    let rientrate = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    for (cid, chiave, q) in rientrate {
        if let Some(v) = voci.get_mut(&(cid, chiave)) {
            v.rientrata += q;
        }
    }

    let mut out: Vec<VoceContoVendita> = voci
        .into_values()
        .filter(|v| v.uscita - v.fatturata - v.rientrata > 1e-6)
        .collect();
    out.sort_by(|a, b| {
        a.cliente_nome
            .to_lowercase()
            .cmp(&b.cliente_nome.to_lowercase())
            .then(a.descrizione.to_lowercase().cmp(&b.descrizione.to_lowercase()))
    });
    Ok(out
        .into_iter()
        .map(|v| {
            let fuori = v.uscita - v.fatturata - v.rientrata;
            // Valore della merce ancora fuori al prezzo medio d'uscita (scontato, senza IVA).
            let prezzo_medio = if v.uscita > 0.0 { v.valore_uscito / v.uscita } else { 0.0 };
            json!({
                "clienteId": v.cliente_id,
                "clienteNome": v.cliente_nome,
                "prodottoId": v.prodotto_id,
                "codice": v.codice,
                "descrizione": v.descrizione,
                "variante": v.variante,
                "unitaMisura": v.unita_misura,
                "uscita": num(v.uscita),
                "fatturata": num(v.fatturata),
                "rientrata": num(v.rientrata),
                "fuori": num(fuori),
                "valore": num(fuori * prezzo_medio),
                "primaData": v.prima_data,
                "ddt": v.ddt,
            })
        })
        .collect())
}

async fn detail(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let dto = conn
        .query_row(&format!("{SELECT_DETAIL} WHERE d.id=?1"), [id], |r| to_dto(&conn, r))
        .optional()?;
    let mut dto = dto.ok_or_else(|| ApiError::not_found("Not found"))?;
    dto["righe"] = Value::Array(get_righe(&conn, id)?);
    Ok(Json(dto))
}

async fn create(State(state): State<AppState>, Json(d): Json<Value>) -> ApiResult<Json<Value>> {
    let numero = d.get("numero").and_then(Value::as_str).unwrap_or("");
    // Un documento senza numero non è un documento: non si può esportare in XML
    // (lo SdI lo rifiuta) e blocca tutti i successivi, perché il controllo di
    // unicità trova "" già usato. Dall'interfaccia non succede — il numero è
    // sempre precompilato — ma l'API lo accettava.
    if numero.trim().is_empty() {
        return Err(ApiError::bad_request("Il numero del documento è obbligatorio"));
    }
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    if guard.query_row("SELECT id FROM ddt WHERE numero=?1", [numero], |_| Ok(())).optional()?.is_some() {
        return Err(ApiError::conflict(format!("Il numero {numero} è già utilizzato da un altro documento")));
    }
    let is_forn = d.get("tipo").and_then(Value::as_str) == Some("FORNITORE");
    let cliente_id = if is_forn { None } else { opt_i64(&d, "clienteId") };
    let fornitore_id = if is_forn { opt_i64(&d, "fornitoreId") } else { None };
    let stato = d.get("stato").and_then(Value::as_str).unwrap_or("EMESSO").to_string();

    let tx = guard.transaction().map_err(ApiError::from)?;
    insert_ddt(&tx, &d, numero, is_forn, cliente_id, fornitore_id, &stato, None)?;
    let ddt_id = tx.last_insert_rowid();
    if let Some(righe) = d.get("righe").and_then(Value::as_array).filter(|r| !r.is_empty()) {
        save_righe(&tx, ddt_id, righe)?;
        let ctx = StockCtx {
            data: d.get("dataEmissione").and_then(Value::as_str).map(str::to_string),
            causale: "DDT".into(),
            documento_tipo: "DDT".into(),
            documento_id: Some(ddt_id),
            documento_numero: numero.to_string(),
            cliente_id,
            cliente_nome: controparte_nome(&tx, &d, is_forn),
            ..Default::default()
        };
        applica_righe_stock(&tx, righe, -1, &ctx)?;
        let pids: Vec<i64> = righe.iter().filter_map(|r| r.get("prodottoId").and_then(Value::as_i64)).filter(|&v| v != 0).collect();
        check_riordino(&tx, &pids)?;
    }
    audit(&tx, "ddt", ddt_id, "CREATE", &json!({ "numero": numero, "tipo": if is_forn {"FORNITORE"} else {"CLIENTE"}, "clienteId": cliente_id, "fornitoreId": fornitore_id, "stato": stato, "numRighe": d.get("righe").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0) }));
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "id": ddt_id })))
}

async fn update(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(d): Json<Value>,
) -> ApiResult<Json<Value>> {
    let numero = d.get("numero").and_then(Value::as_str).unwrap_or("");
    // Un documento senza numero non è un documento: non si può esportare in XML
    // (lo SdI lo rifiuta) e blocca tutti i successivi, perché il controllo di
    // unicità trova "" già usato. Dall'interfaccia non succede — il numero è
    // sempre precompilato — ma l'API lo accettava.
    if numero.trim().is_empty() {
        return Err(ApiError::bad_request("Il numero del documento è obbligatorio"));
    }
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    if guard.query_row("SELECT id FROM ddt WHERE numero=?1 AND id!=?2", params![numero, id], |_| Ok(())).optional()?.is_some() {
        return Err(ApiError::conflict(format!("Il numero {numero} è già utilizzato da un altro documento")));
    }
    let tx = guard.transaction().map_err(ApiError::from)?;
    let old = tx
        .query_row("SELECT numero, cliente_id FROM ddt WHERE id=?1", [id], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<i64>>(1)?))
        })
        .optional()?;
    let vecchie = get_righe(&tx, id)?;
    if !vecchie.is_empty() {
        let (onum, ocid) = old.clone().unwrap_or((None, None));
        let ctx = StockCtx {
            causale: "STORNO".into(),
            documento_tipo: "DDT".into(),
            documento_id: Some(id),
            documento_numero: onum.unwrap_or_default(),
            cliente_id: ocid,
            cliente_nome: nome_cliente(&tx, ocid),
            ..Default::default()
        };
        applica_righe_stock(&tx, &vecchie, 1, &ctx)?;
    }
    let is_forn = d.get("tipo").and_then(Value::as_str) == Some("FORNITORE");
    let cliente_id = if is_forn { None } else { opt_i64(&d, "clienteId") };
    let fornitore_id = if is_forn { opt_i64(&d, "fornitoreId") } else { None };
    let stato = d.get("stato").and_then(Value::as_str).unwrap_or("").to_string();
    insert_ddt(&tx, &d, numero, is_forn, cliente_id, fornitore_id, &stato, Some(id))?;
    tx.execute("DELETE FROM ddt_righe WHERE ddt_id=?1", [id])?;
    if let Some(righe) = d.get("righe").and_then(Value::as_array).filter(|r| !r.is_empty()) {
        save_righe(&tx, id, righe)?;
        let ctx = StockCtx {
            data: d.get("dataEmissione").and_then(Value::as_str).map(str::to_string),
            causale: "DDT".into(),
            documento_tipo: "DDT".into(),
            documento_id: Some(id),
            documento_numero: numero.to_string(),
            cliente_id,
            cliente_nome: controparte_nome(&tx, &d, is_forn),
            ..Default::default()
        };
        applica_righe_stock(&tx, righe, -1, &ctx)?;
    }
    audit(&tx, "ddt", id, "UPDATE", &json!({ "numero": numero }));
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "success": true })))
}

async fn remove(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let tx = guard.transaction().map_err(ApiError::from)?;
    let ddt = tx
        .query_row("SELECT stato, numero, cliente_id FROM ddt WHERE id=?1", [id], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<i64>>(2)?))
        })
        .optional()?;
    if let Some((ref st, ref onum, ocid)) = ddt {
        if st.as_deref() != Some("ANNULLATO") {
            let righe = get_righe(&tx, id)?;
            if !righe.is_empty() {
                let ctx = StockCtx {
                    causale: "ELIMINAZIONE".into(),
                    documento_tipo: "DDT".into(),
                    documento_id: Some(id),
                    documento_numero: onum.clone().unwrap_or_default(),
                    cliente_id: ocid,
                    cliente_nome: nome_cliente(&tx, ocid),
                    ..Default::default()
                };
                applica_righe_stock(&tx, &righe, 1, &ctx)?;
            }
        }
    }
    tx.execute("UPDATE fatture SET ddt_id = NULL WHERE ddt_id=?1", [id])?;
    tx.execute("DELETE FROM fatture_ddt WHERE ddt_id=?1", [id])?;
    tx.execute("DELETE FROM ddt_righe WHERE ddt_id=?1", [id])?;
    tx.execute("DELETE FROM ddt WHERE id=?1", [id])?;
    let (onum, ost, ocid) = ddt.map(|(s, n, c)| (n, s, c)).unwrap_or((None, None, None));
    audit(&tx, "ddt", id, "DELETE", &json!({ "numero": onum, "stato": ost, "clienteId": ocid }));
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "success": true })))
}

async fn patch_stato(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<Value>,
) -> ApiResult<Json<Value>> {
    let stato = b.get("stato").and_then(Value::as_str).unwrap_or("").to_string();
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let tx = guard.transaction().map_err(ApiError::from)?;
    let vecchio = tx
        .query_row("SELECT stato, numero, cliente_id FROM ddt WHERE id=?1", [id], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<i64>>(2)?))
        })
        .optional()?;
    let (old_stato, onum, ocid) = vecchio.unwrap_or((None, None, None));
    let righe = get_righe(&tx, id)?;
    let base = |causale: &str| StockCtx {
        causale: causale.into(),
        documento_tipo: "DDT".into(),
        documento_id: Some(id),
        documento_numero: onum.clone().unwrap_or_default(),
        cliente_id: ocid,
        cliente_nome: nome_cliente(&tx, ocid),
        ..Default::default()
    };
    if stato == "ANNULLATO" && old_stato.as_deref() != Some("ANNULLATO") {
        applica_righe_stock(&tx, &righe, 1, &base("ANNULLAMENTO"))?;
    } else if old_stato.as_deref() == Some("ANNULLATO") && stato != "ANNULLATO" {
        applica_righe_stock(&tx, &righe, -1, &base("RIATTIVAZIONE"))?;
    }
    tx.execute("UPDATE ddt SET stato=?1 WHERE id=?2", params![stato, id])?;
    audit(&tx, "ddt", id, "UPDATE", &json!({ "before": { "stato": old_stato }, "after": { "stato": stato } }));
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "success": true })))
}

async fn to_fattura(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let ddt = guard
        .query_row("SELECT tipo, cliente_id, numero, commessa_id FROM ddt WHERE id=?1", [id], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<i64>>(3)?))
        })
        .optional()?;
    let (tipo, cliente_id, dnum, commessa_id) = ddt.ok_or_else(|| ApiError::not_found("Documento di trasporto non trovato"))?;
    if tipo.as_deref().unwrap_or("CLIENTE") == "FORNITORE" {
        return Err(ApiError::bad_request(
            "Un documento di trasporto verso un fornitore (reso) non può essere convertito in fattura",
        ));
    }
    if let Some(ex_num) = guard
        .query_row("SELECT numero FROM fatture WHERE ddt_id=?1", [id], |r| r.get::<_, Option<String>>(0))
        .optional()?
        .flatten()
    {
        return Err(ApiError::conflict(format!("Documento di trasporto già collegato alla fattura n. {ex_num}")));
    }
    let righe = get_righe(&guard, id)?;
    let tx = guard.transaction().map_err(ApiError::from)?;
    let numero = get_next_numero(&tx, "fatture", "fatture", 0)?;
    let data = oggi();
    let dnum_s = dnum.unwrap_or_default();
    tx.execute(
        "INSERT INTO fatture (numero, data_emissione, cliente_id, ddt_id, note, stato, commessa_id) VALUES (?1,?2,?3,?4,?5,'EMESSA',?6)",
        params![numero, data, cliente_id, id, format!("Da documento di trasporto n. {dnum_s}"), commessa_id],
    )?;
    let fattura_id = tx.last_insert_rowid();
    tx.execute("INSERT OR IGNORE INTO fatture_ddt (fattura_id, ddt_id) VALUES (?1,?2)", params![fattura_id, id])?;
    for r in &righe {
        if crate::web::riga_vuota(r) {
            continue;
        }
        tx.execute(
            "INSERT INTO fatture_righe (fattura_id, prodotto_id, descrizione, quantita, prezzo, sconto, iva, codice_iva, unita_misura, variante_id, variante_taglia, variante_colore) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            params![
                fattura_id,
                r.get("prodottoId").and_then(Value::as_i64),
                r.get("descrizione").and_then(Value::as_str),
                r.get("quantita").and_then(Value::as_f64),
                r.get("prezzo").and_then(Value::as_f64),
                r.get("sconto").and_then(Value::as_f64).unwrap_or(0.0),
                r.get("iva").and_then(Value::as_f64),
                str_def(r, "codiceIva"),
                r.get("unitaMisura").and_then(Value::as_str).unwrap_or(""),
                r.get("varianteId").and_then(Value::as_i64),
                r.get("varianteTaglia").and_then(Value::as_str).unwrap_or(""),
                r.get("varianteColore").and_then(Value::as_str).unwrap_or(""),
            ],
        )?;
    }
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "id": fattura_id, "numero": numero })))
}

async fn print(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let row = conn
        .query_row(
            "SELECT d.*, c.ragione_sociale as c_nome, c.via as c_via, c.cap as c_cap, c.citta as c_citta, \
                    c.provincia as c_provincia, c.stato as c_stato, c.p_iva as c_p_iva, c.codice_fiscale as c_cod_fiscale, \
                    c.email as c_email, c.telefono as c_telefono, c.ddt_prezzi as c_ddt_prezzi, \
                    fo.ragione_sociale as f_nome, fo.via as f_via, fo.cap as f_cap, fo.citta as f_citta, \
                    fo.provincia as f_provincia, fo.stato as f_stato, fo.p_iva as f_p_iva, fo.email as f_email, fo.telefono as f_telefono \
             FROM ddt d LEFT JOIN clienti c ON d.cliente_id = c.id LEFT JOIN fornitori fo ON d.fornitore_id = fo.id WHERE d.id=?1",
            [id],
            |r| {
                let mut dto = to_dto(&conn, r)?;
                let is_forn = dto["tipo"].as_str() == Some("FORNITORE");
                let g = |k: &str| r.get::<_, Option<String>>(k).ok().flatten();
                dto["righe"] = Value::Null; // riempito dopo
                let cliente = if is_forn {
                    json!({
                        "ragioneSociale": g("f_nome"), "via": g("f_via"), "cap": g("f_cap"),
                        "citta": g("f_citta"), "provincia": g("f_provincia"), "stato": g("f_stato"),
                        "pIva": g("f_p_iva"), "codFiscale": "", "email": g("f_email"), "telefono": g("f_telefono"),
                    })
                } else {
                    json!({
                        "ragioneSociale": g("c_nome"), "via": g("c_via"), "cap": g("c_cap"),
                        "citta": g("c_citta"), "provincia": g("c_provincia"), "stato": g("c_stato"),
                        "pIva": g("c_p_iva"), "codFiscale": g("c_cod_fiscale"), "email": g("c_email"), "telefono": g("c_telefono"),
                    })
                };
                dto["cliente"] = cliente;
                // Scelta del cliente sui prezzi in stampa (null = segue l'azienda):
                // vale quando si stampa dalla lista senza indicarla.
                dto["clienteDdtPrezzi"] = json!(if is_forn { None } else {
                    r.get::<_, Option<i64>>("c_ddt_prezzi").ok().flatten().map(|v| v != 0)
                });
                Ok(dto)
            },
        )
        .optional()?;
    let mut dto = row.ok_or_else(|| ApiError::not_found("Not found"))?;
    // La query /print non seleziona cliente_nome: Node omette del tutto la chiave.
    if let Some(o) = dto.as_object_mut() {
        o.remove("clienteNome");
    }
    dto["righe"] = Value::Array(get_righe(&conn, id)?);
    Ok(Json(dto))
}

// ── helpers ──────────────────────────────────────────────────────────────────

#[allow(clippy::too_many_arguments)]
fn insert_ddt(
    conn: &Connection,
    d: &Value,
    numero: &str,
    is_forn: bool,
    cliente_id: Option<i64>,
    fornitore_id: Option<i64>,
    stato: &str,
    update_id: Option<i64>,
) -> rusqlite::Result<()> {
    let data = d.get("dataEmissione").and_then(Value::as_str);
    let tipo = if is_forn { "FORNITORE" } else { "CLIENTE" };
    let causale = str_def(d, "causaleTrasporto");
    let note = str_def(d, "note");
    let dora = str_def(d, "dataOraInizioTrasporto");
    let aspetto = str_def(d, "aspettoBeni");
    let porto = str_or(d, "porto", "Franco");
    let colli = d.get("numeroColli").and_then(Value::as_f64).unwrap_or(0.0);
    let peso = d.get("pesoLordo").and_then(Value::as_f64).unwrap_or(0.0);
    let incaricato = str_or(d, "incaricatoTrasporto", "Mittente");
    let vettore = str_def(d, "vettore");
    let destdiv = str_def(d, "destinazioneDiversa");
    let notetr = str_def(d, "noteTrasporto");
    let destid = opt_i64(d, "destinazioneId");
    let commessa_id = opt_i64(d, "commessaId");
    match update_id {
        None => conn.execute(
            "INSERT INTO ddt (numero, data_emissione, tipo, cliente_id, fornitore_id, causale, note, stato, \
             data_ora_inizio_trasporto, aspetto_beni, porto, numero_colli, peso_lordo, incaricato_trasporto, vettore, \
             destinazione_diversa, note_trasporto, destinazione_id, commessa_id) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
            params![numero, data, tipo, cliente_id, fornitore_id, causale, note, stato, dora, aspetto, porto, colli, peso, incaricato, vettore, destdiv, notetr, destid, commessa_id],
        )?,
        Some(id) => conn.execute(
            "UPDATE ddt SET numero=?1, data_emissione=?2, tipo=?3, cliente_id=?4, fornitore_id=?5, causale=?6, note=?7, stato=?8, \
             data_ora_inizio_trasporto=?9, aspetto_beni=?10, porto=?11, numero_colli=?12, peso_lordo=?13, incaricato_trasporto=?14, vettore=?15, \
             destinazione_diversa=?16, note_trasporto=?17, destinazione_id=?18, commessa_id=?20 WHERE id=?19",
            params![numero, data, tipo, cliente_id, fornitore_id, causale, note, stato, dora, aspetto, porto, colli, peso, incaricato, vettore, destdiv, notetr, destid, id, commessa_id],
        )?,
    };
    Ok(())
}

fn save_righe(conn: &Connection, ddt_id: i64, righe: &[Value]) -> rusqlite::Result<()> {
    for r in righe {
        if crate::web::riga_vuota(r) {
            continue;
        }
        conn.execute(
            "INSERT INTO ddt_righe (ddt_id, prodotto_id, codice_prodotto, descrizione, quantita, prezzo, sconto, iva, codice_iva, unita_misura, variante_id, variante_taglia, variante_colore, tipo, scarica_magazzino) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
            params![
                ddt_id,
                opt_i64(r, "prodottoId"),
                str_def(r, "codiceProdotto"),
                raw_opt(r, "descrizione"),
                r.get("quantita").and_then(Value::as_f64),
                r.get("prezzo").and_then(Value::as_f64),
                r.get("sconto").and_then(Value::as_f64).unwrap_or(0.0),
                r.get("iva").and_then(Value::as_f64),
                str_def(r, "codiceIva"),
                str_def(r, "unitaMisura"),
                opt_i64(r, "varianteId"),
                str_def(r, "varianteTaglia"),
                str_def(r, "varianteColore"),
                str_or(r, "tipo", "PRODOTTO"),
                if matches!(r.get("scaricaMagazzino"), Some(Value::Bool(false))) { 0 } else { 1 },
            ],
        )?;
    }
    Ok(())
}

fn get_righe(conn: &Connection, ddt_id: i64) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT dr.*, p.codice as prodotto_codice FROM ddt_righe dr LEFT JOIN prodotti p ON dr.prodotto_id = p.id WHERE dr.ddt_id=?1",
    )?;
    let rows = stmt
        .query_map([ddt_id], |r| {
            Ok(json!({
                "id": r.get::<_, i64>("id")?,
                "prodottoId": r.get::<_, Option<i64>>("prodotto_id")?,
                "prodottoCodice": r.get::<_, Option<String>>("prodotto_codice")?,
                "codiceProdotto": r.get::<_, Option<String>>("codice_prodotto")?.unwrap_or_default(),
                "descrizione": r.get::<_, Option<String>>("descrizione")?,
                "quantita": opt_num(r.get::<_, Option<f64>>("quantita")?),
                "unitaMisura": r.get::<_, Option<String>>("unita_misura")?,
                "prezzo": opt_num(r.get::<_, Option<f64>>("prezzo")?),
                "sconto": opt_num(Some(r.get::<_, Option<f64>>("sconto")?.unwrap_or(0.0))),
                "iva": opt_num(r.get::<_, Option<f64>>("iva")?),
                "codiceIva": r.get::<_, Option<String>>("codice_iva")?.unwrap_or_default(),
                "varianteId": r.get::<_, Option<i64>>("variante_id")?,
                "varianteTaglia": r.get::<_, Option<String>>("variante_taglia")?.unwrap_or_default(),
                "varianteColore": r.get::<_, Option<String>>("variante_colore")?.unwrap_or_default(),
                "tipo": r.get::<_, Option<String>>("tipo")?.filter(|s| !s.is_empty()).unwrap_or_else(|| "PRODOTTO".into()),
                "scaricaMagazzino": r.get::<_, Option<i64>>("scarica_magazzino")? != Some(0),
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn to_dto(conn: &Connection, r: &Row) -> rusqlite::Result<Value> {
    let id = r.get::<_, i64>("id")?;
    let totale: f64 = conn.query_row(
        "SELECT COALESCE(SUM(quantita * prezzo * (1 - COALESCE(sconto,0)/100) * (1 + iva/100)), 0) FROM ddt_righe WHERE ddt_id=?1",
        [id], |x| x.get(0),
    )?;
    let imponibile: f64 = conn.query_row(
        "SELECT COALESCE(SUM(quantita * prezzo * (1 - COALESCE(sconto,0)/100)), 0) FROM ddt_righe WHERE ddt_id=?1",
        [id], |x| x.get(0),
    )?;
    let tipo = r.get::<_, Option<String>>("tipo")?.filter(|s| !s.is_empty()).unwrap_or_else(|| "CLIENTE".into());
    // cliente_nome/fornitore_nome non esistono nella query /print: tolleranti.
    let cliente_nome = r.get::<_, Option<String>>("cliente_nome").ok().flatten();
    let fornitore_nome = r.get::<_, Option<String>>("fornitore_nome").ok().flatten();
    Ok(json!({
        "id": id,
        "numero": r.get::<_, Option<String>>("numero")?,
        "dataEmissione": r.get::<_, Option<String>>("data_emissione")?,
        "tipo": tipo,
        "clienteId": r.get::<_, Option<i64>>("cliente_id")?,
        "clienteNome": cliente_nome,
        "fornitoreId": r.get::<_, Option<i64>>("fornitore_id")?,
        "fornitoreNome": fornitore_nome,
        "controparteNome": if tipo == "FORNITORE" { r.get::<_, Option<String>>("fornitore_nome").ok().flatten().unwrap_or_default() } else { cliente_nome.clone().unwrap_or_default() },
        "causaleTrasporto": r.get::<_, Option<String>>("causale")?.unwrap_or_default(),
        "note": r.get::<_, Option<String>>("note")?,
        "stato": r.get::<_, Option<String>>("stato")?,
        "fatturaId": r.get::<_, Option<i64>>("fattura_id").ok().flatten(),
        "fatturaNumero": r.get::<_, Option<String>>("fattura_numero").ok().flatten(),
        "totale": num(totale),
        "imponibile": num(imponibile),
        "dataOraInizioTrasporto": r.get::<_, Option<String>>("data_ora_inizio_trasporto")?.unwrap_or_default(),
        "aspettoBeni": r.get::<_, Option<String>>("aspetto_beni")?.unwrap_or_default(),
        "porto": r.get::<_, Option<String>>("porto")?.filter(|s| !s.is_empty()).unwrap_or_else(|| "Franco".into()),
        "numeroColli": num(r.get::<_, Option<f64>>("numero_colli")?.unwrap_or(0.0)),
        "pesoLordo": num(r.get::<_, Option<f64>>("peso_lordo")?.unwrap_or(0.0)),
        "incaricatoTrasporto": r.get::<_, Option<String>>("incaricato_trasporto")?.filter(|s| !s.is_empty()).unwrap_or_else(|| "Mittente".into()),
        "vettore": r.get::<_, Option<String>>("vettore")?.unwrap_or_default(),
        "destinazioneDiversa": r.get::<_, Option<String>>("destinazione_diversa")?.unwrap_or_default(),
        "noteTrasporto": r.get::<_, Option<String>>("note_trasporto")?.unwrap_or_default(),
        "destinazioneId": r.get::<_, Option<i64>>("destinazione_id")?,
        "commessaId": r.get::<_, Option<i64>>("commessa_id").ok().flatten(),
    }))
}

fn controparte_nome(conn: &Connection, d: &Value, is_forn: bool) -> String {
    if is_forn {
        nome_di(conn, "fornitori", opt_i64(d, "fornitoreId"))
    } else {
        nome_di(conn, "clienti", opt_i64(d, "clienteId"))
    }
}
fn nome_cliente(conn: &Connection, id: Option<i64>) -> String {
    nome_di(conn, "clienti", id)
}
fn nome_di(conn: &Connection, table: &str, id: Option<i64>) -> String {
    match id {
        Some(i) => conn
            .query_row(&format!("SELECT ragione_sociale FROM {table} WHERE id=?1"), [i], |r| r.get::<_, Option<String>>(0))
            .optional()
            .ok()
            .flatten()
            .flatten()
            .unwrap_or_default(),
        None => String::new(),
    }
}

fn str_or(b: &Value, k: &str, d: &str) -> String {
    let s = str_def(b, k);
    if s.is_empty() { d.to_string() } else { s }
}
fn opt_i64(b: &Value, k: &str) -> Option<i64> {
    b.get(k).and_then(Value::as_i64).filter(|&v| v != 0)
}

#[cfg(test)]
mod test_ddt_fatturati {
    use super::SELECT_LIST;
    use rusqlite::Connection;

    /// Tre DDT fatturati insieme (fatturazione differita) devono risultare TUTTI
    /// collegati alla loro fattura. L'elenco guardava solo `fatture.ddt_id`, la
    /// colonna di quando il legame era uno-a-uno: di tre ne risultava fatturato uno,
    /// gli altri due sembravano ancora da fatturare.
    #[test]
    fn tutti_i_ddt_di_una_fattura_differita_risultano_fatturati() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c.execute("INSERT INTO clienti (id, ragione_sociale) VALUES (1,'Cliente')", []).unwrap();
        for n in 1..=3 {
            c.execute(
                "INSERT INTO ddt (id, numero, data_emissione, cliente_id, stato) VALUES (?1,?2,'2026-09-01',1,'EMESSO')",
                rusqlite::params![n, format!("DDT/000{n}")],
            )
            .unwrap();
        }
        // La fattura differita: la colonna storica punta al primo DDT, il legame
        // completo sta in fatture_ddt.
        c.execute(
            "INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato, ddt_id) VALUES (1,'2026/0001','2026-09-30',1,'EMESSA',1)",
            [],
        )
        .unwrap();
        for n in 1..=3 {
            c.execute("INSERT INTO fatture_ddt (fattura_id, ddt_id) VALUES (1,?1)", [n]).unwrap();
        }

        let mut stmt = c.prepare(&format!("{SELECT_LIST} ORDER BY d.id")).unwrap();
        let righe: Vec<(String, Option<String>)> = stmt
            .query_map([], |r| {
                Ok((r.get::<_, String>("numero")?, r.get::<_, Option<String>>("fattura_numero")?))
            })
            .unwrap()
            .map(|x| x.unwrap())
            .collect();

        assert_eq!(righe.len(), 3, "l'elenco non deve moltiplicare le righe");
        for (numero, fattura) in righe {
            assert_eq!(fattura.as_deref(), Some("2026/0001"), "{numero} risulta non fatturato");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c.execute_batch(
            "INSERT INTO clienti (id, ragione_sociale) VALUES (1, 'Bottega Rossi'), (2, 'Negozio Bianchi');
             INSERT INTO prodotti (id, codice, descrizione) VALUES (10, 'VAS-1', 'Vaso grande'), (11, 'PIA-1', 'Piatto');
             -- Conto vendita a Rossi: 10 vasi + 4 piatti; e 2 vasi a Bianchi.
             INSERT INTO ddt (id, numero, data_emissione, cliente_id, causale, stato) VALUES
               (1, '1', '2026-09-01', 1, 'C/Conto vendita', 'EMESSO'),
               (2, '2', '2026-09-05', 2, 'C/Conto visione', 'EMESSO'),
               (3, '3', '2026-09-10', 1, 'Vendita', 'EMESSO'),
               (4, '4', '2026-09-20', 1, 'Reso', 'EMESSO'),
               (5, '5', '2026-09-21', 1, 'C/Conto vendita', 'ANNULLATO');
             INSERT INTO ddt_righe (ddt_id, prodotto_id, descrizione, quantita, prezzo) VALUES
               (1, 10, 'Vaso grande', 10, 20), (1, 11, 'Piatto', 4, 5),
               (2, 10, 'Vaso grande', 2, 20),
               (3, 10, 'Vaso grande', 7, 20),
               (4, 10, 'Vaso grande', 1, 20),
               (5, 10, 'Vaso grande', 99, 20);
             -- Rossi ne vende 3 (fattura dal DDT 1) e 4 piatti; una fattura annullata non conta.
             INSERT INTO fatture (id, numero, data_emissione, cliente_id, ddt_id, stato) VALUES
               (1, '1', '2026-09-30', 1, 1, 'EMESSA'),
               (2, '2', '2026-09-30', 1, 1, 'ANNULLATA');
             INSERT INTO fatture_righe (fattura_id, prodotto_id, descrizione, quantita, prezzo, tipo) VALUES
               (1, NULL, 'Riferimento DDT', 0, 0, 'NOTA'),
               (1, 10, 'Vaso grande', 3, 20, 'PRODOTTO'),
               (1, 11, 'Piatto', 4, 5, 'PRODOTTO'),
               (2, 10, 'Vaso grande', 5, 20, 'PRODOTTO');",
        )
        .unwrap();
        c
    }

    #[test]
    fn conto_vendita_scala_fatturato_e_resi() {
        let voci = calcola_conto_vendita(&db()).unwrap();
        // I piatti sono tutti venduti: non compaiono. La vendita normale (DDT 3)
        // e il DDT annullato non toccano il conto vendita.
        assert_eq!(voci.len(), 2, "{voci:#?}");
        let rossi = &voci[0];
        assert_eq!(rossi["clienteNome"], "Bottega Rossi");
        assert_eq!(rossi["uscita"], json!(10));
        assert_eq!(rossi["fatturata"], json!(3));
        assert_eq!(rossi["rientrata"], json!(1));
        assert_eq!(rossi["fuori"], json!(6));
        assert_eq!(rossi["valore"], json!(120));
        assert_eq!(rossi["codice"], "VAS-1");
        let bianchi = &voci[1];
        assert_eq!(bianchi["clienteNome"], "Negozio Bianchi");
        assert_eq!(bianchi["fuori"], json!(2));
        assert_eq!(bianchi["ddt"][0]["numero"], "2");
    }
}
