//! /api/commesse — gestione commesse/progetti con marginalità reale
//! (ricavi fatturati al netto delle note di credito, meno costi da acquisti e costi diretti/ore).

use axum::{
    extract::{Path, State},
    routing::{delete, get, post},
    Json, Router,
};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::web::{num, oggi, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/:id", get(get_one).put(update).delete(remove))
        .route("/:id/costi", post(add_costo))
        .route("/:id/costi/:costo_id", delete(remove_costo))
}

#[derive(Deserialize)]
struct CommessaReq {
    #[serde(default)]
    codice: String,
    nome: String,
    #[serde(rename = "clienteId", default)]
    cliente_id: Option<i64>,
    #[serde(default)]
    stato: Option<String>,
    #[serde(rename = "dataInizio", default)]
    data_inizio: Option<String>,
    #[serde(rename = "dataFinePrevista", default)]
    data_fine_prevista: Option<String>,
    #[serde(default)]
    budget: Option<f64>,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Deserialize)]
struct CostoReq {
    #[serde(default)]
    data: Option<String>,
    #[serde(default)]
    tipo: Option<String>,
    descrizione: String,
    #[serde(default)]
    quantita: Option<f64>,
    #[serde(rename = "costoUnitario", default)]
    costo_unitario: Option<f64>,
    #[serde(default)]
    note: Option<String>,
}

fn normalizza_stato(s: &str) -> &'static str {
    match s.to_ascii_uppercase().as_str() {
        "APERTA" => "APERTA",
        "SOSPESA" => "SOSPESA",
        "CONCLUSA" => "CONCLUSA",
        "ANNULLATA" => "ANNULLATA",
        _ => "IN_CORSO",
    }
}

fn normalizza_tipo_costo(s: &str) -> &'static str {
    match s.to_ascii_uppercase().as_str() {
        "SPESA" => "SPESA",
        "MATERIALE" => "MATERIALE",
        "ALTRO" => "ALTRO",
        _ => "ORE",
    }
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn next_codice(conn: &Connection) -> String {
    let year = &oggi()[..4];
    let prefix = format!("COM-{year}-");
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM commesse WHERE codice LIKE ?1",
            params![format!("{prefix}%")],
            |r| r.get(0),
        )
        .unwrap_or(0);
    format!("{prefix}{:03}", count + 1)
}

fn load_commessa_row(conn: &Connection, id: i64) -> rusqlite::Result<Option<Value>> {
    let sql = "
        SELECT c.id, c.codice, c.nome, c.cliente_id, cl.ragione_sociale AS cliente_nome,
               c.stato, c.data_inizio, c.data_fine_prevista, c.budget, c.note, c.created_at,
               COALESCE((
                   SELECT SUM(fr.quantita * fr.prezzo * (1 - COALESCE(fr.sconto, 0)/100.0))
                   FROM fatture f
                   JOIN fatture_righe fr ON fr.fattura_id = f.id
                   WHERE f.commessa_id = c.id AND COALESCE(f.stato, '') NOT IN ('ANNULLATA')
               ), 0)
               - COALESCE((
                   SELECT SUM(nr.quantita * nr.prezzo * (1 - COALESCE(nr.sconto, 0)/100.0))
                   FROM note_credito nc
                   JOIN note_credito_righe nr ON nr.nota_credito_id = nc.id
                   WHERE nc.commessa_id = c.id AND COALESCE(nc.stato, '') NOT IN ('ANNULLATA')
               ), 0) AS ricavi,
               COALESCE((
                   SELECT SUM(ar.quantita * ar.prezzo * (1 - COALESCE(ar.sconto, 0)/100.0))
                   FROM acquisti a
                   JOIN acquisti_righe ar ON ar.acquisto_id = a.id
                   WHERE a.commessa_id = c.id AND COALESCE(a.stato, '') NOT IN ('ANNULLATO', 'ANNULLATA')
               ), 0) AS costi_acquisti,
               COALESCE((
                   SELECT SUM(cc.quantita * cc.costo_unitario)
                   FROM commesse_costi cc
                   WHERE cc.commessa_id = c.id
               ), 0) AS costi_diretti,
               (SELECT COUNT(*) FROM preventivi WHERE commessa_id = c.id)
               + (SELECT COUNT(*) FROM ordini WHERE commessa_id = c.id)
               + (SELECT COUNT(*) FROM ddt WHERE commessa_id = c.id)
               + (SELECT COUNT(*) FROM fatture WHERE commessa_id = c.id)
               + (SELECT COUNT(*) FROM acquisti WHERE commessa_id = c.id)
               + (SELECT COUNT(*) FROM note_credito WHERE commessa_id = c.id) AS num_documenti
        FROM commesse c
        LEFT JOIN clienti cl ON cl.id = c.cliente_id
        WHERE c.id = ?1
    ";
    let mut stmt = conn.prepare(sql)?;
    let mut rows = stmt.query_map(params![id], map_commessa_row)?;
    match rows.next() {
        Some(Ok(v)) => Ok(Some(v)),
        Some(Err(e)) => Err(e),
        None => Ok(None),
    }
}

fn map_commessa_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let ricavi = round2(r.get::<_, f64>("ricavi").unwrap_or(0.0));
    let costi_acquisti = round2(r.get::<_, f64>("costi_acquisti").unwrap_or(0.0));
    let costi_diretti = round2(r.get::<_, f64>("costi_diretti").unwrap_or(0.0));
    let costi_totali = round2(costi_acquisti + costi_diretti);
    let margine = round2(ricavi - costi_totali);
    let margine_perc = if ricavi.abs() > 0.005 {
        round2((margine / ricavi) * 100.0)
    } else {
        0.0
    };
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "codice": r.get::<_, String>("codice")?,
        "nome": r.get::<_, String>("nome")?,
        "clienteId": r.get::<_, Option<i64>>("cliente_id")?,
        "clienteNome": r.get::<_, Option<String>>("cliente_nome")?,
        "stato": r.get::<_, String>("stato")?,
        "dataInizio": r.get::<_, Option<String>>("data_inizio")?.unwrap_or_default(),
        "dataFinePrevista": r.get::<_, Option<String>>("data_fine_prevista")?.unwrap_or_default(),
        "budget": num(r.get::<_, Option<f64>>("budget")?.unwrap_or(0.0)),
        "note": r.get::<_, Option<String>>("note")?.unwrap_or_default(),
        "createdAt": r.get::<_, Option<String>>("created_at")?,
        "ricavi": ricavi,
        "costiAcquisti": costi_acquisti,
        "costiDiretti": costi_diretti,
        "costiTotali": costi_totali,
        "margine": margine,
        "marginePerc": margine_perc,
        "numDocumenti": r.get::<_, i64>("num_documenti").unwrap_or(0),
    }))
}

async fn list(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT c.id, c.codice, c.nome, c.cliente_id, cl.ragione_sociale AS cliente_nome,
                c.stato, c.data_inizio, c.data_fine_prevista, c.budget, c.note, c.created_at,
                COALESCE((
                    SELECT SUM(fr.quantita * fr.prezzo * (1 - COALESCE(fr.sconto, 0)/100.0))
                    FROM fatture f
                    JOIN fatture_righe fr ON fr.fattura_id = f.id
                    WHERE f.commessa_id = c.id AND COALESCE(f.stato, '') NOT IN ('ANNULLATA')
                ), 0)
                - COALESCE((
                    SELECT SUM(nr.quantita * nr.prezzo * (1 - COALESCE(nr.sconto, 0)/100.0))
                    FROM note_credito nc
                    JOIN note_credito_righe nr ON nr.nota_credito_id = nc.id
                    WHERE nc.commessa_id = c.id AND COALESCE(nc.stato, '') NOT IN ('ANNULLATA')
                ), 0) AS ricavi,
                COALESCE((
                    SELECT SUM(ar.quantita * ar.prezzo * (1 - COALESCE(ar.sconto, 0)/100.0))
                    FROM acquisti a
                    JOIN acquisti_righe ar ON ar.acquisto_id = a.id
                    WHERE a.commessa_id = c.id AND COALESCE(a.stato, '') NOT IN ('ANNULLATO', 'ANNULLATA')
                ), 0) AS costi_acquisti,
                COALESCE((
                    SELECT SUM(cc.quantita * cc.costo_unitario)
                    FROM commesse_costi cc
                    WHERE cc.commessa_id = c.id
                ), 0) AS costi_diretti,
                (SELECT COUNT(*) FROM preventivi WHERE commessa_id = c.id)
                + (SELECT COUNT(*) FROM ordini WHERE commessa_id = c.id)
                + (SELECT COUNT(*) FROM ddt WHERE commessa_id = c.id)
                + (SELECT COUNT(*) FROM fatture WHERE commessa_id = c.id)
                + (SELECT COUNT(*) FROM acquisti WHERE commessa_id = c.id)
                + (SELECT COUNT(*) FROM note_credito WHERE commessa_id = c.id) AS num_documenti
         FROM commesse c
         LEFT JOIN clienti cl ON cl.id = c.cliente_id
         ORDER BY CASE c.stato WHEN 'IN_CORSO' THEN 0 WHEN 'APERTA' THEN 1 WHEN 'SOSPESA' THEN 2 WHEN 'CONCLUSA' THEN 3 ELSE 4 END,
                  c.id DESC",
    )?;
    let rows = stmt.query_map([], map_commessa_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn get_one(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let Some(mut base) = load_commessa_row(&conn, id)? else {
        return Err(ApiError::not_found("Commessa non trovata"));
    };

    let mut stmt_costi = conn.prepare(
        "SELECT id, commessa_id, data, tipo, descrizione, quantita, costo_unitario, note
         FROM commesse_costi WHERE commessa_id = ?1 ORDER BY data DESC, id DESC",
    )?;
    let costi: Vec<Value> = stmt_costi
        .query_map(params![id], |r| {
            let q = r.get::<_, f64>(5)?;
            let cu = r.get::<_, f64>(6)?;
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "commessaId": r.get::<_, i64>(1)?,
                "data": r.get::<_, String>(2)?,
                "tipo": r.get::<_, String>(3)?,
                "descrizione": r.get::<_, String>(4)?,
                "quantita": q,
                "costoUnitario": cu,
                "totale": round2(q * cu),
                "note": r.get::<_, Option<String>>(7)?.unwrap_or_default(),
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt_docs = conn.prepare(
        "SELECT 'PREVENTIVO' AS tipo, p.id, p.numero, p.data_emissione AS data, p.stato,
                COALESCE((SELECT SUM(r.quantita * r.prezzo * (1 - COALESCE(r.sconto,0)/100.0)) FROM preventivi_righe r WHERE r.preventivo_id = p.id), 0) AS totale
         FROM preventivi p WHERE p.commessa_id = ?1
         UNION ALL
         SELECT 'ORDINE' AS tipo, o.id, o.numero, o.data_ordine AS data, o.stato,
                COALESCE((SELECT SUM(r.quantita * r.prezzo * (1 - COALESCE(r.sconto,0)/100.0)) FROM ordini_righe r WHERE r.ordine_id = o.id), 0) AS totale
         FROM ordini o WHERE o.commessa_id = ?1
         UNION ALL
         SELECT 'DDT' AS tipo, d.id, d.numero, d.data_emissione AS data, d.stato,
                COALESCE((SELECT SUM(r.quantita * r.prezzo * (1 - COALESCE(r.sconto,0)/100.0)) FROM ddt_righe r WHERE r.ddt_id = d.id), 0) AS totale
         FROM ddt d WHERE d.commessa_id = ?1
         UNION ALL
         SELECT 'FATTURA' AS tipo, f.id, f.numero, f.data_emissione AS data, f.stato,
                COALESCE((SELECT SUM(r.quantita * r.prezzo * (1 - COALESCE(r.sconto,0)/100.0)) FROM fatture_righe r WHERE r.fattura_id = f.id), 0) AS totale
         FROM fatture f WHERE f.commessa_id = ?1
         UNION ALL
         SELECT 'ACQUISTO' AS tipo, a.id, a.numero, a.data_emissione AS data, a.stato,
                COALESCE((SELECT SUM(r.quantita * r.prezzo * (1 - COALESCE(r.sconto,0)/100.0)) FROM acquisti_righe r WHERE r.acquisto_id = a.id), 0) AS totale
         FROM acquisti a WHERE a.commessa_id = ?1
         ORDER BY data DESC, id DESC",
    )?;
    let documenti: Vec<Value> = stmt_docs
        .query_map(params![id], |r| {
            Ok(json!({
                "tipo": r.get::<_, String>(0)?,
                "id": r.get::<_, i64>(1)?,
                "numero": r.get::<_, String>(2)?,
                "data": r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                "stato": r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                "totale": round2(r.get::<_, f64>(5).unwrap_or(0.0)),
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    if let Some(obj) = base.as_object_mut() {
        obj.insert("costi".into(), Value::Array(costi));
        obj.insert("documenti".into(), Value::Array(documenti));
    }
    Ok(Json(base))
}

async fn create(State(state): State<AppState>, Json(b): Json<CommessaReq>) -> ApiResult<Json<Value>> {
    let nome = b.nome.trim();
    if nome.is_empty() {
        return Err(ApiError::bad_request("Nome commessa obbligatorio"));
    }
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let codice = if b.codice.trim().is_empty() {
        next_codice(&conn)
    } else {
        b.codice.trim().to_string()
    };
    let stato = normalizza_stato(b.stato.as_deref().unwrap_or("IN_CORSO"));
    let data_inizio = b.data_inizio.filter(|s| !s.trim().is_empty()).unwrap_or_else(oggi);
    let data_fine = b.data_fine_prevista.unwrap_or_default();
    let budget = b.budget.unwrap_or(0.0).max(0.0);
    let note = b.note.unwrap_or_default();

    conn.execute(
        "INSERT INTO commesse (codice, nome, cliente_id, stato, data_inizio, data_fine_prevista, budget, note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![codice, nome, b.cliente_id, stato, data_inizio, data_fine, budget, note],
    )?;
    let id = conn.last_insert_rowid();
    Ok(Json(json!({ "id": id, "codice": codice })))
}

async fn update(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<CommessaReq>,
) -> ApiResult<Json<Value>> {
    let nome = b.nome.trim();
    if nome.is_empty() {
        return Err(ApiError::bad_request("Nome commessa obbligatorio"));
    }
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let stato = normalizza_stato(b.stato.as_deref().unwrap_or("IN_CORSO"));
    let codice = b.codice.trim();
    let changed = conn.execute(
        "UPDATE commesse
         SET codice = CASE WHEN ?1 != '' THEN ?1 ELSE codice END,
             nome = ?2, cliente_id = ?3, stato = ?4,
             data_inizio = COALESCE(?5, data_inizio),
             data_fine_prevista = COALESCE(?6, data_fine_prevista),
             budget = COALESCE(?7, budget),
             note = COALESCE(?8, note)
         WHERE id = ?9",
        params![codice, nome, b.cliente_id, stato, b.data_inizio, b.data_fine_prevista, b.budget, b.note, id],
    )?;
    if changed == 0 {
        return Err(ApiError::not_found("Commessa non trovata"));
    }
    Ok(Json(json!({ "ok": true })))
}

async fn remove(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let tx = conn.unchecked_transaction()?;
    for table in ["preventivi", "ordini", "ddt", "fatture", "acquisti", "note_credito"] {
        tx.execute(&format!("UPDATE {table} SET commessa_id = NULL WHERE commessa_id = ?1"), params![id])?;
    }
    tx.execute("DELETE FROM commesse_costi WHERE commessa_id = ?1", params![id])?;
    let changed = tx.execute("DELETE FROM commesse WHERE id = ?1", params![id])?;
    tx.commit()?;
    if changed == 0 {
        return Err(ApiError::not_found("Commessa non trovata"));
    }
    Ok(Json(json!({ "ok": true })))
}

async fn add_costo(
    State(state): State<AppState>,
    Path(commessa_id): Path<i64>,
    Json(b): Json<CostoReq>,
) -> ApiResult<Json<Value>> {
    let descr = b.descrizione.trim();
    if descr.is_empty() {
        return Err(ApiError::bad_request("Descrizione costo obbligatoria"));
    }
    let quantita = b.quantita.unwrap_or(1.0);
    let costo_unit = b.costo_unitario.unwrap_or(0.0);
    if quantita <= 0.0 || costo_unit < 0.0 {
        return Err(ApiError::bad_request("Quantità o costo unitario non validi"));
    }
    let tipo = normalizza_tipo_costo(b.tipo.as_deref().unwrap_or("ORE"));
    let data = b.data.filter(|s| !s.trim().is_empty()).unwrap_or_else(oggi);
    let note = b.note.unwrap_or_default();

    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let exists: i64 = conn
        .query_row("SELECT COUNT(*) FROM commesse WHERE id = ?1", params![commessa_id], |r| r.get(0))
        .unwrap_or(0);
    if exists == 0 {
        return Err(ApiError::not_found("Commessa non trovata"));
    }
    conn.execute(
        "INSERT INTO commesse_costi (commessa_id, data, tipo, descrizione, quantita, costo_unitario, note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![commessa_id, data, tipo, descr, quantita, costo_unit, note],
    )?;
    let id = conn.last_insert_rowid();
    Ok(Json(json!({ "id": id, "totale": round2(quantita * costo_unit) })))
}

async fn remove_costo(
    State(state): State<AppState>,
    Path((commessa_id, costo_id)): Path<(i64, i64)>,
) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let changed = conn.execute(
        "DELETE FROM commesse_costi WHERE id = ?1 AND commessa_id = ?2",
        params![costo_id, commessa_id],
    )?;
    if changed == 0 {
        return Err(ApiError::not_found("Costo commessa non trovato"));
    }
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marginalita_commessa_calcola_ricavi_meno_acquisti_e_costi_diretti() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../schema/tenant.sql")).unwrap();

        conn.execute("INSERT INTO clienti (ragione_sociale) VALUES ('Alfa S.r.l.')", []).unwrap();
        let cid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fornitori (ragione_sociale) VALUES ('Fornitore Uno')", []).unwrap();
        let fid = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO commesse (codice, nome, cliente_id, stato, budget) VALUES ('COM-2026-001', 'Impianto Nord', ?1, 'IN_CORSO', 5000)",
            params![cid],
        )
        .unwrap();
        let commessa_id = conn.last_insert_rowid();

        // Fattura imponibile 2000€ (10 x 200)
        conn.execute(
            "INSERT INTO fatture (numero, data_emissione, cliente_id, stato, commessa_id) VALUES ('2026/0001', '2026-04-10', ?1, 'EMESSA', ?2)",
            params![cid, commessa_id],
        )
        .unwrap();
        let fat_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva) VALUES (?1, 'Installazione', 10, 200, 22)",
            params![fat_id],
        )
        .unwrap();

        // Acquisto imponibile 600€ (3 x 200)
        conn.execute(
            "INSERT INTO acquisti (numero, data_emissione, fornitore_id, stato, commessa_id) VALUES ('ACQ-1', '2026-04-08', ?1, 'RICEVUTA', ?2)",
            params![fid, commessa_id],
        )
        .unwrap();
        let acq_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO acquisti_righe (acquisto_id, descrizione, quantita, prezzo, iva) VALUES (?1, 'Cavi', 3, 200, 22)",
            params![acq_id],
        )
        .unwrap();

        // Costo diretto: 8 ore x 50€ = 400€
        conn.execute(
            "INSERT INTO commesse_costi (commessa_id, data, tipo, descrizione, quantita, costo_unitario) VALUES (?1, '2026-04-09', 'ORE', 'Tecnico in cantiere', 8, 50)",
            params![commessa_id],
        )
        .unwrap();

        let row = load_commessa_row(&conn, commessa_id).unwrap().unwrap();
        assert_eq!(row["ricavi"].as_f64().unwrap(), 2000.0);
        assert_eq!(row["costiAcquisti"].as_f64().unwrap(), 600.0);
        assert_eq!(row["costiDiretti"].as_f64().unwrap(), 400.0);
        assert_eq!(row["costiTotali"].as_f64().unwrap(), 1000.0);
        assert_eq!(row["margine"].as_f64().unwrap(), 1000.0);
        assert_eq!(row["marginePerc"].as_f64().unwrap(), 50.0);
        assert_eq!(row["numDocumenti"].as_i64().unwrap(), 2);
    }
}
