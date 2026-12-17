//! /api/clienti — parità con routes/clienti.js (anagrafica + stats + indirizzi)

use std::collections::HashMap;

use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, OptionalExtension, Row};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::gemello::{applica_da_cliente, normalize_piva, scollega_cliente};
use crate::routes::fatture::SQL_STORNATO;
use crate::routes::fornitori::{import_stato, norm_piva, patch_existing};
use crate::web::{flag_opt, num, raw_opt, str_def, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/count", get(count))
        .route("/check-piva", get(check_piva))
        .route("/import", post(import))
        .route("/:id", get(detail).put(update).delete(remove))
        .route("/:id/nascosto", axum::routing::patch(patch_nascosto))
        .route("/righe-documenti", get(righe_documenti))
        .route("/:id/avviso-insoluti", axum::routing::patch(patch_avviso_insoluti))
        .route("/:id/ddt-prezzi", axum::routing::patch(patch_ddt_prezzi))
        .route("/:id/top-prodotti", get(top_prodotti))
        .route("/:id/fatture-insolute", get(fatture_insolute))
        .route("/:id/esposizione", get(esposizione))
        .route("/:id/indirizzi", get(indirizzi_list).post(indirizzi_create))
        .route(
            "/:id/indirizzi/:indId",
            axum::routing::put(indirizzi_update).delete(indirizzi_remove),
        )
}

fn to_dto(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "ragioneSociale": r.get::<_, Option<String>>("ragione_sociale")?,
        "email": r.get::<_, Option<String>>("email")?,
        "telefono": r.get::<_, Option<String>>("telefono")?,
        "cellulare": r.get::<_, Option<String>>("cellulare")?,
        "via": r.get::<_, Option<String>>("via")?,
        "cap": r.get::<_, Option<String>>("cap")?,
        "citta": r.get::<_, Option<String>>("citta")?,
        "provincia": r.get::<_, Option<String>>("provincia")?,
        "stato": r.get::<_, Option<String>>("stato")?,
        "codiceFiscale": r.get::<_, Option<String>>("codice_fiscale")?,
        "pIva": r.get::<_, Option<String>>("p_iva")?,
        "sdi": r.get::<_, Option<String>>("sdi")?,
        "pec": r.get::<_, Option<String>>("pec")?,
        "tipoPagamentoId": r.get::<_, Option<i64>>("tipo_pagamento_id")?,
        "listinoId": r.get::<_, Option<i64>>("listino_id")?,
        "tipoSoggetto": r.get::<_, Option<String>>("tipo_soggetto")?.filter(|s| !s.is_empty()).unwrap_or_else(|| "PRIVATO".into()),
        "cig": r.get::<_, Option<String>>("cig")?.unwrap_or_default(),
        "cup": r.get::<_, Option<String>>("cup")?.unwrap_or_default(),
        "aliquotaIvaId": r.get::<_, Option<i64>>("aliquota_iva_id")?,
        "ancheFornitore": r.get::<_, Option<i64>>("anche_fornitore")? == Some(1),
        "fornitoreCollegatoId": r.get::<_, Option<i64>>("fornitore_collegato_id")?,
        "agenteId": r.get::<_, Option<i64>>("agente_id")?,
        "provvigione": r.get::<_, Option<f64>>("provvigione")?,
        "nascosto": r.get::<_, Option<i64>>("nascosto")? == Some(1),
        // Default acceso: solo uno 0 esplicito spegne l'avviso per questo cliente.
        "avvisoInsoluti": r.get::<_, Option<i64>>("avviso_insoluti")? != Some(0),
        // Prezzi nella stampa dei DDT per questo cliente: null = segue
        // l'impostazione dell'azienda, true/false = scelta del cliente.
        "ddtPrezzi": r.get::<_, Option<i64>>("ddt_prezzi")?.map(|v| v != 0),
        "fidoMassimo": r.get::<_, Option<f64>>("fido_massimo").ok().flatten(),
        "bloccoFido": r.get::<_, Option<i64>>("blocco_fido").ok().flatten() == Some(1),
    }))
}

async fn list(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT c.*,
          (SELECT MAX(f.data_emissione) FROM fatture f WHERE f.cliente_id = c.id) AS ultimo_acquisto,
          -- Al netto delle note di credito: una fattura stornata resta in tabella
          -- (passa solo a STORNATA) e altrimenti gonfierebbe il fatturato del cliente.
          (SELECT COALESCE(SUM(fr.quantita * fr.prezzo * (1 - COALESCE(fr.sconto,0)/100) * (1 + fr.iva/100)), 0)
             FROM fatture f
             LEFT JOIN fatture_righe fr ON fr.fattura_id = f.id
             WHERE f.cliente_id = c.id
               AND f.stato != 'ANNULLATA'
               AND f.data_emissione >= date('now','start of year'))
          - (SELECT COALESCE(SUM(ncr.quantita * ncr.prezzo * (1 - COALESCE(ncr.sconto,0)/100) * (1 + ncr.iva/100)), 0)
             FROM note_credito n
             LEFT JOIN note_credito_righe ncr ON ncr.nota_credito_id = n.id
             WHERE n.cliente_id = c.id
               AND n.stato != 'ANNULLATA'
               AND n.data_emissione >= date('now','start of year')) AS fatturato_anno,
          (SELECT COUNT(*) FROM fatture f
             LEFT JOIN tipi_pagamento tp ON tp.id = f.tipo_pagamento_id
             WHERE f.cliente_id = c.id
               AND f.stato NOT IN ('PAGATA','ANNULLATA','STORNATA')
               AND date(f.data_emissione, '+' || COALESCE(tp.giorni_scadenza,30) || ' days') < date('now')) AS fatture_insolute
        FROM clienti c
        ORDER BY c.ragione_sociale",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let mut dto = to_dto(r)?;
            let obj = dto.as_object_mut().unwrap();
            let ultimo: Option<String> = r.get("ultimo_acquisto")?;
            obj.insert("ultimoAcquisto".into(), ultimo.map(Value::from).unwrap_or(Value::Null));
            obj.insert("fatturatoAnno".into(), num(r.get::<_, Option<f64>>("fatturato_anno")?.unwrap_or(0.0)));
            obj.insert("fattureInsolute".into(), json!(r.get::<_, Option<i64>>("fatture_insolute")?.unwrap_or(0)));
            Ok(dto)
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn count(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let n: i64 = conn.query_row("SELECT COUNT(*) FROM clienti", [], |r| r.get(0))?;
    Ok(Json(json!(n)))
}

async fn check_piva(
    State(state): State<AppState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let piva = match q.get("piva") {
        Some(p) if !p.is_empty() => p.clone(),
        _ => return Ok(Json(json!({ "exists": false }))),
    };
    let clean = normalize_piva(&piva);
    if clean.len() != 11 || !clean.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(Json(json!({ "exists": false })));
    }
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let id = find_by_piva(&conn, &clean, q.get("excludeId").and_then(|s| s.parse().ok()))?;
    Ok(Json(json!({ "exists": id.is_some(), "id": id })))
}

async fn detail(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    conn.query_row("SELECT * FROM clienti WHERE id=?1", [id], to_dto)
        .optional()?
        .map(Json)
        .ok_or_else(|| ApiError::not_found("Cliente non trovato"))
}

async fn create(State(state): State<AppState>, Json(c): Json<Value>) -> ApiResult<Json<Value>> {
    if str_def(&c, "ragioneSociale").trim().is_empty() {
        return Err(ApiError::bad_request("La ragione sociale è obbligatoria"));
    }
    let piva = norm_piva(&c);
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    if let Some(p) = piva.as_deref().filter(|p| !p.is_empty()) {
        if let Some(dup) = find_by_piva(&conn, p, None)? {
            return Err(ApiError::Body(
                axum::http::StatusCode::CONFLICT,
                json!({ "error": format!("Esiste già un cliente con la P.IVA {p}"), "duplicateId": dup }),
            ));
        }
    }
    let fido_massimo = c
        .get("fidoMassimo")
        .and_then(Value::as_f64)
        .filter(|v| *v > 0.0);
    conn.execute(
        "INSERT INTO clienti \
         (ragione_sociale, email, telefono, cellulare, via, cap, citta, provincia, stato, codice_fiscale, p_iva, sdi, pec, tipo_pagamento_id, listino_id, tipo_soggetto, cig, cup, aliquota_iva_id, anche_fornitore, agente_id, provvigione, nascosto, fido_massimo, blocco_fido) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25)",
        params![
            raw_opt(&c, "ragioneSociale"),
            raw_opt(&c, "email"),
            raw_opt(&c, "telefono"),
            str_def(&c, "cellulare"),
            raw_opt(&c, "via"),
            raw_opt(&c, "cap"),
            raw_opt(&c, "citta"),
            raw_opt(&c, "provincia"),
            raw_opt(&c, "stato"),
            raw_opt(&c, "codiceFiscale"),
            piva,
            str_def(&c, "sdi"),
            str_def(&c, "pec"),
            opt_id(&c, "tipoPagamentoId"),
            opt_id(&c, "listinoId"),
            tipo_soggetto(&c),
            str_def(&c, "cig"),
            str_def(&c, "cup"),
            opt_id(&c, "aliquotaIvaId"),
            flag(&c, "ancheFornitore"),
            opt_id(&c, "agenteId"),
            c.get("provvigione").and_then(Value::as_f64),
            flag(&c, "nascosto"),
            fido_massimo,
            flag(&c, "bloccoFido"),
        ],
    )?;
    let id = conn.last_insert_rowid();
    applica_da_cliente(&conn, id)?;
    Ok(Json(json!({ "id": id })))
}

async fn update(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(c): Json<Value>,
) -> ApiResult<Json<Value>> {
    if str_def(&c, "ragioneSociale").trim().is_empty() {
        return Err(ApiError::bad_request("La ragione sociale è obbligatoria"));
    }
    let piva = norm_piva(&c);
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    if let Some(p) = piva.as_deref().filter(|p| !p.is_empty()) {
        if let Some(dup) = find_by_piva(&conn, p, Some(id))? {
            return Err(ApiError::Body(
                axum::http::StatusCode::CONFLICT,
                json!({ "error": format!("Esiste già un altro cliente con la P.IVA {p}"), "duplicateId": dup }),
            ));
        }
    }
    let fido_massimo = c
        .get("fidoMassimo")
        .and_then(Value::as_f64)
        .filter(|v| *v > 0.0);
    conn.execute(
        "UPDATE clienti SET ragione_sociale=?1, email=?2, telefono=?3, cellulare=?4, via=?5, cap=?6, \
         citta=?7, provincia=?8, stato=?9, codice_fiscale=?10, p_iva=?11, sdi=?12, pec=?13, tipo_pagamento_id=?14, listino_id=?15, \
         tipo_soggetto=?16, cig=?17, cup=?18, aliquota_iva_id=?19, anche_fornitore=?20, agente_id=?21, provvigione=?22, nascosto=COALESCE(?23, nascosto), \
         fido_massimo=?25, blocco_fido=COALESCE(?26, blocco_fido) WHERE id=?24",
        params![
            raw_opt(&c, "ragioneSociale"),
            raw_opt(&c, "email"),
            raw_opt(&c, "telefono"),
            str_def(&c, "cellulare"),
            raw_opt(&c, "via"),
            raw_opt(&c, "cap"),
            raw_opt(&c, "citta"),
            raw_opt(&c, "provincia"),
            raw_opt(&c, "stato"),
            raw_opt(&c, "codiceFiscale"),
            piva,
            str_def(&c, "sdi"),
            str_def(&c, "pec"),
            opt_id(&c, "tipoPagamentoId"),
            opt_id(&c, "listinoId"),
            tipo_soggetto(&c),
            str_def(&c, "cig"),
            str_def(&c, "cup"),
            opt_id(&c, "aliquotaIvaId"),
            flag(&c, "ancheFornitore"),
            opt_id(&c, "agenteId"),
            c.get("provvigione").and_then(Value::as_f64),
            flag_opt(&c, "nascosto"),
            id,
            fido_massimo,
            flag_opt(&c, "bloccoFido"),
        ],
    )?;
    applica_da_cliente(&conn, id)?;
    Ok(Json(json!({ "success": true })))
}

async fn remove(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let cnt = |t: &str| -> rusqlite::Result<i64> {
        conn.query_row(
            &format!("SELECT COUNT(*) FROM {t} WHERE cliente_id=?1"),
            [id],
            |r| r.get(0),
        )
    };
    let fatture = cnt("fatture")?;
    let ddt = cnt("ddt")?;
    let preventivi = cnt("preventivi")?;
    let ordini = cnt("ordini")?;
    let note_credito = cnt("note_credito")?;
    if fatture + ddt + preventivi + ordini + note_credito > 0 {
        return Err(ApiError::Body(
            axum::http::StatusCode::CONFLICT,
            json!({
                "error": "cliente_ha_documenti",
                "counts": { "fatture": fatture, "ddt": ddt, "preventivi": preventivi, "ordini": ordini, "noteCredito": note_credito }
            }),
        ));
    }
    scollega_cliente(&conn, id)?;
    conn.execute("DELETE FROM clienti WHERE id=?1", [id])?;
    Ok(Json(json!({ "success": true })))
}

/// Nasconde/ripristina l'anagrafica. Serve perché un cliente con documenti non si
/// puo' eliminare (romperebbe i documenti che lo citano): nasconderlo lo toglie
/// dalle liste di scelta dei nuovi documenti lasciando intatto lo storico.
async fn patch_nascosto(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<Value>,
) -> ApiResult<Json<Value>> {
    let nascosto = flag(&b, "nascosto");
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let n = conn.execute("UPDATE clienti SET nascosto=?1 WHERE id=?2", params![nascosto, id])?;
    if n == 0 {
        return Err(ApiError::not_found("Cliente non trovato"));
    }
    Ok(Json(json!({ "success": true, "nascosto": nascosto == 1 })))
}

/// PATCH /api/clienti/:id/avviso-insoluti { attivo } — accende o spegne, per
/// questo solo cliente, l'avviso "ha fatture da saldare" che compare creando
/// una fattura o un DDT. Endpoint dedicato come `nascosto`: tocca una colonna
/// sola, senza passare dall'update completo dell'anagrafica (e dal gemello).
async fn patch_avviso_insoluti(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<Value>,
) -> ApiResult<Json<Value>> {
    let attivo = flag(&b, "attivo");
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let n = conn.execute(
        "UPDATE clienti SET avviso_insoluti=?1 WHERE id=?2",
        params![attivo, id],
    )?;
    if n == 0 {
        return Err(ApiError::not_found("Cliente non trovato"));
    }
    Ok(Json(json!({ "success": true, "avvisoInsoluti": attivo == 1 })))
}

/// PATCH /api/clienti/:id/ddt-prezzi { valore: true | false | null } — se i
/// DDT di questo cliente si stampano con o senza prezzi. `null` torna a seguire
/// l'impostazione dell'azienda. Endpoint dedicato come `avviso-insoluti`: lo
/// chiama anche il DDT quando si cambia la spunta "Prezzi in stampa", così il
/// cliente se lo ricorda la volta dopo.
async fn patch_ddt_prezzi(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<Value>,
) -> ApiResult<Json<Value>> {
    let valore: Option<i64> = match b.get("valore") {
        Some(Value::Bool(v)) => Some(*v as i64),
        _ => None,
    };
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let n = conn.execute("UPDATE clienti SET ddt_prezzi=?1 WHERE id=?2", params![valore, id])?;
    if n == 0 {
        return Err(ApiError::not_found("Cliente non trovato"));
    }
    Ok(Json(json!({ "success": true, "ddtPrezzi": valore.map(|v| v != 0) })))
}

/// Tabelle (documento, righe, colonna che lega la riga al documento) per
/// `righe-documenti`. Elenco chiuso: il tipo arriva dalla query string e finisce
/// dentro l'SQL, quindi non si accetta altro.
fn tabelle_documento(tipo: &str) -> Option<(&'static str, &'static str, &'static str)> {
    Some(match tipo {
        "fatture" => ("fatture", "fatture_righe", "fattura_id"),
        "ddt" => ("ddt", "ddt_righe", "ddt_id"),
        "preventivi" => ("preventivi", "preventivi_righe", "preventivo_id"),
        "note-credito" => ("note_credito", "note_credito_righe", "nota_credito_id"),
        "ordini" => ("ordini", "ordini_righe", "ordine_id"),
        _ => return None,
    })
}

/// GET /api/clienti/righe-documenti?tipo=fatture&clienti=1,2 — le righe dei
/// documenti di quei clienti, raggruppate per documento: { "<id>": [riga…] }.
/// Serve alle liste documenti, che filtrate per cliente mostrano sotto ogni
/// documento cosa contiene. Le righe-nota (riferimenti DDT, testo libero) non
/// sono prodotti e restano fuori.
async fn righe_documenti(
    State(state): State<AppState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let tipo = q.get("tipo").map(String::as_str).unwrap_or("");
    let tabelle =
        tabelle_documento(tipo).ok_or_else(|| ApiError::bad_request("Tipo di documento non valido"))?;
    let clienti: Vec<i64> = q
        .get("clienti")
        .map(|s| s.split(',').filter_map(|x| x.trim().parse().ok()).collect())
        .unwrap_or_default();
    if clienti.is_empty() {
        return Ok(Json(json!({})));
    }
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    Ok(Json(righe_per_documento(&conn, tabelle, &clienti)?))
}

fn righe_per_documento(
    conn: &rusqlite::Connection,
    (doc, righe, fk): (&str, &str, &str),
    clienti: &[i64],
) -> rusqlite::Result<Value> {
    let segnaposto = vec!["?"; clienti.len()].join(",");
    let mut stmt = conn.prepare(&format!(
        "SELECT r.{fk} AS doc_id, r.descrizione, r.quantita, r.unita_misura, \
                r.variante_taglia, r.variante_colore, COALESCE(NULLIF(r.codice_prodotto,''), p.codice) AS codice \
         FROM {righe} r JOIN {doc} d ON d.id = r.{fk} LEFT JOIN prodotti p ON p.id = r.prodotto_id \
         WHERE d.cliente_id IN ({segnaposto}) AND COALESCE(r.tipo,'PRODOTTO') != 'NOTA' \
         ORDER BY r.{fk}, r.id"
    ))?;
    let mut mappa = serde_json::Map::new();
    let righe = stmt.query_map(rusqlite::params_from_iter(clienti.iter()), |r| {
        let variante = [r.get::<_, Option<String>>("variante_taglia")?, r.get::<_, Option<String>>("variante_colore")?]
            .into_iter()
            .flatten()
            .filter(|s| !s.trim().is_empty())
            .collect::<Vec<_>>()
            .join(" / ");
        Ok((
            r.get::<_, i64>("doc_id")?,
            json!({
                "descrizione": r.get::<_, Option<String>>("descrizione")?.unwrap_or_default(),
                "codice": r.get::<_, Option<String>>("codice")?.unwrap_or_default(),
                "quantita": num(r.get::<_, Option<f64>>("quantita")?.unwrap_or(0.0)),
                "unitaMisura": r.get::<_, Option<String>>("unita_misura")?.unwrap_or_default(),
                "variante": variante,
            }),
        ))
    })?;
    for riga in righe {
        let (doc_id, v) = riga?;
        mappa
            .entry(doc_id.to_string())
            .or_insert_with(|| Value::Array(vec![]))
            .as_array_mut()
            .unwrap()
            .push(v);
    }
    Ok(Value::Object(mappa))
}

async fn top_prodotti(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let limit: i64 = q
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(5)
        .clamp(1, 20);
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT p.id, p.codice, p.descrizione, p.prezzo, p.iva, p.unita_misura,
               COUNT(*) as occorrenze, SUM(fr.quantita) as quantita_totale, MAX(f.data_emissione) as ultima_vendita
        FROM fatture_righe fr
        JOIN fatture f ON f.id = fr.fattura_id
        JOIN prodotti p ON p.id = fr.prodotto_id
        WHERE f.cliente_id = ?1 AND f.stato != 'ANNULLATA'
          AND f.data_emissione >= date('now','-12 months') AND fr.prodotto_id IS NOT NULL
        GROUP BY p.id ORDER BY occorrenze DESC, ultima_vendita DESC LIMIT ?2",
    )?;
    let rows = stmt
        .query_map(params![id, limit], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "codice": r.get::<_, Option<String>>(1)?,
                "descrizione": r.get::<_, Option<String>>(2)?,
                "prezzo": crate::web::opt_num(r.get::<_, Option<f64>>(3)?),
                "iva": crate::web::opt_num(r.get::<_, Option<f64>>(4)?),
                "unitaMisura": r.get::<_, Option<String>>(5)?,
                "occorrenze": r.get::<_, i64>(6)?,
                "quantitaTotale": crate::web::opt_num(r.get::<_, Option<f64>>(7)?),
                "ultimaVendita": r.get::<_, Option<String>>(8)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn fatture_insolute(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    // Quanto resta DAVVERO da incassare, con la stessa regola dello scadenzario:
    // totale − incassi già registrati − quanto stornato da note di credito.
    // Prima si sottraeva solo lo stornato, quindi dopo un acconto l'avviso
    // chiedeva ancora l'importo pieno, e contava anche le BOZZE, che non sono
    // debiti del cliente perché non sono ancora state emesse. Le righe con
    // residuo nullo (saldate con acconti ma stato non riallineato) si scartano.
    let mut stmt = conn.prepare(&format!(
        "SELECT f.id, f.numero, f.data_emissione, f.stato,
          COALESCE((SELECT SUM(fr.quantita * fr.prezzo * (1 - COALESCE(fr.sconto,0)/100.0) * (1 + fr.iva/100.0))
            FROM fatture_righe fr WHERE fr.fattura_id = f.id), 0)
          - COALESCE((SELECT SUM(pg.importo) FROM pagamenti pg WHERE pg.fattura_id = f.id AND pg.saldato = 1), 0)
          - {SQL_STORNATO} AS residuo,
          date(f.data_emissione, '+' || COALESCE(tp.giorni_scadenza, 30) || ' days') AS data_scadenza
        FROM fatture f
        LEFT JOIN tipi_pagamento tp ON tp.id = f.tipo_pagamento_id
        WHERE f.cliente_id = ?1 AND f.stato NOT IN ('PAGATA','ANNULLATA','STORNATA','BOZZA')
        ORDER BY f.data_emissione DESC"
    ))?;
    // Oggi in ora locale: `date('now')` di SQLite è UTC e a cavallo della
    // mezzanotte sposterebbe di un giorno il confine fra scaduta e in scadenza.
    let oggi: String = conn.query_row("SELECT date('now','localtime')", [], |r| r.get(0))?;
    let rows = stmt
        .query_map([id], |r| {
            let residuo = r.get::<_, Option<f64>>(4)?.unwrap_or(0.0);
            let scadenza: Option<String> = r.get(5)?;
            let scaduta = scadenza.as_deref().map(|s| s < oggi.as_str()).unwrap_or(false);
            Ok((
                residuo,
                json!({
                    "id": r.get::<_, i64>(0)?,
                    "numero": r.get::<_, Option<String>>(1)?,
                    "dataEmissione": r.get::<_, Option<String>>(2)?,
                    "dataScadenza": scadenza,
                    "scaduta": scaduta,
                    "totale": num(residuo),
                    "stato": r.get::<_, Option<String>>(3)?,
                }),
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let rows: Vec<Value> = rows
        .into_iter()
        .filter(|(residuo, _)| *residuo > 0.01)
        .map(|(_, v)| v)
        .collect();
    Ok(Json(Value::Array(rows)))
}

async fn import(State(state): State<AppState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let records = body.as_array().cloned().unwrap_or_default();
    let (mut created, mut updated, mut skipped) = (0i64, 0i64, 0i64);
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    for c in &records {
        if str_def(c, "ragioneSociale").trim().is_empty() {
            skipped += 1;
            continue;
        }
        let piva = norm_piva(c);
        let mut existing: Option<i64> = None;
        if let Some(p) = piva.as_deref().filter(|p| p.len() == 11 && p.bytes().all(|b| b.is_ascii_digit())) {
            existing = find_by_piva(&conn, p, None)?;
        }
        if existing.is_none() {
            let rs = str_def(c, "ragioneSociale").to_lowercase().trim().to_string();
            existing = conn
                .query_row(
                    "SELECT id FROM clienti WHERE LOWER(TRIM(ragione_sociale))=?1",
                    [rs],
                    |r| r.get(0),
                )
                .optional()?;
        }
        match existing {
            Some(id) => {
                if patch_existing(&conn, "clienti", id, c, piva.as_deref())? {
                    updated += 1;
                } else {
                    skipped += 1;
                }
            }
            None => {
                conn.execute(
                    "INSERT INTO clienti (ragione_sociale,email,telefono,cellulare,via,cap,citta,provincia,stato,codice_fiscale,p_iva,sdi,pec) \
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                    params![
                        str_def(c, "ragioneSociale").trim(),
                        str_def(c, "email"),
                        str_def(c, "telefono"),
                        str_def(c, "cellulare"),
                        str_def(c, "via"),
                        str_def(c, "cap"),
                        str_def(c, "citta"),
                        str_def(c, "provincia"),
                        import_stato(c),
                        str_def(c, "codiceFiscale"),
                        piva.clone().unwrap_or_default(),
                        str_def(c, "sdi"),
                        str_def(c, "pec"),
                    ],
                )?;
                created += 1;
            }
        }
    }
    Ok(Json(json!({ "created": created, "updated": updated, "skipped": skipped })))
}

// ── Indirizzi ────────────────────────────────────────────────────────────────

async fn indirizzi_list(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT id, cliente_id, nome, via, cap, citta, provincia, stato FROM clienti_indirizzi WHERE cliente_id=?1 ORDER BY id",
    )?;
    let rows = stmt
        .query_map([id], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "clienteId": r.get::<_, i64>(1)?,
                "nome": r.get::<_, Option<String>>(2)?,
                "via": r.get::<_, Option<String>>(3)?,
                "cap": r.get::<_, Option<String>>(4)?,
                "citta": r.get::<_, Option<String>>(5)?,
                "provincia": r.get::<_, Option<String>>(6)?,
                "stato": r.get::<_, Option<String>>(7)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn indirizzi_create(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(a): Json<Value>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    conn.execute(
        "INSERT INTO clienti_indirizzi (cliente_id, nome, via, cap, citta, provincia, stato) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![
            id,
            str_or_def(&a, "nome", "Sede"),
            str_def(&a, "via"),
            str_def(&a, "cap"),
            str_def(&a, "citta"),
            str_def(&a, "provincia"),
            str_or_def(&a, "stato", "Italia"),
        ],
    )?;
    Ok(Json(json!({ "id": conn.last_insert_rowid() })))
}

async fn indirizzi_update(
    State(state): State<AppState>,
    Path((cliente_id, ind_id)): Path<(i64, i64)>,
    Json(a): Json<Value>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    conn.execute(
        "UPDATE clienti_indirizzi SET nome=?1, via=?2, cap=?3, citta=?4, provincia=?5, stato=?6 WHERE id=?7 AND cliente_id=?8",
        params![
            str_or_def(&a, "nome", "Sede"),
            str_def(&a, "via"),
            str_def(&a, "cap"),
            str_def(&a, "citta"),
            str_def(&a, "provincia"),
            str_or_def(&a, "stato", "Italia"),
            ind_id,
            cliente_id,
        ],
    )?;
    Ok(Json(json!({ "success": true })))
}

async fn indirizzi_remove(
    State(state): State<AppState>,
    Path((cliente_id, ind_id)): Path<(i64, i64)>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    conn.execute("UPDATE ddt SET destinazione_id=NULL WHERE destinazione_id=?1", [ind_id])?;
    conn.execute(
        "DELETE FROM clienti_indirizzi WHERE id=?1 AND cliente_id=?2",
        params![ind_id, cliente_id],
    )?;
    Ok(Json(json!({ "success": true })))
}

// ── helper locali ────────────────────────────────────────────────────────────

fn flag(body: &Value, key: &str) -> i64 {
    if matches!(body.get(key), Some(Value::Bool(true))) {
        1
    } else {
        0
    }
}
/// `x || null` per le FK opzionali (0 e assente → NULL, come `|| null` in JS).
fn opt_id(body: &Value, key: &str) -> Option<i64> {
    body.get(key).and_then(Value::as_i64).filter(|&v| v != 0)
}
fn tipo_soggetto(body: &Value) -> String {
    let s = str_def(body, "tipoSoggetto");
    if s.is_empty() {
        "PRIVATO".to_string()
    } else {
        s
    }
}
fn str_or_def(body: &Value, key: &str, d: &str) -> String {
    let s = str_def(body, key);
    if s.is_empty() {
        d.to_string()
    } else {
        s
    }
}

fn find_by_piva(
    conn: &rusqlite::Connection,
    clean: &str,
    exclude: Option<i64>,
) -> rusqlite::Result<Option<i64>> {
    let it = format!("IT{clean}");
    match exclude {
        Some(ex) => conn
            .query_row(
                "SELECT id FROM clienti WHERE (p_iva=?1 OR p_iva=?2) AND id!=?3",
                params![clean, it, ex],
                |r| r.get(0),
            )
            .optional(),
        None => conn
            .query_row(
                "SELECT id FROM clienti WHERE p_iva=?1 OR p_iva=?2",
                params![clean, it],
                |r| r.get(0),
            )
            .optional(),
    }
}

/// GET /api/clienti/:id/esposizione — esposizione creditizia corrente (fatture
/// aperte al netto di incassi/note di credito + ordini cliente aperti) vs fido.
async fn esposizione(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    calcola_esposizione(&conn, id)?
        .map(Json)
        .ok_or_else(|| ApiError::not_found("Cliente non trovato"))
}

fn calcola_esposizione(conn: &rusqlite::Connection, id: i64) -> rusqlite::Result<Option<Value>> {
    let cli: Option<(Option<f64>, i64)> = conn
        .query_row(
            "SELECT fido_massimo, COALESCE(blocco_fido, 0) FROM clienti WHERE id=?1",
            [id],
            |r| Ok((r.get::<_, Option<f64>>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?;
    let Some((fido_massimo, blocco_fido)) = cli else {
        return Ok(None);
    };
    let fatture_aperte: f64 = conn.query_row(
        &format!(
            "SELECT COALESCE(SUM(MAX(0.0,
                COALESCE((SELECT SUM(fr.quantita * fr.prezzo * (1 - COALESCE(fr.sconto,0)/100.0) * (1 + COALESCE(fr.iva,0)/100.0)) FROM fatture_righe fr WHERE fr.fattura_id = f.id), 0)
                - COALESCE((SELECT SUM(pg.importo) FROM pagamenti pg WHERE pg.fattura_id = f.id AND pg.saldato = 1), 0)
                - {SQL_STORNATO}
            )), 0)
            FROM fatture f
            WHERE f.cliente_id = ?1 AND COALESCE(f.stato, '') NOT IN ('PAGATA','ANNULLATA','STORNATA','BOZZA')"
        ),
        [id],
        |r| r.get(0),
    )?;
    let ordini_aperti: f64 = conn.query_row(
        "SELECT COALESCE(SUM(
            COALESCE((SELECT SUM(orr.quantita * orr.prezzo * (1 - COALESCE(orr.sconto,0)/100.0) * (1 + COALESCE(orr.iva,0)/100.0)) FROM ordini_righe orr WHERE orr.ordine_id = o.id), 0)
        ), 0)
        FROM ordini o
        WHERE o.cliente_id = ?1 AND COALESCE(o.tipo, 'CLIENTE') = 'CLIENTE' AND COALESCE(o.stato, '') IN ('APERTO','IN_LAVORAZIONE')",
        [id],
        |r| r.get(0),
    )?;
    let round2 = |v: f64| (v * 100.0).round() / 100.0;
    let fat_r = round2(fatture_aperte);
    let ord_r = round2(ordini_aperti);
    let esp = round2(fat_r + ord_r);
    let fido_eff = fido_massimo.filter(|v| *v > 0.0).map(round2);
    let residuo = fido_eff.map(|f| round2(f - esp));
    Ok(Some(json!({
        "clienteId": id,
        "fidoMassimo": fido_eff,
        "bloccoFido": blocco_fido == 1,
        "fattureAperte": fat_r,
        "ordiniAperti": ord_r,
        "esposizioneAttuale": esp,
        "residuoDisponibile": residuo,
    })))
}

#[cfg(test)]
mod tests_righe_documenti {
    use super::*;

    #[test]
    fn righe_per_documento_su_tutti_i_tipi() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c.execute_batch(
            "INSERT INTO clienti (id, ragione_sociale) VALUES (1, 'A'), (2, 'B');
             INSERT INTO prodotti (id, codice, descrizione) VALUES (10, 'VAS-1', 'Vaso');
             INSERT INTO fatture (id, numero, data_emissione, cliente_id) VALUES (1, '1', '2026-01-01', 1), (2, '2', '2026-01-01', 2);
             INSERT INTO fatture_righe (fattura_id, prodotto_id, descrizione, quantita, unita_misura, variante_taglia, tipo) VALUES
               (1, NULL, 'Riferimento DDT', 0, '', '', 'NOTA'),
               (1, 10, 'Vaso', 3, 'pz', 'L', 'PRODOTTO'),
               (2, 10, 'Vaso', 9, 'pz', '', 'PRODOTTO');
             INSERT INTO ddt (id, numero, data_emissione, cliente_id) VALUES (1, '1', '2026-01-01', 1);
             INSERT INTO ddt_righe (ddt_id, descrizione, quantita) VALUES (1, 'Libero', 2);
             INSERT INTO preventivi (id, numero, data_emissione, cliente_id) VALUES (1, '1', '2026-01-01', 1);
             INSERT INTO preventivi_righe (preventivo_id, descrizione, quantita) VALUES (1, 'P', 1);
             INSERT INTO note_credito (id, numero, data_emissione, cliente_id) VALUES (1, '1', '2026-01-01', 1);
             INSERT INTO note_credito_righe (nota_credito_id, descrizione, quantita) VALUES (1, 'N', 1);
             INSERT INTO ordini (id, numero, data_ordine, cliente_id) VALUES (1, '1', '2026-01-01', 1);
             INSERT INTO ordini_righe (ordine_id, descrizione, quantita) VALUES (1, 'O', 1);",
        )
        .unwrap();
        let f = righe_per_documento(&c, tabelle_documento("fatture").unwrap(), &[1]).unwrap();
        // Solo il cliente chiesto, senza la riga-nota; codice preso dal catalogo.
        assert_eq!(f.as_object().unwrap().len(), 1);
        assert_eq!(f["1"].as_array().unwrap().len(), 1);
        assert_eq!(f["1"][0]["codice"], "VAS-1");
        assert_eq!(f["1"][0]["quantita"], json!(3));
        assert_eq!(f["1"][0]["variante"], "L");
        for tipo in ["ddt", "preventivi", "note-credito", "ordini"] {
            let v = righe_per_documento(&c, tabelle_documento(tipo).unwrap(), &[1, 2]).unwrap();
            assert_eq!(v["1"].as_array().map(|a| a.len()), Some(1), "{tipo}: {v}");
        }
        assert!(tabelle_documento("utenti").is_none());
    }

    #[test]
    fn esposizione_fido_cliente_somma_fatture_aperte_e_ordini() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c.execute_batch(
            "INSERT INTO clienti (id, ragione_sociale, fido_massimo, blocco_fido) VALUES (1, 'Cliente Fido', 1500.0, 1);
             INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato) VALUES (1, '2026/1', '2026-04-01', 1, 'EMESSA');
             INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva) VALUES (1, 'Merce', 10, 100, 22);
             INSERT INTO pagamenti (fattura_id, data_pagamento, importo, saldato) VALUES (1, '2026-04-05', 220.0, 1);
             INSERT INTO ordini (id, numero, data_ordine, cliente_id, tipo, stato) VALUES (1, 'ORD-1', '2026-04-10', 1, 'CLIENTE', 'APERTO');
             INSERT INTO ordini_righe (ordine_id, descrizione, quantita, prezzo, iva) VALUES (1, 'Ordine', 1, 500, 22);",
        )
        .unwrap();
        let e = calcola_esposizione(&c, 1).unwrap().unwrap();
        // Fattura 1220 - 220 pagati = 1000; ordine aperto = 610 -> esposizione 1610 vs fido 1500 -> residuo -110
        assert_eq!(e["fattureAperte"].as_f64().unwrap(), 1000.0);
        assert_eq!(e["ordiniAperti"].as_f64().unwrap(), 610.0);
        assert_eq!(e["esposizioneAttuale"].as_f64().unwrap(), 1610.0);
        assert_eq!(e["residuoDisponibile"].as_f64().unwrap(), -110.0);
        assert!(e["bloccoFido"].as_bool().unwrap());
    }
}
