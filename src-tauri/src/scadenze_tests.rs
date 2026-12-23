//! La stessa scadenza "fine mese" deve uscire da ogni punto dell'app. Passa dal
//! router vero su un archivio vero: diverse query, se falliscono, danno un elenco
//! vuoto invece di un errore, quindi si controllano i valori e non solo lo stato.

use crate::db::{AppState, DEFAULT_TENANT};
use crate::web;
use axum::body::Body;
use axum::http::Request;
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

async fn chiama(app: &Router, metodo: &str, percorso: &str, corpo: Option<Value>) -> Value {
    let richiesta = Request::builder()
        .method(metodo)
        .uri(format!("/api{percorso}"))
        .header("content-type", "application/json")
        .body(corpo.map(|c| Body::from(c.to_string())).unwrap_or_else(Body::empty))
        .unwrap();
    let risposta = app.clone().oneshot(richiesta).await.unwrap();
    let stato = risposta.status();
    let byte = axum::body::to_bytes(risposta.into_body(), 4 << 20).await.unwrap();
    assert!(stato.is_success(), "{percorso}: {stato} {}", String::from_utf8_lossy(&byte));
    serde_json::from_slice(&byte).unwrap()
}

fn elenco(v: &Value) -> &Vec<Value> {
    v.as_array().or_else(|| v["eventi"].as_array()).unwrap_or_else(|| panic!("elenco atteso: {v}"))
}

/// Una fattura e un acquisto scaduti, più una fattura di oggi; tutti a 30 giorni fine mese.
fn semina(state: &AppState, vecchia: &str, oggi: &str) {
    let conn = state.tenant_conn(DEFAULT_TENANT).unwrap();
    let conn = crate::db::lock_conn(&conn);
    conn.execute_batch(&format!(
        "INSERT INTO tipi_pagamento (id,nome,giorni_scadenza,fine_mese) VALUES (900,'30 gg f.m.',30,1);
         INSERT INTO clienti (id,ragione_sociale) VALUES (900,'Cliente Prova');
         INSERT INTO fornitori (id,ragione_sociale) VALUES (900,'Fornitore Prova');
         INSERT INTO fatture (id,numero,data_emissione,cliente_id,tipo_pagamento_id,stato)
           VALUES (900,'V1','{vecchia}',900,900,'EMESSA'),(901,'N1','{oggi}',900,900,'EMESSA');
         INSERT INTO fatture_righe (fattura_id,quantita,prezzo,iva) VALUES (900,1,100,22),(901,1,200,22);
         INSERT INTO acquisti (id,numero,data_emissione,fornitore_id,tipo_pagamento_id) VALUES (900,'A1','{vecchia}',900,900);
         INSERT INTO acquisti_righe (acquisto_id,quantita,prezzo,iva) VALUES (900,1,50,22);"
    ))
    .unwrap();
}

#[tokio::test]
async fn fine_mese_uguale_in_tutte_le_schermate() {
    let dir = std::env::temp_dir().join(format!("ordeva-scadenze-{}", std::process::id()));
    let state = AppState::init(dir.join("dati"), dir.join("ordeva.json")).unwrap();
    let oggi = web::oggi();
    let vecchia = web::iso_of_days(web::today_days() - 100);
    let scaduta = web::data_scadenza(&vecchia, 30, true).unwrap();
    let futura = web::data_scadenza(&oggi, 30, true).unwrap();
    semina(&state, &vecchia, &oggi);
    let app = crate::server::build_router(state);

    let scadenzario = chiama(&app, "GET", "/scadenzario", None).await;
    for (numero, attesa) in [("V1", &scaduta), ("N1", &futura), ("A1", &scaduta)] {
        let riga = elenco(&scadenzario).iter().find(|r| r["numero"] == numero).unwrap();
        assert_eq!(riga["dataScadenza"], json!(attesa), "scadenzario {numero}");
    }

    let insolute = chiama(&app, "GET", "/clienti/900/fatture-insolute", None).await;
    assert!(insolute.to_string().contains(&scaduta) && insolute.to_string().contains(&futura), "{insolute}");
    let clienti = chiama(&app, "GET", "/clienti", None).await;
    assert!(clienti.to_string().contains("\"fattureInsolute\":1"), "{clienti}");

    let da_a = |g: &str| format!("/agenda/calendario?dataDa={g}T00:00:00&dataA={g}T23:59:59");
    let passate = chiama(&app, "GET", &da_a(&scaduta), None).await.to_string();
    assert!(passate.contains("fat-900") && passate.contains("acq-900"), "agenda: {passate}");
    assert!(chiama(&app, "GET", &da_a(&futura), None).await.to_string().contains("fat-901"));

    let report = chiama(&app, "POST", "/reports/run", Some(json!({ "key": "scadute" }))).await;
    let righe = report["righe"].as_array().unwrap();
    assert_eq!(righe.len(), 2, "{report}");
    assert!(righe.iter().all(|r| r["scadenza"] == json!(scaduta)), "{report}");

    let comando = chiama(&app, "POST", "/comandi", Some(json!({ "q": "fatture scadute" }))).await;
    assert!(comando.to_string().contains("Fatture scadute: 1 (€ 122,00)"), "{comando}");

    let previsione = chiama(&app, "GET", "/stats/cashflow-forecast?giorni=90", None).await;
    let giorni = previsione["items"].as_array().unwrap();
    assert!(giorni.iter().any(|g| g["date"] == json!(futura) && g["in"] == json!(244)), "{previsione}");
    assert!(giorni.iter().any(|g| g["in"] == json!(122) && g["out"] == json!(61)), "{previsione}");

    let stampa = chiama(&app, "GET", "/fatture/900", None).await;
    assert_eq!(stampa["id"], json!(900));
    drop(app);
    let _ = std::fs::remove_dir_all(&dir);
}
