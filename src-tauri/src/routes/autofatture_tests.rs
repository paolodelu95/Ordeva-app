use super::*;

#[cfg(test)]
mod tests {
    use super::*;

    /// Archivio minimo con l'azienda e un fornitore tedesco: la situazione tipo
    /// di un acquisto intracomunitario.
    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../schema/tenant.sql")).unwrap();
        c.execute(
            "INSERT INTO azienda (id, ragione_sociale, p_iva, indirizzo, cap, citta, provincia) \
             VALUES (1,'Rossi Srl','01234567890','Via Roma 1','37100','Verona','VR')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO fornitori (id, ragione_sociale, p_iva, stato, via, cap, citta) \
             VALUES (1,'Bauer GmbH','DE123456789','Germania','Hauptstr. 5','80331','Muenchen')",
            [],
        )
        .unwrap();
        c
    }

    fn autofattura_valida(c: &Connection) -> i64 {
        c.execute(
            "INSERT INTO autofatture (id,numero,data,tipo_documento,fornitore_id,fattura_estera_numero,\
             fattura_estera_data,valuta,cambio,totale_estero) \
             VALUES (1,'AF-1','2026-09-10','TD18',1,'R-778','2026-09-01','EUR',1,200.0)",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO autofatture_righe (autofattura_id,descrizione,codice,quantita,unita_misura,prezzo,iva) \
             VALUES (1,'Batterie 12V','B12',10,'PZ',20.0,22)",
            [],
        )
        .unwrap();
        1
    }

    /// Un'autofattura completa e coerente non deve avere nulla di bloccante:
    /// restano solo le conferme che deve mettere l'utente.
    #[test]
    fn senza_problemi_restano_solo_le_conferme_dell_utente() {
        let c = db();
        let id = autofattura_valida(&c);
        let v = calcola_verifiche(&c, id).unwrap();
        assert_eq!(v["bloccanti"], 0, "controlli: {}", v["controlli"]);
        assert!(!v["puoConfermare"].as_bool().unwrap());
        assert_eq!(v["conferme"].as_array().unwrap().len(), 6);
    }

    /// Se le righe copiate non fanno il totale scritto sulla fattura estera,
    /// vuol dire che l'OCR ha saltato o duplicato qualcosa: è bloccante.
    #[test]
    fn segnala_le_righe_che_non_quadrano_col_totale_del_documento() {
        let c = db();
        let id = autofattura_valida(&c);
        c.execute("UPDATE autofatture SET totale_estero=250.0 WHERE id=1", []).unwrap();
        let v = calcola_verifiche(&c, id).unwrap();
        let ctrl = v["controlli"].as_array().unwrap();
        let x = ctrl.iter().find(|x| x["id"] == "totale-non-quadra").expect("controllo assente");
        assert_eq!(x["esito"], "errore");
        assert_eq!(x["params"]["differenza"], -50.0);
    }

    /// TD18 vale per i beni acquistati in UE: con un fornitore extra-UE è sbagliato.
    #[test]
    fn td18_con_fornitore_extra_ue_e_un_errore() {
        let c = db();
        let id = autofattura_valida(&c);
        c.execute("UPDATE fornitori SET stato='Svizzera' WHERE id=1", []).unwrap();
        let v = calcola_verifiche(&c, id).unwrap();
        assert!(v["controlli"].as_array().unwrap().iter().any(|x| x["id"] == "td18-extra-ue"));
    }

    /// Il fornitore italiano è l'errore più grave: non c'è nessun reverse charge
    /// da assolvere e l'XML non sarebbe nemmeno generabile.
    #[test]
    fn rifiuta_il_fornitore_italiano() {
        let c = db();
        let id = autofattura_valida(&c);
        c.execute("UPDATE fornitori SET stato='Italia' WHERE id=1", []).unwrap();
        let v = calcola_verifiche(&c, id).unwrap();
        assert!(v["controlli"].as_array().unwrap().iter().any(|x| x["id"] == "fornitore-italiano"));
        assert!(v["bloccanti"].as_u64().unwrap() >= 1);
    }

    /// Emettere l'autofattura oltre il 15 del mese successivo è tardi: si avvisa
    /// ma non si blocca, perché il documento va comunque emesso.
    #[test]
    fn avvisa_se_si_e_fuori_termine() {
        let c = db();
        let id = autofattura_valida(&c);
        c.execute("UPDATE autofatture SET data='2026-10-20' WHERE id=1", []).unwrap();
        let v = calcola_verifiche(&c, id).unwrap();
        let x = v["controlli"].as_array().unwrap().iter().find(|x| x["id"] == "fuori-termine").cloned();
        let x = x.expect("controllo assente");
        assert_eq!(x["esito"], "attenzione");
        assert_eq!(x["params"]["limite"], "2026-10-15");
        assert_eq!(v["bloccanti"], 0);
    }

    #[test]
    fn il_termine_scavalca_l_anno() {
        assert_eq!(entro_il_15("2026-12-03").unwrap(), "2027-01-15");
        assert_eq!(entro_il_15("2026-01-31").unwrap(), "2026-02-15");
        assert!(entro_il_15("").is_none());
    }

    /// La conferma non passa finché l'utente non ha spuntato tutto, e dopo
    /// crea l'acquisto collegato per la doppia annotazione.
    #[test]
    fn la_conferma_richiede_le_spunte_e_genera_l_acquisto() {
        let mut c = db();
        let id = autofattura_valida(&c);
        assert!(!calcola_verifiche(&c, id).unwrap()["puoConfermare"].as_bool().unwrap());

        let spunte: Vec<String> = CONFERME.iter().filter(|(_, s)| *s).map(|(i, _)| i.to_string()).collect();
        let mappa: serde_json::Map<String, Value> =
            spunte.iter().map(|k| (k.clone(), json!("2026-09-10 10:00:00"))).collect();
        c.execute("UPDATE autofatture SET verifiche=?1 WHERE id=1", [Value::Object(mappa).to_string()])
            .unwrap();
        assert!(calcola_verifiche(&c, id).unwrap()["puoConfermare"].as_bool().unwrap());

        let acq = crea_acquisto_collegato(&mut c, id).unwrap();
        let numero: String = c
            .query_row("SELECT numero FROM acquisti WHERE id=?1", [acq], |r| r.get(0))
            .unwrap();
        assert_eq!(numero, "R-778", "l'acquisto porta il numero della fattura estera");
        let righe: i64 = c
            .query_row("SELECT COUNT(*) FROM acquisti_righe WHERE acquisto_id=?1", [acq], |r| r.get(0))
            .unwrap();
        assert_eq!(righe, 1);
    }

    /// Il tipo si propone leggendo nazione e forma delle righe, ma resta una
    /// proposta: chi ha comprato sa se erano beni o servizi.
    #[test]
    fn propone_il_tipo_guardando_nazione_e_righe() {
        let c = db();
        let merce = vec![json!({ "codice": "B12", "unitaMisura": "PZ" })];
        let servizio = vec![json!({ "codice": "", "unitaMisura": "" })];
        assert_eq!(tipo_suggerito(&c, Some(1), &merce).0, "TD18");
        assert_eq!(tipo_suggerito(&c, Some(1), &servizio).0, "TD17");
        c.execute("UPDATE fornitori SET stato='Stati Uniti' WHERE id=1", []).unwrap();
        assert_eq!(tipo_suggerito(&c, Some(1), &servizio).0, "TD17");
        assert_eq!(tipo_suggerito(&c, Some(1), &merce).0, "TD19");
        assert_eq!(tipo_suggerito(&c, None, &merce).0, "TD17");
    }
}

/// Prova del percorso completo, dalla lettura del PDF fino all'XML: passa dal
/// Router vero, quindi verifica anche le rotte e i nomi dei campi JSON su cui
/// si appoggia la pagina.
#[cfg(test)]
mod test_percorso_completo {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use serde_json::{json, Value};
    use tower::ServiceExt;

    use crate::db::AppState;

    struct Prova {
        state: AppState,
        dir: std::path::PathBuf,
    }

    impl Drop for Prova {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn prepara() -> Prova {
        let dir = std::env::temp_dir().join(format!(
            "ordeva-autofatt-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        let state = AppState::init(dir.clone(), dir.join("ordeva.json")).unwrap();
        {
            let conn = crate::web::tenant_conn(&state).unwrap();
            let conn = conn.lock().unwrap();
            conn.execute(
                "UPDATE azienda SET ragione_sociale='Rossi Srl', p_iva='01234567890', \
                 indirizzo='Via Roma 1', cap='37100', citta='Verona', provincia='VR' WHERE id=1",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO fornitori (id, ragione_sociale, p_iva, stato, via, cap, citta) \
                 VALUES (1,'Bauer GmbH','DE123456789','Germania','Hauptstr. 5','80331','Muenchen')",
                [],
            )
            .unwrap();
        }
        Prova { state, dir }
    }

    async fn chiama(state: &AppState, metodo: &str, uri: &str, corpo: Option<Value>) -> (StatusCode, String) {
        let router = crate::server::build_router(state.clone());
        let req = Request::builder().method(metodo).uri(uri);
        let req = match corpo {
            Some(v) => req
                .header("content-type", "application/json")
                .body(Body::from(serde_json::to_vec(&v).unwrap()))
                .unwrap(),
            None => req.body(Body::empty()).unwrap(),
        };
        let res = router.oneshot(req).await.unwrap();
        let stato = res.status();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (stato, String::from_utf8_lossy(&bytes).to_string())
    }

    async fn json(state: &AppState, metodo: &str, uri: &str, corpo: Option<Value>) -> Value {
        let (stato, testo) = chiama(state, metodo, uri, corpo).await;
        assert!(stato.is_success(), "{metodo} {uri} → {stato}: {testo}");
        serde_json::from_str(&testo).unwrap_or(Value::Null)
    }

    #[tokio::test]
    async fn dalla_scansione_all_xml() {
        let p = prepara();

        // 1. Le righe lette dalla fattura estera vengono copiate senza ritocchi.
        let creata = json(
            &p.state,
            "POST",
            "/api/autofatture/da-ocr",
            Some(json!({
                "fornitore": "Bauer GmbH",
                "pIva": "DE123456789",
                "numeroEstero": "R-778",
                "dataEstera": "2026-09-01",
                "totaleEstero": 200.0,
                "righe": [
                    { "descrizione": "Batterie 12V 60Ah", "codice": "B12", "quantita": 10, "unitaMisura": "PZ", "prezzo": 20.0 }
                ],
            })),
        )
        .await;
        let id = creata["id"].as_i64().unwrap();
        assert_eq!(creata["tipoSuggerito"], "TD18", "beni da fornitore UE");
        assert_eq!(creata["motivoTipo"], "beni-ue");

        let doc = json(&p.state, "GET", &format!("/api/autofatture/{id}"), None).await;
        assert_eq!(doc["righe"][0]["descrizione"], "Batterie 12V 60Ah");
        assert_eq!(doc["righe"][0]["codice"], "B12");
        assert_eq!(doc["righe"][0]["iva"], 22.0, "l'IVA italiana la mette il programma");
        assert_eq!(doc["totale"], 244.0);
        assert_eq!(doc["fornitoreId"], 1, "il fornitore è stato riconosciuto dalla P.IVA");

        // 2. Senza spunte non si conferma, per quanto tutto quadri.
        let v = json(&p.state, "GET", &format!("/api/autofatture/{id}/verifiche"), None).await;
        assert_eq!(v["bloccanti"], 0, "controlli: {}", v["controlli"]);
        assert_eq!(v["puoConfermare"], false);
        let (stato, testo) = chiama(&p.state, "POST", &format!("/api/autofatture/{id}/conferma"), Some(json!({}))).await;
        assert_eq!(stato, StatusCode::BAD_REQUEST, "{testo}");

        // 3. L'utente spunta una verifica per volta: solo l'ultima sblocca il tasto.
        let ids: Vec<String> = v["conferme"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["id"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(ids.len(), 6, "in euro il cambio non si chiede");
        for (i, chiave) in ids.iter().enumerate() {
            let r = json(
                &p.state,
                "POST",
                &format!("/api/autofatture/{id}/verifiche"),
                Some(json!({ chiave.as_str(): true })),
            )
            .await;
            let ultima = i + 1 == ids.len();
            assert_eq!(r["puoConfermare"], ultima, "dopo la spunta {chiave}");
        }

        // 4. Conferma: nasce anche l'acquisto, perché l'autofattura va annotata
        //    sia tra le vendite sia tra gli acquisti.
        let esito = json(&p.state, "POST", &format!("/api/autofatture/{id}/conferma"), Some(json!({}))).await;
        let acquisto_id = esito["acquistoId"].as_i64().unwrap();
        let acquisto = json(&p.state, "GET", &format!("/api/acquisti/{acquisto_id}"), None).await;
        assert_eq!(acquisto["numero"], "R-778");
        assert_eq!(acquisto["righe"][0]["descrizione"], "Batterie 12V 60Ah");
        assert_eq!(acquisto["totale"], 244.0);

        // 5. Confermata, l'autofattura non si modifica più.
        let (stato, _) = chiama(&p.state, "PUT", &format!("/api/autofatture/{id}"), Some(json!({ "numero": "X" }))).await;
        assert_eq!(stato, StatusCode::BAD_REQUEST);

        // 6. L'XML esce con le parti invertite e la fattura estera collegata.
        let (stato, xml) = chiama(&p.state, "GET", &format!("/api/autofatture/{id}/xml"), None).await;
        assert!(stato.is_success());
        assert!(xml.contains("<TipoDocumento>TD18</TipoDocumento>"));
        assert!(xml.contains("<Denominazione>Bauer GmbH</Denominazione>"));
        assert!(xml.contains("<IdDocumento>R-778</IdDocumento>"));
        assert!(xml.contains("<ImportoTotaleDocumento>244.00</ImportoTotaleDocumento>"));

        // 7. Riaprendola l'acquisto sparisce: niente doppie registrazioni.
        json(&p.state, "POST", &format!("/api/autofatture/{id}/riapri"), Some(json!({}))).await;
        let (stato, _) = chiama(&p.state, "GET", &format!("/api/acquisti/{acquisto_id}"), None).await;
        assert_eq!(stato, StatusCode::NOT_FOUND);
    }

    /// Eliminare un'autofattura confermata deve portarsi via anche l'acquisto
    /// generato con la conferma: altrimenti resterebbe una registrazione
    /// d'acquisto senza più il documento che la giustifica.
    #[tokio::test]
    async fn eliminare_si_porta_via_l_acquisto_collegato() {
        let p = prepara();
        let creata = json(&p.state, "POST", "/api/autofatture/da-ocr", Some(json!({
            "fornitore": "Bauer GmbH", "numeroEstero": "R-778", "dataEstera": "2026-09-01",
            "totaleEstero": 200.0,
            "righe": [{ "descrizione": "Batterie", "codice": "B12", "quantita": 10, "unitaMisura": "PZ", "prezzo": 20.0 }],
        }))).await;
        let id = creata["id"].as_i64().unwrap();
        let v = json(&p.state, "GET", &format!("/api/autofatture/{id}/verifiche"), None).await;
        for c in v["conferme"].as_array().unwrap() {
            json(&p.state, "POST", &format!("/api/autofatture/{id}/verifiche"),
                 Some(json!({ c["id"].as_str().unwrap(): true }))).await;
        }
        let esito = json(&p.state, "POST", &format!("/api/autofatture/{id}/conferma"), Some(json!({}))).await;
        let acquisto = esito["acquistoId"].as_i64().unwrap();

        let del = json(&p.state, "DELETE", &format!("/api/autofatture/{id}"), None).await;
        assert_eq!(del["acquistoEliminato"], acquisto);
        let (stato, _) = chiama(&p.state, "GET", &format!("/api/acquisti/{acquisto}"), None).await;
        assert_eq!(stato, StatusCode::NOT_FOUND, "acquisto rimasto orfano");
        let (stato, _) = chiama(&p.state, "GET", &format!("/api/autofatture/{id}"), None).await;
        assert_eq!(stato, StatusCode::NOT_FOUND);
    }

    /// Una già trasmessa allo SdI non si elimina né si riapre: è uscita, e si
    /// corregge solo con una nota di variazione.
    #[tokio::test]
    async fn una_gia_trasmessa_non_si_tocca_piu() {
        let p = prepara();
        let creata = json(&p.state, "POST", "/api/autofatture/da-ocr", Some(json!({
            "fornitore": "Bauer GmbH", "numeroEstero": "R-780", "dataEstera": "2026-09-01",
            "righe": [{ "descrizione": "Servizi", "quantita": 1, "prezzo": 100.0 }],
        }))).await;
        let id = creata["id"].as_i64().unwrap();
        {
            let conn = crate::web::tenant_conn(&p.state).unwrap();
            let conn = conn.lock().unwrap();
            conn.execute("UPDATE autofatture SET stato='CONFERMATA', stato_sdi='INVIATA' WHERE id=?1", [id]).unwrap();
        }
        let (stato, testo) = chiama(&p.state, "DELETE", &format!("/api/autofatture/{id}"), None).await;
        assert_eq!(stato, StatusCode::BAD_REQUEST, "{testo}");
        let (stato, _) = chiama(&p.state, "POST", &format!("/api/autofatture/{id}/riapri"), Some(json!({}))).await;
        assert_eq!(stato, StatusCode::BAD_REQUEST);
    }

    /// Non si trasmette una bozza: prima le verifiche, poi la conferma, poi lo SdI.
    #[tokio::test]
    async fn non_si_trasmette_una_bozza() {
        let p = prepara();
        let creata = json(&p.state, "POST", "/api/autofatture/da-ocr", Some(json!({
            "fornitore": "Bauer GmbH", "numeroEstero": "R-781", "dataEstera": "2026-09-01",
            "righe": [{ "descrizione": "Servizi", "quantita": 1, "prezzo": 100.0 }],
        }))).await;
        let (stato, testo) = chiama(&p.state, "POST",
            &format!("/api/autofatture/{}/invia-sdi", creata["id"].as_i64().unwrap()), Some(json!({}))).await;
        assert_eq!(stato, StatusCode::BAD_REQUEST);
        assert!(testo.contains("verifiche"), "{testo}");
    }

    /// Se dal documento non esce nessuna riga la bozza si crea lo stesso, con una
    /// riga da riempire: l'utente ha il documento davanti e può ricopiarlo. Prima
    /// riceveva un errore e restava senza niente.
    #[tokio::test]
    async fn senza_righe_lette_crea_comunque_la_bozza() {
        let p = prepara();
        let creata = json(
            &p.state,
            "POST",
            "/api/autofatture/da-ocr",
            Some(json!({
                "fornitore": "Bauer GmbH",
                "numeroEstero": "R-999",
                "dataEstera": "2026-09-01",
                "righe": [],
            })),
        )
        .await;
        assert_eq!(creata["righeLette"], 0);
        let doc = json(&p.state, "GET", &format!("/api/autofatture/{}", creata["id"].as_i64().unwrap()), None).await;
        assert_eq!(doc["righe"].as_array().unwrap().len(), 1);
        assert_eq!(doc["righe"][0]["descrizione"], "");
        assert_eq!(doc["fatturaEsteraNumero"], "R-999", "gli estremi letti restano");
    }

    /// Fattura in dollari: gli importi si registrano in euro, ma quelli originali
    /// restano visibili per il confronto, e il cambio diventa una verifica in più.
    #[tokio::test]
    async fn la_valuta_estera_aggiunge_una_verifica() {
        let p = prepara();
        let creata = json(
            &p.state,
            "POST",
            "/api/autofatture/da-ocr",
            Some(json!({
                "fornitore": "Bauer GmbH",
                "numeroEstero": "US-1",
                "dataEstera": "2026-09-01",
                "valuta": "usd",
                "cambio": 0.9,
                "totaleEstero": 100.0,
                "righe": [{ "descrizione": "Consulenza", "quantita": 1, "prezzo": 100.0 }],
            })),
        )
        .await;
        let id = creata["id"].as_i64().unwrap();
        assert_eq!(creata["tipoSuggerito"], "TD17", "nessun codice né unità: sono servizi");

        let doc = json(&p.state, "GET", &format!("/api/autofatture/{id}"), None).await;
        assert_eq!(doc["valuta"], "USD");
        assert_eq!(doc["righe"][0]["prezzoValuta"], 100.0, "l'importo originale resta");
        assert_eq!(doc["righe"][0]["prezzo"], 90.0, "in euro al cambio indicato");

        let v = json(&p.state, "GET", &format!("/api/autofatture/{id}/verifiche"), None).await;
        let ids: Vec<&str> = v["conferme"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&"cambio"), "manca la conferma sul cambio: {ids:?}");
        assert_eq!(v["bloccanti"], 0, "controlli: {}", v["controlli"]);
    }
}
