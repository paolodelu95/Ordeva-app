//! Test unitari e corpus XSD per la generazione XML FatturaPA.

use super::*;

#[cfg(test)]
mod test_autofattura {
    use super::*;

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema/tenant.sql")).unwrap();
        c.execute(
            "INSERT INTO azienda (id, ragione_sociale, p_iva, cod_fiscale, indirizzo, cap, citta, provincia) \
             VALUES (1,'Rossi Srl','01234567890','01234567890','Via Roma 1','37100','Verona','VR')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO fornitori (id, ragione_sociale, p_iva, stato, via, cap, citta) \
             VALUES (1,'Bauer GmbH','DE123456789','Germania','Hauptstr. 5','80331','Muenchen')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO autofatture (id,numero,data,tipo_documento,fornitore_id,fattura_estera_numero,fattura_estera_data) \
             VALUES (1,'AF-1','2026-09-10','TD18',1,'R-778','2026-09-01')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO autofatture_righe (autofattura_id,descrizione,quantita,unita_misura,prezzo,iva) \
             VALUES (1,'Batterie 12V',10,'PZ',20.0,22)",
            [],
        )
        .unwrap();
        c
    }

    /// Nell'autofattura le parti sono invertite: cedente è il fornitore estero,
    /// cessionario è chi usa il gestionale. Se si sbaglia questo, lo SdI scarta.
    #[test]
    fn il_cedente_e_il_fornitore_estero_e_il_cessionario_l_azienda() {
        let x = build_autofattura_pa(&db(), 1).unwrap();
        let cedente = x.split("<CedentePrestatore>").nth(1).unwrap();
        let cedente = cedente.split("</CedentePrestatore>").next().unwrap();
        assert!(cedente.contains("<Denominazione>Bauer GmbH</Denominazione>"));
        assert!(cedente.contains("<IdPaese>DE</IdPaese>"));
        assert!(cedente.contains("<IdCodice>DE123456789</IdCodice>"));

        let cess = x.split("<CessionarioCommittente>").nth(1).unwrap();
        let cess = cess.split("</CessionarioCommittente>").next().unwrap();
        assert!(cess.contains("<Denominazione>Rossi Srl</Denominazione>"));
        assert!(cess.contains("<IdCodice>01234567890</IdCodice>"));
    }

    /// Tipo documento, estremi della fattura estera e IVA italiana: sono i tre
    /// elementi che distinguono l'autofattura da una fattura qualsiasi.
    #[test]
    fn riporta_tipo_fattura_collegata_e_imposta() {
        let x = build_autofattura_pa(&db(), 1).unwrap();
        assert!(x.contains("<TipoDocumento>TD18</TipoDocumento>"));
        assert!(x.contains("<IdDocumento>R-778</IdDocumento>"));
        assert!(x.contains("<Data>2026-09-01</Data>"));
        assert!(x.contains("<ImponibileImporto>200.00</ImponibileImporto>"));
        assert!(x.contains("<Imposta>44.00</Imposta>"));
        assert!(x.contains("<ImportoTotaleDocumento>244.00</ImportoTotaleDocumento>"));
        assert!(x.contains("<Divisa>EUR</Divisa>"), "gli importi si registrano in euro");
    }

    /// Un fornitore italiano o senza nazione riconoscibile non può stare in
    /// un'autofattura per acquisti esteri: meglio fermarsi qui che allo SdI.
    #[test]
    fn si_rifiuta_di_generare_con_un_fornitore_non_estero() {
        let c = db();
        c.execute("UPDATE fornitori SET stato='Italia' WHERE id=1", []).unwrap();
        assert!(build_autofattura_pa(&c, 1).is_err());
        c.execute("UPDATE fornitori SET stato='Terra di mezzo' WHERE id=1", []).unwrap();
        let e = build_autofattura_pa(&c, 1).unwrap_err().to_string();
        assert!(e.contains("Nazione"), "messaggio poco chiaro: {e}");
    }

    /// Senza partita IVA (fornitori che non ne hanno) si usa il codice
    /// convenzionale, altrimenti il file non sarebbe nemmeno valido.
    #[test]
    fn senza_partita_iva_usa_il_codice_convenzionale() {
        let c = db();
        c.execute("UPDATE fornitori SET p_iva='' WHERE id=1", []).unwrap();
        let x = build_autofattura_pa(&c, 1).unwrap();
        assert!(x.contains("<IdCodice>OO99999999999</IdCodice>"));
    }
}

#[cfg(test)]
mod test_tipo_e_natura {
    use super::*;

    /// Fattura del 30/09 a un cliente, con una riga al 22%; due aliquote a 0%,
    /// una con Natura (E10 → N4) e una senza (X0).
    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema/tenant.sql")).unwrap();
        c.execute("INSERT INTO clienti (id, ragione_sociale) VALUES (1,'Ferramenta Bianchi')", []).unwrap();
        c.execute("INSERT INTO aliquote_iva (nome, valore, codice, natura) VALUES ('Esente art. 10',0,'E10','N4')", []).unwrap();
        c.execute("INSERT INTO aliquote_iva (nome, valore, codice, natura) VALUES ('Senza natura',0,'X0',NULL)", []).unwrap();
        c.execute("INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato) VALUES (1,'2026/7','2026-09-30',1,'EMESSA')", []).unwrap();
        c.execute("INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva) VALUES (1,'Viti',10,2,22)", []).unwrap();
        c
    }

    fn ddt(c: &Connection, id: i64, numero: &str, data: &str) {
        c.execute("INSERT INTO ddt (id, numero, data_emissione, cliente_id) VALUES (?1,?2,?3,1)", rusqlite::params![id, numero, data]).unwrap();
        c.execute("INSERT INTO fatture_ddt (fattura_id, ddt_id) VALUES (1,?1)", [id]).unwrap();
    }

    fn tipo(xml: &str) -> &str {
        let i = xml.find("<TipoDocumento>").unwrap() + "<TipoDocumento>".len();
        &xml[i..i + 4]
    }

    /// Quantità × (prezzo − sconto) deve ridare il totale della riga entro il
    /// centesimo, altrimenti lo SdI scarta il file (errore 00423).
    #[test]
    fn prezzo_quantita_e_sconto_ridanno_il_totale_della_riga() {
        let casi = [
            (15.0, 53.278689, 0.0),    // 65,00 ivato, scorporato
            (1.234, 8.5, 0.0),         // merce a peso
            (1000.0, 12.5, 33.333333), // sconto calcolato per arrivare a una cifra
            (3.0, 10.0, 12.5),
        ];
        for (q, p, sc) in casi {
            let c = db();
            c.execute("UPDATE fatture_righe SET quantita=?1, prezzo=?2, sconto=?3", [q, p, sc]).unwrap();
            let x = build_fattura_pa(&c, 1, false).unwrap();
            let campo = |nome: &str| -> f64 {
                let dopo = x.split(&format!("<{nome}>")).nth(1);
                dopo.map_or(0.0, |d| d.split('<').next().unwrap().parse().unwrap())
            };
            let riga = campo("Quantita")
                * (campo("PrezzoUnitario") * (1.0 - campo("Percentuale") / 100.0) - campo("Importo"));
            assert!((riga - campo("PrezzoTotale")).abs() < 0.0101, "{q} × {p} −{sc}%: {riga} in\n{x}");
        }
    }

    /// I numeri tondi restano scritti con due decimali, lo sconto in percentuale.
    #[test]
    fn i_numeri_tondi_restano_a_due_decimali() {
        let c = db();
        c.execute("UPDATE fatture_righe SET sconto=12.5", []).unwrap();
        let x = build_fattura_pa(&c, 1, false).unwrap();
        for atteso in ["<Quantita>10.00<", "<PrezzoUnitario>2.00<", "<Percentuale>12.50<"] {
            assert!(x.contains(atteso), "manca {atteso}");
        }
    }

    #[test]
    fn senza_ddt_e_immediata() {
        let c = db();
        assert_eq!(tipo(&build_fattura_pa(&c, 1, false).unwrap()), "TD01");
    }

    #[test]
    fn ddt_del_mese_rendono_la_fattura_differita_e_finiscono_in_dati_ddt() {
        let c = db();
        ddt(&c, 1, "D12", "2026-09-03");
        ddt(&c, 2, "D19", "2026-09-17");
        let xml = build_fattura_pa(&c, 1, false).unwrap();
        assert_eq!(tipo(&xml), "TD24");
        assert!(xml.contains("<NumeroDDT>D12</NumeroDDT>\n      <DataDDT>2026-09-03</DataDDT>"));
        assert!(xml.contains("<NumeroDDT>D19</NumeroDDT>"));
    }

    #[test]
    fn ddt_dello_stesso_giorno_accompagna_una_immediata() {
        let c = db();
        ddt(&c, 1, "D30", "2026-09-30");
        assert_eq!(tipo(&build_fattura_pa(&c, 1, false).unwrap()), "TD01");
    }

    #[test]
    fn la_scelta_manuale_vince_sull_automatico() {
        let c = db();
        ddt(&c, 1, "D12", "2026-09-03");
        c.execute("UPDATE fatture SET tipo_documento='TD01' WHERE id=1", []).unwrap();
        assert_eq!(tipo(&build_fattura_pa(&c, 1, false).unwrap()), "TD01");
        c.execute("DELETE FROM fatture_ddt", []).unwrap();
        c.execute("UPDATE fatture SET tipo_documento='TD24' WHERE id=1", []).unwrap();
        assert_eq!(tipo(&build_fattura_pa(&c, 1, false).unwrap()), "TD24");
    }

    #[test]
    fn ddt_scritto_a_mano_e_collegato_non_si_ripete() {
        let c = db();
        ddt(&c, 1, "D12", "2026-09-03");
        c.execute("INSERT INTO fatture_riferimenti (fattura_id, tipo, numero, data, ordine) VALUES (1,'DDT','D12','2026-09-03',0)", []).unwrap();
        let xml = build_fattura_pa(&c, 1, false).unwrap();
        assert_eq!(xml.matches("<NumeroDDT>D12</NumeroDDT>").count(), 1);
    }

    #[test]
    fn riferimenti_in_ordine_di_schema() {
        let c = db();
        c.execute("INSERT INTO fatture_riferimenti (fattura_id, tipo, numero, data, ordine) VALUES (1,'DDT','D1','2026-09-01',0)", []).unwrap();
        c.execute("INSERT INTO fatture_riferimenti (fattura_id, tipo, numero, data, ordine) VALUES (1,'ORDINE_ACQUISTO','OA9','',1)", []).unwrap();
        let xml = build_fattura_pa(&c, 1, false).unwrap();
        assert!(xml.find("<DatiOrdineAcquisto>").unwrap() < xml.find("<DatiDDT>").unwrap());
    }

    #[test]
    fn iva_zero_con_natura_la_riporta() {
        let c = db();
        c.execute("INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva, codice_iva) VALUES (1,'Corso',1,100,0,'E10')", []).unwrap();
        let xml = build_fattura_pa(&c, 1, false).unwrap();
        assert!(xml.contains("<Natura>N4</Natura>"));
    }

    #[test]
    fn iva_zero_senza_natura_si_ferma_invece_di_indovinare() {
        let c = db();
        for codice in ["", "X0", "INESISTENTE"] {
            c.execute("DELETE FROM fatture_righe WHERE iva=0", []).unwrap();
            c.execute("INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva, codice_iva) VALUES (1,'Export',1,100,0,?1)", [codice]).unwrap();
            let err = build_fattura_pa(&c, 1, false).unwrap_err();
            assert!(err.downcast_ref::<DocumentoIncompleto>().is_some(), "codice {codice:?}: {err}");
            assert!(err.to_string().contains("riga 2"), "{err}");
        }
    }

    #[test]
    fn riga_da_zero_euro_senza_natura_resta_fuori() {
        let c = db();
        c.execute("INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva) VALUES (1,'Riferimento fattura n. 3',0,0,0)", []).unwrap();
        let xml = build_fattura_pa(&c, 1, false).unwrap();
        assert!(!xml.contains("Riferimento fattura"));
        assert_eq!(xml.matches("<DettaglioLinee>").count(), 1);
    }

    #[test]
    fn le_righe_nota_non_chiedono_natura() {
        let c = db();
        c.execute("INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva, tipo) VALUES (1,'Rif. DDT D12',0,0,0,'NOTA')", []).unwrap();
        assert!(build_fattura_pa(&c, 1, false).is_ok());
    }

    #[test]
    fn nota_di_credito_legge_la_natura_della_propria_riga() {
        let c = db();
        c.execute("INSERT INTO note_credito (id, numero, data_emissione, cliente_id) VALUES (1,'NC1','2026-09-30',1)", []).unwrap();
        c.execute("INSERT INTO note_credito_righe (nota_credito_id, descrizione, quantita, prezzo, iva, codice_iva) VALUES (1,'Reso corso',1,100,0,'E10')", []).unwrap();
        let xml = build_fattura_pa(&c, 1, true).unwrap();
        assert!(xml.contains("<TipoDocumento>TD04</TipoDocumento>"));
        assert!(xml.contains("<Natura>N4</Natura>"));
    }

    #[test]
    fn cassa_a_iva_zero_prende_la_natura_unica_delle_righe() {
        let c = db();
        c.execute("DELETE FROM fatture_righe", []).unwrap();
        c.execute("INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva, codice_iva) VALUES (1,'Consulenza',1,1000,0,'E10')", []).unwrap();
        c.execute("UPDATE fatture SET cassa_tipo='TC22', cassa_aliquota=4, cassa_iva=0 WHERE id=1", []).unwrap();
        let xml = build_fattura_pa(&c, 1, false).unwrap();
        assert!(xml.contains("<AliquotaIVA>0.00</AliquotaIVA>\n          <Natura>N4</Natura>\n        </DatiCassaPrevidenziale>"));
        // Cassa a 0% su sole righe imponibili: nessuna Natura da cui partire.
        c.execute("UPDATE fatture_righe SET iva=22, codice_iva=''", []).unwrap();
        assert!(build_fattura_pa(&c, 1, false).is_err());
    }
}

#[cfg(test)]
#[path = "xml_corpus_tests.rs"]
mod corpus;

#[cfg(test)]
mod test_allegati {
    use super::*;
    use std::process::Command;

    /// Fattura minima ma completa (azienda e cliente coi dati che lo SdI vuole),
    /// così l'XML si può validare davvero contro lo schema ufficiale.
    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema/tenant.sql")).unwrap();
        c.execute(
            "INSERT INTO azienda (id, ragione_sociale, p_iva, indirizzo, cap, citta, provincia, stato, regime_fiscale) \
             VALUES (1,'Collaudo S.r.l.','00743110157','Via della Prova 12','20090','Assago','MI','IT','RF01')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO clienti (id, ragione_sociale, p_iva, via, cap, citta, provincia, stato, sdi) \
             VALUES (1,'Rossi Impianti S.r.l.','12345678901','Via Roma 1','20100','Milano','MI','IT','M5UXCR1')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO fatture (id, numero, data_emissione, cliente_id, stato) VALUES (1,'2026/1','2026-09-30',1,'EMESSA')",
            [],
        )
        .unwrap();
        c.execute(
            "INSERT INTO fatture_righe (fattura_id, descrizione, quantita, prezzo, iva) VALUES (1,'Consulenza',1,100,22)",
            [],
        )
        .unwrap();
        c
    }

    const PDF: &[u8] = b"%PDF-1.4 finta";

    /// Con l'impostazione accesa (default) il PDF entra nel file.
    #[test]
    fn il_pdf_entra_nel_file() {
        let c = db();
        let xml = build_fattura_pa_con_pdf(&c, 1, false, Some(("Fattura_2026-1.pdf", PDF))).unwrap();
        assert!(xml.contains("<NomeAttachment>Fattura_2026-1.pdf</NomeAttachment>"));
        assert!(xml.contains("<FormatoAttachment>PDF</FormatoAttachment>"));
        // base64 di "%PDF-1.4 finta"
        assert!(xml.contains("<Attachment>JVBERi0xLjQgZmludGE=</Attachment>"));
    }

    /// Spenta in Impostazioni, il file torna quello di sempre anche se il PDF arriva.
    #[test]
    fn spenta_l_impostazione_il_pdf_resta_fuori() {
        let c = db();
        c.execute("UPDATE azienda SET allega_pdf_sdi=0 WHERE id=1", []).unwrap();
        let xml = build_fattura_pa_con_pdf(&c, 1, false, Some(("Fattura.pdf", PDF))).unwrap();
        assert!(!xml.contains("<Allegati>"));
    }

    /// Senza PDF (es. scarico dell'XML "nudo") nessun blocco.
    #[test]
    fn senza_pdf_nessun_blocco() {
        let c = db();
        assert!(!build_fattura_pa(&c, 1, false).unwrap().contains("<Allegati>"));
    }

    /// Il nome più lungo del consentito si taglia a 60: il tracciato non ammette
    /// di più e lo SdI scarterebbe il file.
    #[test]
    fn il_nome_lungo_viene_tagliato() {
        let c = db();
        let lungo = format!("{}.pdf", "A".repeat(80));
        let xml = build_fattura_pa_con_pdf(&c, 1, false, Some((&lungo, PDF))).unwrap();
        let nome = xml.split("<NomeAttachment>").nth(1).unwrap().split("</NomeAttachment>").next().unwrap();
        assert_eq!(nome.chars().count(), 60);
    }

    /// Lo schema vuole `Allegati` ALLA FINE del corpo, dopo DatiPagamento: in
    /// mezzo, il file è formalmente sbagliato e lo SdI lo scarta.
    #[test]
    fn il_blocco_sta_in_fondo_al_corpo_e_passa_lo_schema() {
        let c = db();
        let xml = build_fattura_pa_con_pdf(&c, 1, false, Some(("Fattura.pdf", PDF))).unwrap();

        let allegati = xml.find("<Allegati>").expect("blocco Allegati assente");
        let beni = xml.find("</DatiBeniServizi>").unwrap();
        let fine = xml.find("</FatturaElettronicaBody>").unwrap();
        assert!(beni < allegati && allegati < fine, "il blocco Allegati è fuori posto");

        // Validazione contro lo schema ufficiale (come il corpus: in CI è obbligatoria).
        let xmllint = Command::new("xmllint").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
        if !xmllint {
            assert!(std::env::var_os("CI").is_none(), "xmllint non trovato: in CI la validazione XSD è obbligatoria");
            eprintln!("ATTENZIONE: xmllint non trovato, validazione XSD saltata");
            return;
        }
        let file = std::env::temp_dir().join(format!("ordeva-allegati-{}.xml", std::process::id()));
        std::fs::write(&file, &xml).unwrap();
        let xsd = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("xsd").join("FatturaPA.xsd");
        let out = Command::new("xmllint").args(["--noout", "--nonet", "--schema"]).arg(&xsd).arg(&file).output().unwrap();
        let _ = std::fs::remove_file(&file);
        assert!(out.status.success(), "XSD: {}", String::from_utf8_lossy(&out.stderr));
    }
}
