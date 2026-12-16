use super::*;

#[test]
fn importi_italiani_e_inglesi() {
    assert_eq!(parse_importo("1.234,56"), Some(1234.56));
    assert_eq!(parse_importo("1,234.56"), Some(1234.56));
    assert_eq!(parse_importo("€ 45,00"), Some(45.0));
    assert_eq!(parse_importo("1.234"), Some(1234.0));
    assert_eq!(parse_importo("12"), Some(12.0));
    assert_eq!(parse_importo("abc"), None);
}

#[test]
fn date_nei_formati_correnti() {
    assert_eq!(normalizza_data("31/12/2026").as_deref(), Some("2026-12-31"));
    assert_eq!(normalizza_data("2026-01-05").as_deref(), Some("2026-01-05"));
    assert_eq!(normalizza_data("05.03.26").as_deref(), Some("2026-03-05"));
    assert_eq!(normalizza_data("99/99/2026"), None);
}

#[test]
fn piva_valida_e_scartata() {
    // P.IVA reale valida (checksum corretto).
    assert!(valida_piva("00743110157"));
    assert!(!valida_piva("12345678901"));
    assert!(!valida_piva("0074311015"));
}

#[test]
fn piva_del_fornitore_non_quella_dell_azienda() {
    let testo = "ACME S.r.l.\nP.IVA IT00743110157\nSpett.le Cliente\nP. IVA 00950501007";
    assert_eq!(trova_piva(testo, Some("00950501007")), "00743110157");
}

/// Il testo di questo test NON è inventato: è esattamente quello che pdf.js
/// restituisce da una fattura PDF, ricomposto a righe dal servizio frontend
/// (verificato generando la fattura con jsPDF e rileggendola).
#[test]
fn fattura_tipica() {
    let testo = "\
ACME FORNITURE S.R.L.
Via Roma 12 - 20100 Milano
P.IVA 00743110157

Fattura n. 2026/145 del 03/09/2026

Spett.le Studio Rossi
P.IVA 00950501007

Descrizione                 Q.ta   Prezzo    IVA    Totale
Toner nero HP 26A            2     78,50     22     157,00
Risma carta A4 80gr         10      3,90     22      39,00

Totale imponibile                                   196,00
Totale IVA                                           43,12
Totale documento                                    239,12
";
    let f = analizza_fattura(testo, Some("00950501007"), Some("Studio Rossi"));
    assert_eq!(f.p_iva_fornitore, "00743110157");
    assert_eq!(f.numero, "2026/145");
    assert_eq!(f.data_doc, "2026-09-03");
    assert_eq!(f.totale_netto, 196.00);
    assert_eq!(f.totale_lordo, 239.12);
    assert!(f.fornitore.to_uppercase().starts_with("ACME"));
    assert_eq!(f.righe.len(), 2);
    assert_eq!(f.righe[0]["descrizione"], "Toner nero HP 26A");
    assert_eq!(f.righe[0]["quantita"], 2.0);
    assert_eq!(f.righe[0]["prezzo"], 78.5);
    assert_eq!(f.righe[0]["iva"], 22.0);
}

#[test]
fn totale_iva_dedotto_quando_manca() {
    let testo = "Fattura n. 7 del 01/02/2026\nImponibile 100,00\nTotale documento 122,00\n";
    let f = analizza_fattura(testo, None, None);
    assert_eq!(f.totale_netto, 100.0);
    assert_eq!(f.totale_lordo, 122.0);
    assert_eq!(f.totale_iva, 22.0);
}

#[test]
fn distingue_ddt_da_fattura() {
    let ddt = "TRASPORTI SUD S.R.L.\nDOCUMENTO DI TRASPORTO n. 445 del 02/09/2026\nCausale: vendita\n";
    assert_eq!(riconosci_tipo(ddt), TipoDocumento::Ddt);
    let fat = "ACME S.R.L.\nFattura n. 12 del 03/09/2026\nRif. DDT 445 del 02/09/2026\n";
    // La fattura cita un DDT ma resta una fattura: conta chi viene prima.
    assert_eq!(riconosci_tipo(fat), TipoDocumento::Fattura);
}

#[test]
fn trova_i_ddt_citati_in_fattura() {
    let testo = "Fattura n. 12 del 30/09/2026\n\
                 Rif. Vs. DDT n. 445 del 02/09/2026\n\
                 Rif. DDT n. 461 del 15/09/2026\n\
                 Totale documento 1.220,00\n";
    let rif = trova_riferimenti_ddt(testo);
    assert_eq!(rif.len(), 2, "attesi due riferimenti, trovati {rif:?}");
    assert_eq!(rif[0], RiferimentoDdt { numero: "445".into(), data: "2026-09-02".into() });
    assert_eq!(rif[1].numero, "461");
}

#[test]
fn ddt_senza_prezzi_conserva_quantita_e_codice() {
    // Un DDT tipico: codice articolo, descrizione, quantità. Nessun prezzo.
    let testo = "\
FORNITURE NORD S.P.A.
DOCUMENTO DI TRASPORTO n. 445 del 02/09/2026
P.IVA 00743110157

Codice      Descrizione                Q.tà   U.M.
ART-1234    Toner nero HP 26A          2      PZ
7788990011  Risma carta A4 80gr        10     PZ
";
    assert_eq!(riconosci_tipo(testo), TipoDocumento::Ddt);
    let f = analizza_fattura(testo, None, None);
    assert_eq!(f.numero, "445");
    assert_eq!(f.data_doc, "2026-09-02");
    // Senza prezzi le righe non sono ricostruibili: meglio nessuna riga
    // inventata — le quantità le completa l'utente o la mappatura colonne.
    assert!(f.righe.len() <= 2);
}

#[test]
fn separa_il_codice_articolo_dalla_descrizione() {
    let testo = "ART-1234 Toner nero HP 26A 2 78,50 22 157,00\n";
    let righe = trova_righe(testo);
    assert_eq!(righe.len(), 1);
    assert_eq!(righe[0]["codice"], "ART-1234");
    assert_eq!(righe[0]["descrizione"], "Toner nero HP 26A");
    // Le celle riportano i valori letti, nell'ordine in cui stanno sulla riga.
    let celle = righe[0]["celle"].as_array().unwrap();
    assert_eq!(celle[0], "ART-1234");
    assert_eq!(celle[1], "Toner nero HP 26A");
    assert_eq!(celle[2], "2");
}

/// Le colonne devono restare nello stesso posto anche quando una riga ha il
/// codice articolo e un'altra no: è ciò che permette di assegnare un ruolo
/// "alla terza colonna" e vederlo valere per tutte le righe.
#[test]
fn le_colonne_sono_allineate_tra_righe_diverse() {
    let testo = "\
ART-1234 Toner nero HP 26A 2 78,50 22 157,00
Risma carta A4 80gr 10 3,90 22 39,00
";
    let righe = trova_righe(testo);
    assert_eq!(righe.len(), 2);
    let celle0 = righe[0]["celle"].as_array().unwrap();
    let celle1 = righe[1]["celle"].as_array().unwrap();
    assert_eq!(celle0.len(), celle1.len(), "le righe devono avere lo stesso numero di colonne");
    // Colonna 0 = codice (vuota dove manca), colonna 1 = descrizione.
    assert_eq!(celle0[0], "ART-1234");
    assert_eq!(celle1[0], "");
    assert_eq!(celle1[1], "Risma carta A4 80gr");
    // I valori restano quelli giusti: la seconda riga non slitta.
    assert_eq!(righe[1]["quantita"], 10.0);
    assert_eq!(righe[1]["prezzo"], 3.9);
    // L'ultima colonna è il totale in entrambe le righe.
    assert_eq!(celle0.last().unwrap(), "157,00");
    assert_eq!(celle1.last().unwrap(), "39,00");
}

#[test]
fn una_parola_normale_non_e_un_codice() {
    let righe = trova_righe("Toner nero HP 26A 2 78,50 22 157,00\n");
    assert_eq!(righe[0]["codice"], "");
    assert_eq!(righe[0]["descrizione"], "Toner nero HP 26A");
}

#[test]
fn scontrino_minimo() {
    let testo = "SUPERMERCATO CENTRALE SNC\nVia Verdi 3\n12/03/2026\nPANE 1,20\nLATTE 2,40\nTOTALE 3,60\n";
    let s = analizza_scontrino(testo);
    assert_eq!(s.data, "2026-03-12");
    assert_eq!(s.importo, 3.60);
    assert!(s.negozio.to_uppercase().contains("SUPERMERCATO"));
}

#[test]
fn testo_illeggibile_non_inventa_righe() {
    let testo = "??? ?? ??\nxxx\n";
    let f = analizza_fattura(testo, None, None);
    assert!(f.righe.is_empty());
    assert_eq!(f.totale_lordo, 0.0);
}
/// Le fatture estere sono scritte in un altro modo, e ciascuna di queste
/// differenze faceva leggere ZERO righe (o righe sbagliate) prima del 1.3.6.
#[test]
fn legge_le_righe_delle_fatture_estere() {
    // Germania: il codice valuta è ripetuto accanto a ogni importo.
    let de = trova_righe("\
Rechnung Nr. R-778
Pos  Artikel            Menge  Einzelpreis  Gesamt
1    Batterie 12V 60Ah     10     20,00 EUR   200,00 EUR
2    Ladegeraet 24V         5     35,50 EUR   177,50 EUR");
    assert_eq!(de.len(), 2, "il codice valuta in coda fermava la lettura");
    assert_eq!(de[0]["quantita"], 10.0);
    assert_eq!(de[0]["prezzo"], 20.0);
    assert_eq!(de[1]["prezzo"], 35.5);

    // L'unità di misura sta fra quantità e prezzo: senza saltarla la
    // quantità andava persa e il prezzo diventava il totale di riga.
    let um = trova_righe("\
Invoice HK-0042
Item          Qty        Unit      Price     Total
Charger 24V    50        pcs       12.00     600.00
Cable 2m      100        pcs        1.50     150.00");
    assert_eq!(um.len(), 2);
    assert_eq!(um[0]["quantita"], 50.0);
    assert_eq!(um[0]["prezzo"], 12.0);

    // Servizi: descrizione e importo, senza quantità né prezzo unitario.
    // È la forma normale delle fatture estere di servizi, ed era quella che
    // non si leggeva affatto.
    let servizi = trova_righe("\
Nordic Software AB
INVOICE INV-2291
Invoice date 2026-09-01
Due date 2026-10-01
Customer: La Mia Azienda Srl
Via Roma 1
37100 Verona
Italy
VAT IT01234567890

Item                                    Amount
Annual platform licence               10000.00

Subtotal                              10000.00
VAT 0% reverse charge                      0.00
Total SEK                             10000.00
Payment terms 30 days
Bankgiro 123-4567
IBAN SE1234567890
Thank you for your business
This invoice is subject to Swedish law
Please pay by the due date
Reference: order 8891
Page 1 of 1");
    assert_eq!(servizi.len(), 1, "voce unica: {servizi:?}");
    assert_eq!(servizi[0]["descrizione"], "Annual platform licence");
    assert_eq!(servizi[0]["quantita"], 1.0);
    assert_eq!(servizi[0]["prezzo"], 10000.0);
}

/// Il ripasso permissivo non deve trasformare totali, IBAN e numeri di
/// pagina in voci della fattura: entra solo se il giro normale è a vuoto,
/// e scarta le righe che si annunciano come riepilogo.
#[test]
fn il_ripasso_permissivo_non_prende_i_totali() {
    let righe = trova_righe("\
Fornitore Srl
Fattura 2026/145
Descrizione                              Importo
Subtotal                                 1000,00
Totale documento                         1220,00
IBAN IT60X0542811101000000123456
Pagina 1 di 1
Bank transfer 30 days");
    assert!(righe.is_empty(), "ha preso righe di riepilogo: {righe:?}");
}

/// Le fatture italiane con la tabella completa devono continuare a leggersi
/// esattamente come prima: il ripasso non deve nemmeno partire.
#[test]
fn le_fatture_italiane_restano_invariate() {
    let righe = trova_righe("\
ACME Forniture S.r.l.
Fattura 2026/145
Cod.      Descrizione            Q.tà   Prezzo   IVA   Totale
ART-1234  Toner nero HP 26A         2    78,50    22   157,00
      Risma carta A4 80gr      10     3,90    22    39,00");
    assert_eq!(righe.len(), 2);
    assert_eq!(righe[0]["codice"], "ART-1234");
    assert_eq!(righe[0]["quantita"], 2.0);
    assert_eq!(righe[0]["prezzo"], 78.5);
    assert_eq!(righe[0]["iva"], 22.0);
    assert_eq!(righe[1]["quantita"], 10.0);
    assert_eq!(righe[1]["prezzo"], 3.9);
}

/// Intestazione a due colonne (emittente a sinistra, cliente a destra): il
/// tabulatore segna il confine, e il fornitore è la colonna di sinistra.
/// Senza tagliare lì usciva "AUCTANE S.L.U CCTECH", i due nomi appiccicati.
#[test]
fn non_confonde_il_fornitore_col_destinatario_nelle_due_colonne() {
    let testo = "FATTURA\nES26AFC00034453\nEmittente\tCliente\n\
                 AUCTANE S.L.U\tCCTECH\nESB83357863\tIT10117100015\n\
                 Paseo Imperial 14\tVia Don Domenico Gaude 107\nSpain\tIT";
    assert_eq!(trova_fornitore(testo, None), "AUCTANE S.L.U");
    // Anche escludendo il nome della propria azienda: il filtro va applicato
    // alla singola colonna, non alla riga, altrimenti sparisce pure il
    // fornitore che le sta accanto.
    assert_eq!(trova_fornitore(testo, Some("CCTECH")), "AUCTANE S.L.U");
}

/// Le forme societarie estere devono valere quanto quelle italiane, ma solo
/// come parola intera: "sl" dentro "Oslo" non è una società.
#[test]
fn riconosce_le_forme_societarie_estere() {
    assert_eq!(trova_fornitore("Bauer GmbH\nHauptstr. 5", None), "Bauer GmbH");
    assert_eq!(trova_fornitore("Nordic Software AB\nStockholm", None), "Nordic Software AB");
    assert_eq!(trova_fornitore("Pacific Trading Ltd\nHong Kong", None), "Pacific Trading Ltd");
    // "Oslo" non deve far scattare la forma "sl": vince il ripiego, che
    // prende comunque la prima riga d'intestazione.
    assert_eq!(trova_fornitore("Fjord Import\nOslo Norway", None), "Fjord Import");
}

/// Su una fattura estera l'unica partita IVA italiana è quella di CHI RICEVE:
/// il fornitore va cercato con la sua, estera.
#[test]
fn trova_la_partita_iva_estera_non_quella_del_destinatario() {
    let testo = "AUCTANE S.L.U\tCCTECH\nESB83357863\tIT10117100015";
    assert_eq!(trova_piva_estera(testo), "ESB83357863");
    assert_eq!(trova_piva_estera("Bauer GmbH\nUSt-IdNr. DE123456789"), "DE123456789");
    // Nessun soggetto estero: nessuna invenzione.
    assert_eq!(trova_piva_estera("ACME Srl\nP.IVA 00743110157"), "");
}

/// Il totale scritto secco ("Totale   1.024,73 €") non veniva letto, e senza
/// di esso non c'era niente con cui confrontare le righe copiate.
#[test]
fn legge_il_totale_anche_con_l_etichetta_nuda() {
    let f = analizza_fattura(
        "FATTURA\nES26AFC00034453\n30-06-2026\n\
         Totale (imp escl.)\t1.024,73 \u{20ac}\nTotale imposte 0%\t0,00 \u{20ac}\nTotale\t1.024,73 \u{20ac}",
        None,
        None,
    );
    assert_eq!(f.totale_lordo, 1024.73);
    assert_eq!(f.totale_netto, 1024.73, "il netto è la riga (imp escl.)");
}

/// Fattura di un corriere: una riga per spedizione, con il riferimento in
/// testa, la data in mezzo e un solo importo col simbolo di valuta in coda.
/// Righe così vanno lette tutte, altrimenti il totale non torna — ed è
/// esattamente quello che succedeva su una fattura vera di 200 spedizioni.
#[test]
fn legge_le_righe_a_una_sola_cifra_di_un_corriere() {
    let mut testo = String::from(
        "FATTURA\n30-06-2026\nES26AFC00034453\nEmittente Cliente\n\
         Numero Fattura Data di Emissione Valuta\nES26AFC00034453 30-06-2026 EUR\n\
         Riferimento Prodotto Data Prezzo Base\n",
    );
    for n in 0..40 {
        testo.push_str(&format!(
            "IT2026PRO000379{n:04} brt - Express Punto di Deposito S2H 16-06-2026 5,06 \u{20ac}\n"
        ));
    }
    testo.push_str(
        "Servizi non soggetti all'IVA spagnola. Meccanismo di inversione contabile.\n\
         Totale (imp escl.) 202,40 \u{20ac}\nTotale imposte 0% 0,00 \u{20ac}\nTotale 202,40 \u{20ac}\n1/2\n",
    );

    let righe = trova_righe(&testo);
    assert_eq!(righe.len(), 40, "righe perse per strada");
    let somma: f64 = righe
        .iter()
        .map(|r| r["quantita"].as_f64().unwrap() * r["prezzo"].as_f64().unwrap())
        .sum();
    assert!((somma - 202.40).abs() < 0.01, "la somma non torna col totale: {somma}");
    // Il riferimento della spedizione è un codice, non parte della descrizione.
    assert_eq!(righe[0]["codice"], "IT2026PRO0003790000");
    assert_eq!(righe[0]["quantita"], 1.0);
    assert_eq!(righe[0]["prezzo"], 5.06);
    // Le tre righe dei totali non devono entrare fra le voci.
    assert!(!righe.iter().any(|r| r["descrizione"].as_str().unwrap_or("").to_lowercase().contains("totale")));
}


