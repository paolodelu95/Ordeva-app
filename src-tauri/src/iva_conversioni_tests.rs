//! Il codice IVA deve seguire la riga in ogni passaggio fino alla fattura. Senza,
//! un documento a un cliente esente o in reverse charge diventava una fattura a
//! IVA 0% senza Natura, che lo SdI rifiuta. Passa dal router vero.

use crate::db::{AppState, DEFAULT_TENANT};
use axum::body::Body;
use axum::http::Request;
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

/// Reverse charge per subappalto edile (Natura N6.3), dal seed delle aliquote.
const CODICE: &str = "R17a";

async fn chiama(app: &Router, metodo: &str, percorso: &str, corpo: Value) -> Value {
    let richiesta = Request::builder()
        .method(metodo)
        .uri(format!("/api{percorso}"))
        .header("content-type", "application/json")
        .body(if metodo == "GET" { Body::empty() } else { Body::from(corpo.to_string()) })
        .unwrap();
    let risposta = app.clone().oneshot(richiesta).await.unwrap();
    let stato = risposta.status();
    let byte = axum::body::to_bytes(risposta.into_body(), 4 << 20).await.unwrap();
    assert!(stato.is_success(), "{percorso}: {stato} {}", String::from_utf8_lossy(&byte));
    serde_json::from_slice(&byte).unwrap()
}

/// Rilegge il documento e controlla aliquota e codice della riga con importo.
async fn verifica(app: &Router, percorso: &str) {
    let doc = chiama(app, "GET", percorso, Value::Null).await;
    let riga = doc["righe"].as_array().unwrap().iter().find(|r| r["prezzo"].as_f64() == Some(100.0));
    let riga = riga.unwrap_or_else(|| panic!("{percorso}: riga mancante in {doc}"));
    assert_eq!((riga["iva"].as_f64(), riga["codiceIva"].as_str()), (Some(0.0), Some(CODICE)), "{percorso}");
}

async fn converti(app: &Router, da: &str, id: &Value, a: &str, destinazione: &str) -> Value {
    let nuovo = chiama(app, "POST", &format!("/{da}/{id}/{a}"), json!({})).await["id"].clone();
    verifica(app, &format!("/{destinazione}/{nuovo}")).await;
    nuovo
}

#[tokio::test]
async fn il_codice_iva_arriva_fino_alla_fattura() {
    let dir = std::env::temp_dir().join(format!("ordeva-iva-{}", std::process::id()));
    let state = AppState::init(dir.join("dati"), dir.join("ordeva.json")).unwrap();
    {
        let conn = state.tenant_conn(DEFAULT_TENANT).unwrap();
        let conn = crate::db::lock_conn(&conn);
        conn.execute_batch("INSERT INTO clienti (id,ragione_sociale) VALUES (900,'Impresa Prova');").unwrap();
    }
    let app = crate::server::build_router(state);
    let righe = json!([{ "descrizione": "Posa in opera", "quantita": 1, "prezzo": 100, "iva": 0, "codiceIva": CODICE }]);

    let doc = json!({ "numero": "P1", "dataEmissione": "2026-09-15", "clienteId": 900, "righe": righe });
    let preventivo = chiama(&app, "POST", "/preventivi", doc).await["id"].clone();
    verifica(&app, &format!("/preventivi/{preventivo}")).await;
    converti(&app, "preventivi", &preventivo, "to-fattura", "fatture").await;
    converti(&app, "preventivi", &preventivo, "to-ddt", "ddt").await;
    let ordine = converti(&app, "preventivi", &preventivo, "to-ordine", "ordini").await;
    let ddt = converti(&app, "ordini", &ordine, "to-ddt", "ddt").await;
    converti(&app, "ddt", &ddt, "to-fattura", "fatture").await;

    let doc = json!({ "numero": "O1", "dataOrdine": "2026-09-15", "tipo": "CLIENTE", "clienteId": 900, "righe": righe });
    let ordine = chiama(&app, "POST", "/ordini", doc).await["id"].clone();
    verifica(&app, &format!("/ordini/{ordine}")).await;

    let doc = json!({ "clienteId": 900, "descrizione": "Canone", "frequenza": "MENSILE", "giornoEmissione": 1,
        "prossimaEmissione": "2026-09-15", "attiva": true, "righe": righe });
    let ricorrente = chiama(&app, "POST", "/fatture-ricorrenti", doc).await["id"].clone();
    converti(&app, "fatture-ricorrenti", &ricorrente, "emetti", "fatture").await;
    let _ = std::fs::remove_dir_all(dir);
}
