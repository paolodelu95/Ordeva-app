//! Estratto conto: i file veri delle banche, letti dal router vero, e le proposte
//! di abbinamento con il residuo giusto.

use crate::db::{AppState, DEFAULT_TENANT};
use crate::web;
use axum::body::Body;
use axum::http::Request;
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

fn app(nome: &str) -> (Router, AppState) {
    let dir = std::env::temp_dir().join(format!("ordeva-ric-{nome}-{}", std::process::id()));
    let state = AppState::init(dir.join("dati"), dir.join("ordeva.json")).unwrap();
    (crate::server::build_router(state.clone()), state)
}

async fn manda(app: &Router, percorso: &str, tipo: &str, corpo: String) -> Value {
    let r = Request::builder().method("POST").uri(format!("/api/riconciliazione/{percorso}")).header("content-type", tipo).body(Body::from(corpo)).unwrap();
    let r = app.clone().oneshot(r).await.unwrap();
    assert!(r.status().is_success(), "{percorso}: {}", r.status());
    serde_json::from_slice(&axum::body::to_bytes(r.into_body(), 1 << 20).await.unwrap()).unwrap()
}

/// (data, importo, descrizione) di ogni movimento letto.
async fn leggi(app: &Router, testo: &str) -> Vec<(String, f64, String)> {
    let r = manda(app, "leggi", "text/plain", testo.into()).await;
    r["transazioni"].as_array().unwrap().iter()
        .map(|t| (t["data"].as_str().unwrap().into(), t["importo"].as_f64().unwrap(), t["descrizione"].as_str().unwrap().into()))
        .collect()
}

fn mov(d: &str, i: f64, t: &str) -> (String, f64, String) {
    (d.into(), i, t.into())
}

#[tokio::test]
async fn legge_i_formati_delle_banche() {
    let (app, _) = app("formati");
    // Righe di intestazione prima dei titoli, "Data operazione" che non è la descrizione.
    let italiana = "Conto corrente;IT60X\nSaldo al 30/09/2026;12.000,00\n\nData operazione;Data valuta;Descrizione;Importo\r\n03/09/2026;03/09/2026;Bonifico Rossi;1.234,56\r\n4/9/26;04/09/2026;\"Commissioni; bollo\";-2,50\n";
    assert_eq!(leggi(&app, italiana).await, [mov("2026-09-03", 1234.56, "Bonifico Rossi"), mov("2026-09-04", -2.5, "Commissioni; bollo")]);
    // Decimali col punto: prima diventavano cento volte tanto.
    let inglese = "Date,Description,Amount\n2026-09-03,Transfer,1234.56\n2026-09-04,Fee,\"-1,000.00\"\n";
    assert_eq!(leggi(&app, inglese).await, [mov("2026-09-03", 1234.56, "Transfer"), mov("2026-09-04", -1000.0, "Fee")]);
    // Due colonne, con gli addebiti già negativi, e migliaia senza decimali.
    let due = "Data\tUscite\tEntrate\tCausale\n01/09/2026\t-50,00\t\tAffitto\n02/09/2026\t\t1.234\tIncasso\n";
    assert_eq!(leggi(&app, due).await, [mov("2026-09-01", -50.0, "Affitto"), mov("2026-09-02", 1234.0, "Incasso")]);
    let ofx = "<OFX><STMTTRN><DTPOSTED>20260905120000<TRNAMT>122.00<NAME>VERDI</STMTTRN></OFX>";
    assert_eq!(leggi(&app, ofx).await, [mov("2026-09-05", 122.0, "VERDI")]);
}

#[tokio::test]
async fn quello_che_non_capisce_non_diventa_un_movimento() {
    let (app, _) = app("scarti");
    assert!(leggi(&app, "").await.is_empty());
    assert!(leggi(&app, "un testo qualsiasi\nsenza colonne").await.is_empty());
    assert!(leggi(&app, "Data;Importo\n45/13/2026;10,00\nTotale;99,00\n01/09/2026;\n").await.is_empty());
}

#[tokio::test]
async fn propone_il_residuo_vero_e_registra_il_pagamento() {
    let (app, state) = app("abbina");
    let vecchia = web::iso_of_days(web::today_days() - 200);
    {
        let conn = state.tenant_conn(DEFAULT_TENANT).unwrap();
        let conn = crate::db::lock_conn(&conn);
        conn.execute_batch(&format!(
            "INSERT INTO clienti (id,ragione_sociale) VALUES (900,'Rossi Impianti');
             INSERT INTO fatture (id,numero,data_emissione,cliente_id,stato) VALUES (900,'2026/42','{vecchia}',900,'EMESSA'),(901,'2026/43','{vecchia}',900,'STORNATA');
             INSERT INTO fatture_righe (fattura_id,quantita,prezzo,iva) VALUES (900,1,100,22),(901,1,100,22);
             INSERT INTO pagamenti (fattura_id,data_pagamento,importo,tipo,saldato) VALUES (900,'{vecchia}',22,'ENTRATA',1);"
        )).unwrap();
    }
    let oggi = web::oggi();
    let r = manda(&app, "match", "application/json", json!({ "data": oggi, "importo": 100, "descrizione": "bonifico rossi" }).to_string()).await;
    let c = r["candidati"].as_array().unwrap();
    assert_eq!(c.len(), 1, "{r}");
    assert_eq!((c[0]["numero"].as_str(), c[0]["residuo"].as_f64()), (Some("2026/42"), Some(100.0)));

    let corpo = json!({ "transazioni": [
        { "tipoEntry": "FATTURA", "id": 900, "data": oggi, "importo": 100 },
        { "tipoEntry": "FATTURA", "id": 999, "data": oggi, "importo": 5 }
    ]});
    let r = manda(&app, "conferma", "application/json", corpo.to_string()).await;
    assert_eq!(r["creati"], 1, "{r}");
    assert_eq!(r["errori"][0]["item"]["id"], 999);
    let conn = state.tenant_conn(DEFAULT_TENANT).unwrap();
    let conn = crate::db::lock_conn(&conn);
    let stato: String = conn.query_row("SELECT stato FROM fatture WHERE id=900", [], |r| r.get(0)).unwrap();
    assert_eq!(stato, "PAGATA");
}
