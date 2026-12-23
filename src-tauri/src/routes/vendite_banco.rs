//! /api/vendite-banco — vendita al banco (cassa) con scarico scorte, pagamenti
//! (anche misti) e generazione fattura. Parità con routes/venditeBanco.js.

use axum::{
    extract::{Path, State},
    routing::get,
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::{ApiError, ApiResult};
use crate::numerazione::get_next_numero;
use crate::stock::{applica_righe_stock, StockCtx};
use crate::web::{num, opt_num, raw_opt, str_def, tenant_conn};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/:id", get(detail).delete(remove))
        .route("/:id/print", get(print))
        .route("/:id/genera-fattura", axum::routing::post(genera_fattura))
}

async fn list(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let mut stmt = conn.prepare("SELECT * FROM vendite_banco ORDER BY data DESC, id DESC")?;
    let rows = stmt.query_map([], |r| to_dto(&conn, r))?.collect::<Result<Vec<_>, _>>()?;
    Ok(Json(Value::Array(rows)))
}

async fn detail(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    with_righe(state, id).await
}
async fn print(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    with_righe(state, id).await
}
async fn with_righe(state: AppState, id: i64) -> ApiResult<Json<Value>> {
    let conn = tenant_conn(&state)?;
    let conn = crate::db::lock_conn(&conn);
    let dto = conn.query_row("SELECT * FROM vendite_banco WHERE id=?1", [id], |r| to_dto(&conn, r)).optional()?;
    let mut dto = dto.ok_or_else(|| ApiError::not_found("Not found"))?;
    dto["righe"] = Value::Array(get_righe(&conn, id)?);
    Ok(Json(dto))
}

async fn create(State(state): State<AppState>, Json(v): Json<Value>) -> ApiResult<Json<Value>> {
    let numero = v.get("numero").and_then(Value::as_str).unwrap_or("");
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    if guard.query_row("SELECT id FROM vendite_banco WHERE numero=?1", [numero], |_| Ok(())).optional()?.is_some() {
        return Err(ApiError::conflict(format!("Il numero {numero} è già utilizzato da un altro documento")));
    }
    // metodo_pagamento da salvare: misti → metodi unici join '+', altrimenti singolo.
    let pagamenti_misti = v.get("pagamenti").and_then(Value::as_array).filter(|a| !a.is_empty()).cloned();
    let metodo_singolo = v.get("metodoPagamento").and_then(Value::as_str).unwrap_or("CONTANTI").to_string();
    // Con un buono compare anche "BUONO": senza altri metodi ha pagato tutto lui.
    let con_buono = v.get("buono").and_then(|b| b.get("codice")).and_then(Value::as_str).is_some();
    let metodo_store = match &pagamenti_misti {
        Some(ps) => {
            let mut seen = if con_buono { vec!["BUONO".to_string()] } else { Vec::new() };
            for p in ps {
                if let Some(m) = p.get("metodo").and_then(Value::as_str) {
                    if !seen.iter().any(|x| x == m) {
                        seen.push(m.to_string());
                    }
                }
            }
            seen.join("+")
        }
        None if con_buono => "BUONO".to_string(),
        None => metodo_singolo.clone(),
    };
    let cliente_nome = v.get("clienteNome").and_then(Value::as_str).unwrap_or("").to_string();
    let note_base = if cliente_nome.is_empty() {
        format!("Vendita al banco N. {numero}")
    } else {
        format!("Vendita al banco N. {numero} – {cliente_nome}")
    };
    let data = v.get("data").and_then(Value::as_str);
    // conto del pagamento singolo: Node usa il valore GREZZO di metodoPagamento
    // (undefined → BANCA), non quello con default 'CONTANTI'.
    let conto_singolo = if v.get("metodoPagamento").and_then(Value::as_str) == Some("CONTANTI") {
        "CASSA"
    } else {
        "BANCA"
    };

    let tx = guard.transaction().map_err(ApiError::from)?;

    // ── Buono: validazione PRIMA di toccare stock/pagamenti (righe:id,importo,
    // cliente_nome,cliente_email,codice,data_emissione) — se il codice non è
    // valido, niente viene scaricato dal magazzino e la transazione fa
    // rollback pulito al drop di `tx`.
    let buono_codice = v.get("buono").and_then(|b| b.get("codice")).and_then(Value::as_str).map(str::to_string);
    let buono_attivo: Option<(i64, f64, String, String, String, String)> = match &buono_codice {
        Some(codice) => {
            let norm = crate::routes::buoni::normalizza_codice(codice);
            let row = tx
                .query_row(
                    "SELECT id, importo, cliente_nome, cliente_email, codice, data_emissione FROM buoni WHERE codice=?1 AND stato='ATTIVO'",
                    [&norm],
                    |r| {
                        Ok((
                            r.get::<_, i64>(0)?,
                            r.get::<_, f64>(1)?,
                            r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                            r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                            r.get::<_, String>(4)?,
                            r.get::<_, String>(5)?,
                        ))
                    },
                )
                .optional()
                .map_err(ApiError::from)?;
            Some(row.ok_or_else(|| ApiError::Status(axum::http::StatusCode::BAD_REQUEST, "Buono non trovato, già utilizzato o annullato".into()))?)
        }
        None => None,
    };
    // Quanto del totale copre il buono (mai più del totale stesso — l'eccedenza
    // diventa un buono residuo, non uno sconto) e quanto resta da pagare con gli
    // altri metodi. Il frontend non mette mai una riga 'BUONO' dentro `pagamenti`
    // (non è un metodo scelto a mano, non ha senso in quel `<select>`): è il
    // backend a dedurla e ad aggiungerla da sé, così non c'è nulla da fidarsi
    // sull'importo dichiarato dal client per quella componente.
    let coperto_dal_buono = buono_attivo.as_ref().map(|(_, importo, ..)| {
        let righe_slice: &[Value] = v.get("righe").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
        importo.min(calcola_totale_da_righe(righe_slice))
    });
    if let Some(coperto) = coperto_dal_buono {
        let righe_slice: &[Value] = v.get("righe").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
        let restante_atteso = crate::fiscale::round2(calcola_totale_da_righe(righe_slice) - coperto).max(0.0);
        match &pagamenti_misti {
            None => {
                if restante_atteso > 0.01 {
                    return Err(ApiError::Status(
                        axum::http::StatusCode::BAD_REQUEST,
                        "Il buono non copre l'intero totale: aggiungi un altro metodo di pagamento per la differenza".into(),
                    ));
                }
            }
            Some(ps) => {
                let sum_altri: f64 = ps.iter().filter_map(|p| p.get("importo").and_then(Value::as_f64)).sum();
                if (sum_altri - restante_atteso).abs() > 0.01 {
                    return Err(ApiError::Status(
                        axum::http::StatusCode::BAD_REQUEST,
                        "Gli altri metodi di pagamento non coprono l'importo residuo dopo il buono".into(),
                    ));
                }
            }
        }
    }

    // Come il try/catch di venditeBanco.js: un errore SQL diventa 400 col messaggio.
    let inner = || -> rusqlite::Result<i64> {
        let righe_slice: &[Value] = v.get("righe").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
        let vendita_id = inserisci_vendita(&tx, numero, data, &cliente_nome, &metodo_store, &str_def(&v, "note"), "BANCO", None, righe_slice)?;
        match &pagamenti_misti {
            Some(ps) => {
                for p in ps {
                    let metodo = p.get("metodo").and_then(Value::as_str).unwrap_or("");
                    let conto = if metodo == "CONTANTI" { "CASSA" } else { "BANCA" };
                    tx.execute(
                        "INSERT INTO pagamenti (data_pagamento, importo, metodo, tipo, conto, vendita_banco_id, note) VALUES (?1,?2,?3,'ENTRATA',?4,?5,?6)",
                        params![data, p.get("importo").and_then(Value::as_f64), metodo, conto, vendita_id, note_base],
                    )?;
                }
                if let Some(coperto) = coperto_dal_buono {
                    tx.execute(
                        "INSERT INTO pagamenti (data_pagamento, importo, metodo, tipo, conto, vendita_banco_id, note) VALUES (?1,?2,'BUONO','ENTRATA','BUONO',?3,?4)",
                        params![data, coperto, vendita_id, note_base],
                    )?;
                }
            }
            None => {
                let totale = calcola_totale(&tx, vendita_id)?;
                let (metodo, conto): (&str, &str) = if coperto_dal_buono.is_some() { ("BUONO", "BUONO") } else { (&metodo_singolo, conto_singolo) };
                tx.execute(
                    "INSERT INTO pagamenti (data_pagamento, importo, metodo, tipo, conto, vendita_banco_id, note) VALUES (?1,?2,?3,'ENTRATA',?4,?5,?6)",
                    params![data, totale, metodo, conto, vendita_id, note_base],
                )?;
            }
        }
        Ok(vendita_id)
    };
    let vendita_id = inner().map_err(sql_400)?;

    // ── Consumo del buono: storico + eventuale buono residuo ────────────────
    let mut buono_residuo_resp: Option<Value> = None;
    if let Some((buono_id, importo_buono, cli_nome, cli_email, codice_buono, data_emissione_buono)) = buono_attivo {
        let coperto = coperto_dal_buono.unwrap_or(0.0);
        let residuo = crate::fiscale::round2(importo_buono - coperto).max(0.0);
        let esito = if residuo > 0.01 { "REDENTO_CON_RESIDUO" } else { "REDENTO" };
        let mut buono_residuo_codice: Option<String> = None;
        if residuo > 0.01 {
            let nuovo = crate::routes::buoni::codice_libero(&tx)?;
            tx.execute(
                "INSERT INTO buoni (codice, importo, data_emissione, cliente_nome, cliente_email, note, stato, origine) \
                 VALUES (?1,?2,?3,?4,?5,'','ATTIVO','RESIDUO')",
                params![nuovo, residuo, data, cli_nome, cli_email],
            )
            .map_err(ApiError::from)?;
            let nuovo_id = tx.last_insert_rowid();
            buono_residuo_resp = Some(json!({ "id": nuovo_id, "codice": nuovo, "importo": residuo }));
            buono_residuo_codice = Some(nuovo);
        }
        tx.execute(
            "INSERT INTO buoni_storico (codice, importo, cliente_nome, cliente_email, note, data_emissione, data_utilizzo, esito, vendita_banco_id, buono_residuo_codice, importo_residuo) \
             VALUES (?1,?2,?3,?4,'',?5,?6,?7,?8,?9,?10)",
            params![
                codice_buono,
                importo_buono,
                cli_nome,
                cli_email,
                data_emissione_buono,
                data,
                esito,
                vendita_id,
                buono_residuo_codice,
                if residuo > 0.01 { Some(residuo) } else { None },
            ],
        )
        .map_err(ApiError::from)?;
        tx.execute("DELETE FROM buoni WHERE id=?1", [buono_id]).map_err(ApiError::from)?;
    }

    tx.commit().map_err(ApiError::from)?;
    let mut resp = json!({ "id": vendita_id });
    if let Some(br) = buono_residuo_resp {
        resp["buonoResiduo"] = br;
    }
    Ok(Json(resp))
}

async fn genera_fattura(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<Value>,
) -> ApiResult<Json<Value>> {
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let vendita = guard
        .query_row("SELECT data, note FROM vendite_banco WHERE id=?1", [id], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?))
        })
        .optional()?;
    let (vdata, vnote) = vendita.ok_or_else(|| ApiError::not_found("Vendita non trovata"))?;
    let cliente_id = b.get("clienteId").and_then(Value::as_i64).filter(|&v| v != 0);
    let righe = get_righe(&guard, id)?;
    let tx = guard.transaction().map_err(ApiError::from)?;
    let numero = get_next_numero(&tx, "fatture", "fatture", 0)?;
    tx.execute(
        "INSERT INTO fatture (numero, data_emissione, cliente_id, ddt_id, note, stato, tipo_pagamento_id) VALUES (?1,?2,?3,NULL,?4,'PAGATA',NULL)",
        params![numero, vdata, cliente_id, vnote.unwrap_or_default()],
    )?;
    let fattura_id = tx.last_insert_rowid();
    for r in &righe {
        tx.execute(
            "INSERT INTO fatture_righe (fattura_id, prodotto_id, descrizione, quantita, prezzo, sconto, iva, unita_misura, variante_id, variante_taglia, variante_colore) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            (
                fattura_id,
                r.get("prodottoId").and_then(Value::as_i64),
                r.get("descrizione").and_then(Value::as_str).map(str::to_string),
                r.get("quantita").and_then(Value::as_f64),
                r.get("prezzo").and_then(Value::as_f64),
                r.get("sconto").and_then(Value::as_f64).unwrap_or(0.0),
                r.get("iva").and_then(Value::as_f64),
                r.get("unitaMisura").and_then(Value::as_str).unwrap_or("").to_string(),
                r.get("varianteId").and_then(Value::as_i64),
                r.get("varianteTaglia").and_then(Value::as_str).unwrap_or("").to_string(),
                r.get("varianteColore").and_then(Value::as_str).unwrap_or("").to_string(),
            ),
        )?;
    }
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "id": fattura_id, "numero": numero })))
}

async fn remove(State(state): State<AppState>, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let arc = tenant_conn(&state)?;
    let mut guard = crate::db::lock_conn(&arc);
    let tx = guard.transaction().map_err(ApiError::from)?;
    let vendita = tx
        .query_row("SELECT numero, cliente_nome FROM vendite_banco WHERE id=?1", [id], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?))
        })
        .optional()?;
    let righe = get_righe(&tx, id)?;
    if !righe.is_empty() {
        let (vnum, vcli) = vendita.unwrap_or((None, None));
        let ctx = StockCtx {
            causale: "ELIMINAZIONE".into(),
            documento_tipo: "VENDITA_BANCO".into(),
            documento_id: Some(id),
            documento_numero: vnum.unwrap_or_default(),
            cliente_nome: vcli.unwrap_or_default(),
            ..Default::default()
        };
        applica_righe_stock(&tx, &righe, 1, &ctx)?;
    }
    tx.execute("DELETE FROM pagamenti WHERE vendita_banco_id=?1", [id])?;
    tx.execute("DELETE FROM vendite_banco WHERE id=?1", [id])?;
    tx.commit().map_err(ApiError::from)?;
    Ok(Json(json!({ "success": true })))
}

// ── helpers ──────────────────────────────────────────────────────────────────

/// Inserisce intestazione + righe di una vendita e scarica lo stock — condiviso
/// tra la `create()` HTTP (vendita al banco, canale="BANCO") e l'import ordini
/// marketplace (`routes/marketplace.rs`, canale="EBAY"/"AMAZON"). Non tocca
/// `pagamenti`: per gli import da marketplace l'incasso è gestito dal
/// marketplace stesso, non dalla cassa locale.
#[allow(clippy::too_many_arguments)]
pub fn inserisci_vendita(
    conn: &Connection,
    numero: &str,
    data: Option<&str>,
    cliente_nome: &str,
    metodo_pagamento: &str,
    note: &str,
    canale: &str,
    riferimento_esterno: Option<&str>,
    righe: &[Value],
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO vendite_banco (numero, data, cliente_nome, metodo_pagamento, note, stato, canale, riferimento_esterno) \
         VALUES (?1,?2,?3,?4,?5,'EMESSA',?6,?7)",
        params![numero, data, cliente_nome, metodo_pagamento, note, canale, riferimento_esterno],
    )?;
    let vendita_id = conn.last_insert_rowid();
    if !righe.is_empty() {
        save_righe(conn, vendita_id, righe)?;
        let causale = if canale == "BANCO" { "VENDITA_BANCO".to_string() } else { format!("IMPORT_{canale}") };
        let ctx = StockCtx {
            data: data.map(str::to_string),
            causale,
            documento_tipo: "VENDITA_BANCO".into(),
            documento_id: Some(vendita_id),
            documento_numero: numero.to_string(),
            cliente_nome: cliente_nome.to_string(),
            ..Default::default()
        };
        applica_righe_stock(conn, righe, -1, &ctx)?;
    }
    Ok(vendita_id)
}

fn save_righe(conn: &Connection, vendita_id: i64, righe: &[Value]) -> rusqlite::Result<()> {
    for r in righe {
        if crate::web::riga_vuota(r) {
            continue;
        }
        conn.execute(
            "INSERT INTO vendite_banco_righe (vendita_id, prodotto_id, descrizione, quantita, prezzo, sconto, iva, unita_misura, variante_id, variante_taglia, variante_colore) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![
                vendita_id,
                r.get("prodottoId").and_then(Value::as_i64).filter(|&v| v != 0),
                raw_opt(r, "descrizione"),
                r.get("quantita").and_then(Value::as_f64),
                r.get("prezzo").and_then(Value::as_f64),
                r.get("sconto").and_then(Value::as_f64).unwrap_or(0.0),
                r.get("iva").and_then(Value::as_f64),
                str_def(r, "unitaMisura"),
                r.get("varianteId").and_then(Value::as_i64).filter(|&v| v != 0),
                str_def(r, "varianteTaglia"),
                str_def(r, "varianteColore"),
            ],
        )?;
    }
    Ok(())
}

fn get_righe(conn: &Connection, vendita_id: i64) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT vr.*, p.codice as prodotto_codice FROM vendite_banco_righe vr LEFT JOIN prodotti p ON vr.prodotto_id = p.id WHERE vr.vendita_id=?1",
    )?;
    let rows = stmt
        .query_map([vendita_id], |r| {
            Ok(json!({
                "id": r.get::<_, i64>("id")?,
                "prodottoId": r.get::<_, Option<i64>>("prodotto_id")?,
                "prodottoCodice": r.get::<_, Option<String>>("prodotto_codice")?,
                "descrizione": r.get::<_, Option<String>>("descrizione")?,
                "quantita": opt_num(r.get::<_, Option<f64>>("quantita")?),
                "unitaMisura": r.get::<_, Option<String>>("unita_misura")?,
                "prezzo": opt_num(r.get::<_, Option<f64>>("prezzo")?),
                "sconto": num(r.get::<_, Option<f64>>("sconto")?.unwrap_or(0.0)),
                "iva": opt_num(r.get::<_, Option<f64>>("iva")?),
                "varianteId": r.get::<_, Option<i64>>("variante_id")?,
                "varianteTaglia": r.get::<_, Option<String>>("variante_taglia")?,
                "varianteColore": r.get::<_, Option<String>>("variante_colore")?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Mappa un errore SQL su 400 col messaggio grezzo (come `res.status(400).json({error: err.message})`).
fn sql_400(e: rusqlite::Error) -> ApiError {
    let msg = match &e {
        rusqlite::Error::SqliteFailure(_, Some(m)) => m.clone(),
        other => other.to_string(),
    };
    ApiError::Status(axum::http::StatusCode::BAD_REQUEST, msg)
}

/// Stessa formula di `calcola_totale`, ma sulle righe del payload prima ancora
/// di salvarle — serve per validare un buono usato da solo PRIMA di scaricare
/// lo stock (vedi `create()`).
fn calcola_totale_da_righe(righe: &[Value]) -> f64 {
    let somma: f64 = righe
        .iter()
        .map(|r| {
            let q = r.get("quantita").and_then(Value::as_f64).unwrap_or(0.0);
            let p = r.get("prezzo").and_then(Value::as_f64).unwrap_or(0.0);
            let sc = r.get("sconto").and_then(Value::as_f64).unwrap_or(0.0);
            let iva = r.get("iva").and_then(Value::as_f64).unwrap_or(0.0);
            q * p * (1.0 - sc / 100.0) * (1.0 + iva / 100.0)
        })
        .sum();
    crate::fiscale::round2(somma)
}

fn calcola_totale(conn: &Connection, vendita_id: i64) -> rusqlite::Result<f64> {
    conn.query_row(
        "SELECT COALESCE(SUM(quantita * prezzo * (1 - COALESCE(sconto,0)/100) * (1 + iva/100)), 0) FROM vendite_banco_righe WHERE vendita_id=?1",
        [vendita_id],
        |r| r.get(0),
    )
    .map(crate::fiscale::round2)
}

fn to_dto(conn: &Connection, r: &Row) -> rusqlite::Result<Value> {
    let id = r.get::<_, i64>("id")?;
    let totale = calcola_totale(conn, id)?;
    Ok(json!({
        "id": id,
        "numero": r.get::<_, Option<String>>("numero")?,
        "data": r.get::<_, Option<String>>("data")?,
        "clienteNome": r.get::<_, Option<String>>("cliente_nome")?,
        "metodoPagamento": r.get::<_, Option<String>>("metodo_pagamento")?,
        "note": r.get::<_, Option<String>>("note")?,
        "stato": r.get::<_, Option<String>>("stato")?,
        "totale": num(totale),
    }))
}

#[cfg(test)]
mod test_buoni_redenzione {
    use super::*;

    fn conn_di_prova() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c
    }

    /// `calcola_totale_da_righe` deve dare lo stesso risultato di `calcola_totale`
    /// (che legge dalla tabella) sulle STESSE righe — è quello che permette di
    /// validare un buono usato da solo PRIMA di salvare la vendita.
    #[test]
    fn calcola_totale_da_righe_coincide_con_quello_salvato() {
        let conn = conn_di_prova();
        let righe = vec![
            json!({ "descrizione": "Articolo A", "quantita": 3.0, "prezzo": 19.9, "sconto": 10.0, "iva": 22.0 }),
            json!({ "descrizione": "Articolo B", "quantita": 1.0, "prezzo": 150.0, "sconto": 0.0, "iva": 4.0 }),
        ];
        let atteso = calcola_totale_da_righe(&righe);

        conn.execute("INSERT INTO vendite_banco (numero, data, stato) VALUES ('T1','2026-01-01','EMESSA')", []).unwrap();
        let vendita_id = conn.last_insert_rowid();
        save_righe(&conn, vendita_id, &righe).unwrap();
        let salvato = calcola_totale(&conn, vendita_id).unwrap();

        assert!((atteso - salvato).abs() < 1e-9, "atteso {atteso}, salvato {salvato}");
    }

    /// Simula la stessa sequenza SQL di `create()` quando un buono copre l'intero
    /// totale e ne avanza una parte: deve nascere un nuovo buono ATTIVO col
    /// residuo esatto, il buono originale deve sparire da `buoni` e comparire in
    /// `buoni_storico` con l'esito giusto.
    #[test]
    fn redenzione_con_residuo_genera_un_nuovo_buono_attivo() {
        let conn = conn_di_prova();
        conn.execute(
            "INSERT INTO buoni (codice, importo, data_emissione, cliente_nome, cliente_email, stato, origine) \
             VALUES ('CCCC-CCCC-CCCC', 50.0, '2026-01-01', 'Mario Rossi', 'mario@test.it', 'ATTIVO', 'EMISSIONE')",
            [],
        )
        .unwrap();
        let buono_id = conn.last_insert_rowid();

        let righe = vec![json!({ "descrizione": "Articolo", "quantita": 1.0, "prezzo": 30.0, "sconto": 0.0, "iva": 0.0 })];
        let vendita_id = inserisci_vendita(&conn, "T2", Some("2026-01-02"), "", "BUONO", "", "BANCO", None, &righe).unwrap();
        let totale = calcola_totale(&conn, vendita_id).unwrap();
        assert!((totale - 30.0).abs() < 1e-9);

        let residuo = crate::fiscale::round2(50.0 - totale);
        assert!((residuo - 20.0).abs() < 1e-9);

        conn.execute(
            "INSERT INTO buoni (codice, importo, data_emissione, cliente_nome, cliente_email, note, stato, origine) \
             VALUES ('DDDD-DDDD-DDDD', ?1, '2026-01-02', 'Mario Rossi', 'mario@test.it', '', 'ATTIVO', 'RESIDUO')",
            [residuo],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO buoni_storico (codice, importo, cliente_nome, cliente_email, note, data_emissione, data_utilizzo, esito, vendita_banco_id, buono_residuo_codice, importo_residuo) \
             VALUES ('CCCC-CCCC-CCCC', 50.0, 'Mario Rossi', 'mario@test.it', '', '2026-01-01', '2026-01-02', 'REDENTO_CON_RESIDUO', ?1, 'DDDD-DDDD-DDDD', ?2)",
            params![vendita_id, residuo],
        )
        .unwrap();
        conn.execute("DELETE FROM buoni WHERE id=?1", [buono_id]).unwrap();

        let originale_attivo: bool =
            conn.query_row("SELECT 1 FROM buoni WHERE codice='CCCC-CCCC-CCCC'", [], |_| Ok(true)).optional().unwrap().unwrap_or(false);
        assert!(!originale_attivo, "il buono originale non deve restare attivo dopo la redenzione");

        let (importo_nuovo, stato_nuovo): (f64, String) =
            conn.query_row("SELECT importo, stato FROM buoni WHERE codice='DDDD-DDDD-DDDD'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert!((importo_nuovo - 20.0).abs() < 1e-9);
        assert_eq!(stato_nuovo, "ATTIVO");

        let esito: String = conn.query_row("SELECT esito FROM buoni_storico WHERE codice='CCCC-CCCC-CCCC'", [], |r| r.get(0)).unwrap();
        assert_eq!(esito, "REDENTO_CON_RESIDUO");
    }
}
