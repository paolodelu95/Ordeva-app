//! /api/movimenti-magazzino — storico movimenti e giacenza storica a data.
//! Parità con routes/movimentiMagazzino.js.

use std::collections::HashMap;

use axum::{
    extract::{Query, State},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, types::ToSql, types::Value as SqlValue, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::audit::audit;
use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::stock::{adj_giacenza, magazzino_default_id};
use crate::web::{num, oggi, opt_num, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list))
        .route("/storico", get(storico))
        .route("/inventario-foglio", get(inventario_foglio))
        .route("/inventario-sessione", post(inventario_sessione))
}

async fn list(
    State(state): State<AppState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let mut sql = String::from(
        "SELECT m.id, m.data, m.prodotto_id, m.tipo, m.quantita, m.causale, \
                m.documento_tipo, m.documento_id, m.documento_numero, m.cliente_id, m.fornitore_id, m.note, \
                m.variante_taglia, m.variante_colore, \
                COALESCE(p.codice, m.prodotto_codice) AS prodotto_codice, \
                COALESCE(c.ragione_sociale, m.cliente_nome) AS cliente_nome, \
                COALESCE(f.ragione_sociale, m.fornitore_nome) AS fornitore_nome \
         FROM movimenti_magazzino m \
         LEFT JOIN prodotti p ON m.prodotto_id = p.id \
         LEFT JOIN clienti c ON m.cliente_id = c.id \
         LEFT JOIN fornitori f ON m.fornitore_id = f.id WHERE 1=1",
    );
    let mut binds: Vec<SqlValue> = Vec::new();
    let add = |cond: &str, val: String, sql: &mut String, binds: &mut Vec<SqlValue>| {
        sql.push_str(cond);
        binds.push(SqlValue::Text(val));
    };
    if let Some(v) = nonempty(&q, "prodottoId") { add(" AND m.prodotto_id=?", v, &mut sql, &mut binds); }
    if let Some(v) = nonempty(&q, "clienteId") { add(" AND m.cliente_id=?", v, &mut sql, &mut binds); }
    if let Some(v) = nonempty(&q, "tipo") { add(" AND m.tipo=?", v, &mut sql, &mut binds); }
    if let Some(v) = nonempty(&q, "causale") { add(" AND m.causale=?", v, &mut sql, &mut binds); }
    if let Some(v) = nonempty(&q, "anno") { add(" AND strftime('%Y', m.data)=?", v, &mut sql, &mut binds); }
    if let Some(v) = nonempty(&q, "mese") {
        let mm = format!("{:0>2}", v);
        add(" AND strftime('%m', m.data)=?", mm, &mut sql, &mut binds);
    }
    if let Some(v) = nonempty(&q, "dataFrom") { add(" AND m.data >= ?", v, &mut sql, &mut binds); }
    if let Some(v) = nonempty(&q, "dataTo") { add(" AND m.data <= ?", v, &mut sql, &mut binds); }
    sql.push_str(" ORDER BY m.data DESC, m.id DESC");

    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(&sql)?;
    let p: Vec<&dyn ToSql> = binds.iter().map(|v| v as &dyn ToSql).collect();
    let rows = stmt
        .query_map(p.as_slice(), |r| {
            Ok(json!({
                "id": r.get::<_, i64>("id")?,
                "data": r.get::<_, Option<String>>("data")?,
                "prodottoId": r.get::<_, Option<i64>>("prodotto_id")?,
                "prodottoCodice": r.get::<_, Option<String>>("prodotto_codice")?,
                "tipo": r.get::<_, Option<String>>("tipo")?,
                "quantita": opt_num(r.get::<_, Option<f64>>("quantita")?),
                "causale": r.get::<_, Option<String>>("causale")?,
                "documentoTipo": r.get::<_, Option<String>>("documento_tipo")?,
                "documentoId": r.get::<_, Option<i64>>("documento_id")?,
                "documentoNumero": r.get::<_, Option<String>>("documento_numero")?,
                "clienteId": r.get::<_, Option<i64>>("cliente_id")?,
                "clienteNome": r.get::<_, Option<String>>("cliente_nome")?,
                "fornitoreId": r.get::<_, Option<i64>>("fornitore_id")?,
                "fornitoreNome": r.get::<_, Option<String>>("fornitore_nome")?,
                "note": r.get::<_, Option<String>>("note")?,
                "varianteTaglia": r.get::<_, Option<String>>("variante_taglia")?.unwrap_or_default(),
                "varianteColore": r.get::<_, Option<String>>("variante_colore")?.unwrap_or_default(),
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn storico(
    State(state): State<AppState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let data = match nonempty(&q, "data") {
        Some(d) => d,
        None => return Err(ApiError::bad_request("Parametro data richiesto (YYYY-MM-DD)")),
    };
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare(
        "SELECT p.id, p.codice, p.categoria, p.unita_misura, p.soglia_minima, \
           ROUND(p.quantita \
             + COALESCE(SUM(CASE WHEN m.tipo='SCARICO' AND m.data > ?1 THEN m.quantita ELSE 0 END), 0) \
             - COALESCE(SUM(CASE WHEN m.tipo='CARICO'  AND m.data > ?2 THEN m.quantita ELSE 0 END), 0), 4) AS quantita_storica \
         FROM prodotti p LEFT JOIN movimenti_magazzino m ON m.prodotto_id = p.id \
         GROUP BY p.id ORDER BY p.codice",
    )?;
    let rows = stmt
        .query_map([&data, &data], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "codice": r.get::<_, Option<String>>(1)?,
                "categoria": r.get::<_, Option<String>>(2)?,
                "unitaMisura": r.get::<_, Option<String>>(3)?,
                "sogliaMinima": opt_num(r.get::<_, Option<f64>>(4)?),
                "quantita": opt_num(r.get::<_, Option<f64>>(5)?),
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

fn nonempty(q: &HashMap<String, String>, k: &str) -> Option<String> {
    q.get(k).filter(|s| !s.is_empty()).cloned()
}

// ── Inventario fisico guidato ────────────────────────────────────────────────

async fn inventario_foglio(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let rows = carica_foglio_inventario(&conn)?;
    Ok(Json(Value::Array(rows)))
}

fn carica_foglio_inventario(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, codice, descrizione, categoria, barcode, unita_misura,
                COALESCE(quantita, 0) AS quantita,
                COALESCE(prezzo_acquisto, prezzo, 0) AS costo_unit,
                COALESCE(ha_varianti, 0) AS ha_varianti
         FROM prodotti
         ORDER BY COALESCE(categoria, '') COLLATE NOCASE, codice COLLATE NOCASE",
    )?;
    let prods = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                r.get::<_, Option<String>>(5)?.unwrap_or_else(|| "pz".into()),
                r.get::<_, f64>(6)?,
                r.get::<_, f64>(7)?,
                r.get::<_, i64>(8)? != 0,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut vstmt = conn.prepare(
        "SELECT id, taglia, colore, barcode, COALESCE(quantita, 0)
         FROM prodotto_varianti WHERE prodotto_id = ?1
         ORDER BY taglia COLLATE NOCASE, colore COLLATE NOCASE",
    )?;

    for (pid, codice, descrizione, categoria, barcode, um, qta, costo, ha_var) in prods {
        let mut emitted_var = false;
        if ha_var {
            let vars = vstmt
                .query_map([pid], |vr| {
                    Ok((
                        vr.get::<_, i64>(0)?,
                        vr.get::<_, Option<String>>(1)?.unwrap_or_default(),
                        vr.get::<_, Option<String>>(2)?.unwrap_or_default(),
                        vr.get::<_, Option<String>>(3)?.unwrap_or_default(),
                        vr.get::<_, f64>(4)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            for (vid, taglia, colore, vbar, vqta) in vars {
                emitted_var = true;
                out.push(json!({
                    "prodottoId": pid,
                    "varianteId": vid,
                    "codice": codice,
                    "descrizione": descrizione,
                    "categoria": categoria,
                    "barcode": if !vbar.is_empty() { vbar } else { barcode.clone() },
                    "taglia": taglia,
                    "colore": colore,
                    "unitaMisura": um,
                    "giacenza": num(vqta),
                    "prezzoAcquisto": num(costo),
                }));
            }
        }
        if !emitted_var {
            out.push(json!({
                "prodottoId": pid,
                "varianteId": Value::Null,
                "codice": codice,
                "descrizione": descrizione,
                "categoria": categoria,
                "barcode": barcode,
                "taglia": "",
                "colore": "",
                "unitaMisura": um,
                "giacenza": num(qta),
                "prezzoAcquisto": num(costo),
            }));
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
struct InventarioRigaReq {
    #[serde(rename = "prodottoId")]
    prodotto_id: i64,
    #[serde(rename = "varianteId", default)]
    variante_id: Option<i64>,
    contato: f64,
}

#[derive(Deserialize)]
struct InventarioSessioneReq {
    #[serde(default)]
    data: Option<String>,
    #[serde(default)]
    note: Option<String>,
    righe: Vec<InventarioRigaReq>,
}

async fn inventario_sessione(
    State(state): State<AppState>,
    Json(b): Json<InventarioSessioneReq>,
) -> ApiResult<Json<Value>> {
    if b.righe.is_empty() {
        return Err(ApiError::bad_request("Nessuna riga conteggiata"));
    }
    if b.righe.len() > 5000 {
        return Err(ApiError::bad_request("Troppi articoli in una sessione (max 5000)"));
    }
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let tx = guard.transaction().map_err(ApiError::from)?;
    let res = applica_sessione_tx(&tx, &b)?;
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(res))
}

fn applica_sessione_tx(tx: &Connection, b: &InventarioSessioneReq) -> ApiResult<Value> {
    let data = b
        .data
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(oggi);
    let extra_note = b.note.as_deref().unwrap_or("").trim();
    let note_mov: String = if extra_note.is_empty() {
        "Inventario fisico".to_string()
    } else {
        format!("Inventario fisico — {extra_note}").chars().take(500).collect()
    };
    let mag = magazzino_default_id(tx)?;

    let mut rettificati = 0i64;
    let mut invariati = 0i64;
    let mut delta_pezzi = 0.0f64;
    let mut delta_valore = 0.0f64;

    for r in &b.righe {
        if !r.contato.is_finite() || r.contato < 0.0 {
            return Err(ApiError::bad_request("Quantità contata non valida"));
        }
        let prod_row: Option<(String, f64, f64)> = tx
            .query_row(
                "SELECT COALESCE(codice, ''), COALESCE(quantita, 0), COALESCE(prezzo_acquisto, prezzo, 0)
                 FROM prodotti WHERE id = ?1",
                [r.prodotto_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        let Some((codice, prod_qta, costo_unit)) = prod_row else {
            return Err(ApiError::not_found(format!("Prodotto #{} non trovato", r.prodotto_id)));
        };

        if let Some(vid) = r.variante_id {
            let var_row: Option<(f64, String, String)> = tx
                .query_row(
                    "SELECT COALESCE(quantita, 0), COALESCE(taglia, ''), COALESCE(colore, '')
                     FROM prodotto_varianti WHERE id = ?1 AND prodotto_id = ?2",
                    params![vid, r.prodotto_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?;
            let Some((cur, taglia, colore)) = var_row else {
                return Err(ApiError::not_found(format!("Variante #{vid} non trovata")));
            };
            let delta = ((r.contato - cur) * 10000.0).round() / 10000.0;
            if delta.abs() < 1e-9 {
                invariati += 1;
                continue;
            }
            tx.execute(
                "UPDATE prodotto_varianti SET quantita = ?1 WHERE id = ?2",
                params![r.contato, vid],
            )?;
            tx.execute(
                "UPDATE prodotti SET quantita = COALESCE((SELECT SUM(quantita) FROM prodotto_varianti WHERE prodotto_id = ?1), 0) WHERE id = ?1",
                [r.prodotto_id],
            )?;
            tx.execute(
                "INSERT INTO movimenti_magazzino
                 (data, prodotto_id, prodotto_codice, tipo, quantita, causale, note, variante_id, variante_taglia, variante_colore, magazzino_id)
                 VALUES (?1,?2,?3,?4,?5,'RETTIFICA',?6,?7,?8,?9,?10)",
                params![
                    data,
                    r.prodotto_id,
                    codice,
                    if delta > 0.0 { "CARICO" } else { "SCARICO" },
                    delta.abs(),
                    note_mov,
                    vid,
                    taglia,
                    colore,
                    mag,
                ],
            )?;
            adj_giacenza(tx, r.prodotto_id, Some(vid), mag, "", "", delta)?;
            rettificati += 1;
            delta_pezzi += delta;
            delta_valore += delta * costo_unit;
        } else {
            let delta = ((r.contato - prod_qta) * 10000.0).round() / 10000.0;
            if delta.abs() < 1e-9 {
                invariati += 1;
                continue;
            }
            tx.execute(
                "UPDATE prodotti SET quantita = ?1 WHERE id = ?2",
                params![r.contato, r.prodotto_id],
            )?;
            tx.execute(
                "INSERT INTO movimenti_magazzino
                 (data, prodotto_id, prodotto_codice, tipo, quantita, causale, note, magazzino_id)
                 VALUES (?1,?2,?3,?4,?5,'RETTIFICA',?6,?7)",
                params![
                    data,
                    r.prodotto_id,
                    codice,
                    if delta > 0.0 { "CARICO" } else { "SCARICO" },
                    delta.abs(),
                    note_mov,
                    mag,
                ],
            )?;
            adj_giacenza(tx, r.prodotto_id, None, mag, "", "", delta)?;
            rettificati += 1;
            delta_pezzi += delta;
            delta_valore += delta * costo_unit;
        }
    }

    let delta_pezzi_r = (delta_pezzi * 1000.0).round() / 1000.0;
    let delta_valore_r = (delta_valore * 100.0).round() / 100.0;
    let summary = json!({
        "ok": true,
        "rettificati": rettificati,
        "invariati": invariati,
        "deltaPezzi": delta_pezzi_r,
        "deltaValore": delta_valore_r,
    });
    audit(tx, "inventario", 0, "CREATE", &summary);
    Ok(summary)
}

#[cfg(test)]
mod inventario_tests {
    use super::*;

    #[test]
    fn sessione_inventario_applica_rettifiche_atomiche_e_calcola_delta_valore() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        conn.execute("INSERT INTO magazzini (id, nome, predefinito) VALUES (1, 'Sede', 1)", []).unwrap();
        conn.execute(
            "INSERT INTO prodotti (id, codice, descrizione, quantita, prezzo, prezzo_acquisto, ha_varianti)
             VALUES (1, 'ART-1', 'Articolo Uno', 10, 50, 20, 0),
                    (2, 'ART-2', 'Articolo Due', 5, 100, 40, 0),
                    (3, 'MAG-1', 'Maglia', 8, 30, 10, 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO prodotto_varianti (id, prodotto_id, taglia, colore, quantita, barcode)
             VALUES (10, 3, 'M', 'Blu', 3, '800111'),
                    (11, 3, 'L', 'Blu', 5, '800222')",
            [],
        )
        .unwrap();

        let foglio = carica_foglio_inventario(&conn).unwrap();
        // 2 prodotti semplici + 2 varianti = 4 righe
        assert_eq!(foglio.len(), 4);

        let req = InventarioSessioneReq {
            data: Some("2026-04-16".into()),
            note: Some("Conta annuale".into()),
            righe: vec![
                // ART-1: 10 -> 12 (+2 pz, +40€)
                InventarioRigaReq { prodotto_id: 1, variante_id: None, contato: 12.0 },
                // ART-2: 5 -> 5 (invariato)
                InventarioRigaReq { prodotto_id: 2, variante_id: None, contato: 5.0 },
                // MAG-1 M: 3 -> 1 (-2 pz, -20€)
                InventarioRigaReq { prodotto_id: 3, variante_id: Some(10), contato: 1.0 },
            ],
        };
        let tx = conn.transaction().unwrap();
        let esito = applica_sessione_tx(&tx, &req).unwrap();
        tx.commit().unwrap();

        assert_eq!(esito["rettificati"].as_i64().unwrap(), 2);
        assert_eq!(esito["invariati"].as_i64().unwrap(), 1);
        assert_eq!(esito["deltaPezzi"].as_f64().unwrap(), 0.0);
        assert_eq!(esito["deltaValore"].as_f64().unwrap(), 20.0);

        let q1: f64 = conn.query_row("SELECT quantita FROM prodotti WHERE id=1", [], |r| r.get(0)).unwrap();
        let q3: f64 = conn.query_row("SELECT quantita FROM prodotti WHERE id=3", [], |r| r.get(0)).unwrap();
        let qv10: f64 = conn.query_row("SELECT quantita FROM prodotto_varianti WHERE id=10", [], |r| r.get(0)).unwrap();
        let n_mov: i64 = conn.query_row("SELECT COUNT(*) FROM movimenti_magazzino WHERE causale='RETTIFICA'", [], |r| r.get(0)).unwrap();
        assert_eq!(q1, 12.0);
        assert_eq!(qv10, 1.0);
        assert_eq!(q3, 6.0); // 1 + 5
        assert_eq!(n_mov, 2);
    }
}
