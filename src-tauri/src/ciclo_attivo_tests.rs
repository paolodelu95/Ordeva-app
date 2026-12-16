//! Test di integrazione end-to-end sul router HTTP reale (`build_router`) e
//! SQLite reale in cartella temporanea, coprendo l'intero ciclo attivo:
//! Anagrafiche → Preventivo → Ordine → DDT → Fattura differita → Pagamenti
//! (parziale + saldo + revoca) → Nota di credito (storno parziale/totale e
//! annullamento) → verifica giacenze, movimenti magazzino e KPI contabili.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

use crate::db::AppState;
use crate::server::build_router;

static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

struct TestApp {
    router: Router,
    dir: PathBuf,
}

impl TestApp {
    fn new(nome: &str) -> Self {
        let n = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("ordeva-e2e-{nome}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("crea temp dir");
        let state = AppState::init(dir.clone(), dir.join("ordeva.json")).expect("init AppState");
        let router = build_router(state);
        Self { router, dir }
    }

    async fn call(&self, method: Method, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        let req = match body {
            Some(v) => {
                builder = builder.header("content-type", "application/json");
                builder.body(Body::from(v.to_string())).unwrap()
            }
            None => builder.body(Body::empty()).unwrap(),
        };
        let resp = self.router.clone().oneshot(req).await.expect("oneshot");
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        let val = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
        };
        (status, val)
    }

    async fn post(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.call(Method::POST, uri, Some(body)).await
    }

    async fn patch(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.call(Method::PATCH, uri, Some(body)).await
    }

    async fn get(&self, uri: &str) -> (StatusCode, Value) {
        self.call(Method::GET, uri, None).await
    }

    async fn delete(&self, uri: &str) -> (StatusCode, Value) {
        self.call(Method::DELETE, uri, None).await
    }
}

impl Drop for TestApp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn id_of(v: &Value) -> i64 {
    v.get("id").and_then(Value::as_i64).expect("risposta senza campo id")
}

async fn crea_cliente_e_prodotto(app: &TestApp, giacenza: f64) -> (i64, i64) {
    let (st, c) = app
        .post(
            "/api/clienti",
            json!({
                "ragioneSociale": "Cliente Test S.r.l.",
                "pIva": "01234567890",
                "codiceFiscale": "01234567890",
                "citta": "Milano",
                "provincia": "MI",
                "cap": "20121",
                "via": "Via Roma 1"
            }),
        )
        .await;
    assert!(st.is_success(), "creazione cliente fallita: {st} {c}");
    let cid = id_of(&c);

    let (st, p) = app
        .post(
            "/api/prodotti",
            json!({
                "codice": "ART-TEST-1",
                "descrizione": "Articolo di prova",
                "prezzo": 100.0,
                "iva": 22.0,
                "quantita": giacenza,
                "sogliaMinima": 5.0,
                "unitaMisura": "pz"
            }),
        )
        .await;
    assert!(st.is_success(), "creazione prodotto fallita: {st} {p}");
    (cid, id_of(&p))
}

async fn giacenza_prodotto(app: &TestApp, pid: i64) -> f64 {
    let (st, p) = app.get(&format!("/api/prodotti/{pid}")).await;
    assert_eq!(st, StatusCode::OK, "lettura prodotto fallita: {p}");
    p.get("quantita").and_then(Value::as_f64).expect("campo quantita")
}

#[tokio::test]
async fn ciclo_attivo_completo_preventivo_ordine_ddt_fattura_pagamenti_storno() {
    let app = TestApp::new("ciclo-completo");
    let (cid, pid) = crea_cliente_e_prodotto(&app, 50.0).await;
    let oggi = "2026-06-15";

    // 1. Preventivo: 10 pz × 100 € + 22% IVA → NON deve scaricare il magazzino.
    let (st, prev) = app
        .post(
            "/api/preventivi",
            json!({
                "numero": "PRV-1",
                "dataEmissione": oggi,
                "clienteId": cid,
                "stato": "BOZZA",
                "righe": [{
                    "prodottoId": pid,
                    "codice": "ART-TEST-1",
                    "descrizione": "Articolo di prova",
                    "quantita": 10.0,
                    "prezzo": 100.0,
                    "sconto": 0.0,
                    "iva": 22.0,
                    "unitaMisura": "pz"
                }]
            }),
        )
        .await;
    assert!(st.is_success(), "creazione preventivo fallita: {st} {prev}");
    let prev_id = id_of(&prev);
    assert_eq!(giacenza_prodotto(&app, pid).await, 50.0, "il preventivo non deve toccare le scorte");

    // 2. Preventivo → Ordine: ancora nessuno scarico di magazzino.
    let (st, ord) = app.post(&format!("/api/preventivi/{prev_id}/to-ordine"), json!({})).await;
    assert!(st.is_success(), "conversione in ordine fallita: {st} {ord}");
    let ord_id = id_of(&ord);
    assert_eq!(giacenza_prodotto(&app, pid).await, 50.0, "l'ordine cliente non deve toccare le scorte");

    // 3. Ordine → DDT: scarica 10 pz (50 → 40) e registra movimento SCARICO.
    let (st, ddt) = app.post(&format!("/api/ordini/{ord_id}/to-ddt"), json!({})).await;
    assert!(st.is_success(), "conversione in DDT fallita: {st} {ddt}");
    let ddt_id = id_of(&ddt);
    assert_eq!(giacenza_prodotto(&app, pid).await, 40.0, "il DDT deve scaricare esattamente 10 pz");

    // 4. DDT → Fattura differita: NON deve scaricare una seconda volta (resta 40 pz).
    let (st, gen) = app
        .post(
            "/api/fatture/da-ddt",
            json!({ "items": [{ "clienteId": cid, "ddtIds": [ddt_id] }] }),
        )
        .await;
    assert!(st.is_success(), "generazione fattura da DDT fallita: {st} {gen}");
    let fatt_id = gen
        .get("fatture")
        .and_then(Value::as_array)
        .and_then(|a| a.first())
        .and_then(|x| x.get("id"))
        .and_then(Value::as_i64)
        .expect("id fattura da DDT");
    assert_eq!(giacenza_prodotto(&app, pid).await, 40.0, "fattura da DDT non deve fare doppio scarico");

    let (st, fatt) = app.get(&format!("/api/fatture/{fatt_id}")).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("EMESSA"));
    assert!((fatt.get("totale").and_then(Value::as_f64).unwrap_or(0.0) - 1220.0).abs() < 0.01);

    // 5. Pagamento parziale (500 €): la fattura resta EMESSA.
    let (st, p1) = app
        .post(
            "/api/pagamenti",
            json!({
                "fatturaId": fatt_id,
                "dataPagamento": oggi,
                "importo": 500.0,
                "metodo": "Bonifico",
                "tipo": "ENTRATA",
                "saldato": true
            }),
        )
        .await;
    assert!(st.is_success(), "pagamento parziale fallito: {st} {p1}");
    let (_, fatt) = app.get(&format!("/api/fatture/{fatt_id}")).await;
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("EMESSA"));

    // 6. Pagamento a saldo (720 €): 500 + 720 = 1220 € → la fattura passa automaticamente a PAGATA.
    let (st, p2) = app
        .post(
            "/api/pagamenti",
            json!({
                "fatturaId": fatt_id,
                "dataPagamento": oggi,
                "importo": 720.0,
                "metodo": "Bonifico",
                "tipo": "ENTRATA",
                "saldato": true
            }),
        )
        .await;
    assert!(st.is_success(), "pagamento saldo fallito: {st} {p2}");
    let (_, fatt) = app.get(&format!("/api/fatture/{fatt_id}")).await;
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("PAGATA"));

    // 7. Nota di credito parziale per reso di 2 pz (244 €): ricarica 2 pz (40 → 42)
    //    e registra storno parziale sulla fattura.
    let (st, nc) = app
        .post(
            "/api/note-credito",
            json!({
                "numero": "NC-1",
                "dataEmissione": oggi,
                "clienteId": cid,
                "fatturaId": fatt_id,
                "stato": "EMESSA",
                "righe": [{
                    "prodottoId": pid,
                    "codice": "ART-TEST-1",
                    "descrizione": "Reso 2 pezzi",
                    "quantita": 2.0,
                    "prezzo": 100.0,
                    "sconto": 0.0,
                    "iva": 22.0,
                    "unitaMisura": "pz"
                }]
            }),
        )
        .await;
    assert!(st.is_success(), "creazione nota di credito fallita: {st} {nc}");
    assert_eq!(giacenza_prodotto(&app, pid).await, 42.0, "la nota di credito deve ricaricare i 2 pz resi");

    // 8. Verifica movimenti di magazzino: presenti sia SCARICO (DDT) sia CARICO (NOTA_CREDITO).
    let (st, movs) = app.get(&format!("/api/movimenti-magazzino?prodottoId={pid}")).await;
    assert_eq!(st, StatusCode::OK);
    let arr = movs.as_array().expect("lista movimenti");
    assert!(arr.iter().any(|m| m.get("tipo").and_then(Value::as_str) == Some("SCARICO") && m.get("causale").and_then(Value::as_str) == Some("DDT")));
    assert!(arr.iter().any(|m| m.get("tipo").and_then(Value::as_str) == Some("CARICO") && m.get("causale").and_then(Value::as_str) == Some("NOTA_CREDITO")));

    // 9. Verifica list fatture espone `stornato == 244.0`.
    let (st, lista_f) = app.get("/api/fatture").await;
    assert_eq!(st, StatusCode::OK);
    let f_row = lista_f.as_array().unwrap().iter().find(|x| x.get("id").and_then(Value::as_i64) == Some(fatt_id)).unwrap();
    assert!((f_row.get("stornato").and_then(Value::as_f64).unwrap_or(0.0) - 244.0).abs() < 0.01);
}

#[tokio::test]
async fn nota_di_credito_totale_storna_fattura_e_annullamento_riallinea() {
    let app = TestApp::new("storno-totale");
    let (cid, pid) = crea_cliente_e_prodotto(&app, 50.0).await;
    let oggi = "2026-06-20";

    // Fattura immediata per 5 pz: scarica 50 → 45.
    let (st, f) = app
        .post(
            "/api/fatture",
            json!({
                "numero": "FAT-1",
                "dataEmissione": oggi,
                "clienteId": cid,
                "stato": "EMESSA",
                "righe": [{
                    "prodottoId": pid,
                    "codice": "ART-TEST-1",
                    "descrizione": "Articolo di prova",
                    "quantita": 5.0,
                    "prezzo": 100.0,
                    "sconto": 0.0,
                    "iva": 22.0,
                    "unitaMisura": "pz"
                }]
            }),
        )
        .await;
    assert!(st.is_success(), "creazione fattura fallita: {st} {f}");
    let fid = id_of(&f);
    assert_eq!(giacenza_prodotto(&app, pid).await, 45.0);

    // Nota di credito totale per gli stessi 5 pz: ricarica 45 → 50 e porta la fattura a STORNATA.
    let (st, nc) = app
        .post(
            "/api/note-credito",
            json!({
                "numero": "NC-TOT",
                "dataEmissione": oggi,
                "clienteId": cid,
                "fatturaId": fid,
                "stato": "EMESSA",
                "righe": [{
                    "prodottoId": pid,
                    "codice": "ART-TEST-1",
                    "descrizione": "Storno totale",
                    "quantita": 5.0,
                    "prezzo": 100.0,
                    "sconto": 0.0,
                    "iva": 22.0,
                    "unitaMisura": "pz"
                }]
            }),
        )
        .await;
    assert!(st.is_success(), "nota credito totale fallita: {st} {nc}");
    let nc_id = id_of(&nc);
    assert_eq!(giacenza_prodotto(&app, pid).await, 50.0);

    let (_, fatt) = app.get(&format!("/api/fatture/{fid}")).await;
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("STORNATA"));

    // Annullando la nota di credito, la fattura collegata deve tornare EMESSA.
    let (st, _) = app.patch(&format!("/api/note-credito/{nc_id}/stato"), json!({ "stato": "ANNULLATA" })).await;
    assert!(st.is_success());
    let (_, fatt) = app.get(&format!("/api/fatture/{fid}")).await;
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("EMESSA"));
}

#[tokio::test]
async fn pagamento_invalido_rifiutato_e_cancellazione_riapre_fattura() {
    let app = TestApp::new("pagamenti-validazione");
    let (cid, pid) = crea_cliente_e_prodotto(&app, 20.0).await;
    let oggi = "2026-06-25";

    let (st, f) = app
        .post(
            "/api/fatture",
            json!({
                "numero": "FAT-PAG",
                "dataEmissione": oggi,
                "clienteId": cid,
                "stato": "EMESSA",
                "righe": [{
                    "prodottoId": pid,
                    "codice": "ART-TEST-1",
                    "descrizione": "Articolo di prova",
                    "quantita": 1.0,
                    "prezzo": 100.0,
                    "sconto": 0.0,
                    "iva": 22.0,
                    "unitaMisura": "pz"
                }]
            }),
        )
        .await;
    assert!(st.is_success());
    let fid = id_of(&f);

    // Importo negativo rifiutato con 400.
    let (st, _) = app
        .post(
            "/api/pagamenti",
            json!({ "fatturaId": fid, "dataPagamento": oggi, "importo": -10.0, "metodo": "Bonifico", "tipo": "ENTRATA" }),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST, "un pagamento negativo deve essere rifiutato");

    // Saldo completo (122 €) → PAGATA.
    let (st, pag) = app
        .post(
            "/api/pagamenti",
            json!({ "fatturaId": fid, "dataPagamento": oggi, "importo": 122.0, "metodo": "Bonifico", "tipo": "ENTRATA", "saldato": true }),
        )
        .await;
    assert!(st.is_success());
    let pag_id = id_of(&pag);
    let (_, fatt) = app.get(&format!("/api/fatture/{fid}")).await;
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("PAGATA"));

    // Eliminando il pagamento, la fattura torna automaticamente EMESSA.
    let (st, _) = app.delete(&format!("/api/pagamenti/{pag_id}")).await;
    assert!(st.is_success());
    let (_, fatt) = app.get(&format!("/api/fatture/{fid}")).await;
    assert_eq!(fatt.get("stato").and_then(Value::as_str), Some("EMESSA"));
}
