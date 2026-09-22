//! Calcoli fiscali dei documenti (ritenuta d'acconto, cassa previdenziale, bollo).
//! Parità con utils/fiscale.js — usati da fatture, note di credito e (poi) XML SDI.

use rusqlite::Row;

pub fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

/// Parametri fiscali normalizzati di un documento.
#[derive(Clone)]
pub struct Fisc {
    pub ritenuta_aliquota: f64,
    pub ritenuta_causale: String,
    pub ritenuta_tipo: String,
    pub ritenuta_su_cassa: bool,
    pub cassa_tipo: String,
    pub cassa_aliquota: f64,
    pub cassa_iva: f64,
    pub bollo: bool,
}

/// Totali calcolati.
pub struct Totali {
    pub imponibile: f64,
    pub cassa_importo: f64,
    pub iva_cassa: f64,
    pub iva: f64,
    pub ritenuta_importo: f64,
    pub bollo_importo: f64,
    pub totale: f64,
    pub netto_a_pagare: f64,
}

/// Righe come (quantita, prezzo, sconto, iva).
pub fn calcola_totali_fiscali(righe: &[(f64, f64, f64, f64)], fisc: &Fisc) -> Totali {
    let mut imponibile = 0.0;
    let mut iva_righe = 0.0;
    // Lordo esatto delle righe: serve al TOTALE, che va arrotondato una volta
    // sola. Sommare imponibile e IVA già arrotondati faceva comparire un
    // centesimo dal nulla su circa un documento su cinquecento — il totale non
    // tornava con la somma delle righe e non c'era modo di spiegarselo.
    let mut lordo_righe = 0.0;
    for &(q, p, sc, iva) in righe {
        let base = q * p * (1.0 - sc / 100.0);
        imponibile += base;
        iva_righe += base * iva / 100.0;
        lordo_righe += base * (1.0 + iva / 100.0);
    }
    // Imponibile e IVA restano arrotondati: sono i valori del riepilogo per
    // aliquota della fattura elettronica, che lo SdI controlla come tali.
    let imponibile = round2(imponibile);
    let iva_righe = round2(iva_righe);

    let cassa_importo = if fisc.cassa_aliquota != 0.0 {
        round2(imponibile * fisc.cassa_aliquota / 100.0)
    } else {
        0.0
    };
    let iva_cassa = if cassa_importo != 0.0 {
        round2(cassa_importo * fisc.cassa_iva / 100.0)
    } else {
        0.0
    };
    let iva = round2(iva_righe + iva_cassa);

    let ritenuta_base = imponibile + if fisc.ritenuta_su_cassa { cassa_importo } else { 0.0 };
    let ritenuta_importo = if fisc.ritenuta_aliquota != 0.0 {
        round2(ritenuta_base * fisc.ritenuta_aliquota / 100.0)
    } else {
        0.0
    };

    let bollo_importo = if fisc.bollo { 2.0 } else { 0.0 };
    let totale = round2(lordo_righe + cassa_importo + iva_cassa + bollo_importo);
    let netto_a_pagare = round2(totale - ritenuta_importo);

    Totali {
        imponibile,
        cassa_importo,
        iva_cassa,
        iva,
        ritenuta_importo,
        bollo_importo,
        totale,
        netto_a_pagare,
    }
}

/// Estrae i parametri fiscali da una riga DB (colonne snake_case).
pub fn fisc_from_row(row: &Row) -> Fisc {
    let f = |k: &str| row.get::<_, Option<f64>>(k).ok().flatten().unwrap_or(0.0);
    let s = |k: &str| row.get::<_, Option<String>>(k).ok().flatten().unwrap_or_default();
    let b = |k: &str| row.get::<_, Option<i64>>(k).ok().flatten() == Some(1);
    Fisc {
        ritenuta_aliquota: f("ritenuta_aliquota"),
        ritenuta_causale: s("ritenuta_causale"),
        ritenuta_tipo: s("ritenuta_tipo"),
        ritenuta_su_cassa: b("ritenuta_su_cassa"),
        cassa_tipo: s("cassa_tipo"),
        cassa_aliquota: f("cassa_aliquota"),
        cassa_iva: f("cassa_iva"),
        bollo: b("bollo"),
    }
}

/// Valori fiscali da bindare nell'INSERT/UPDATE, nell'ordine di FISC_COLS.
/// (ritenuta_aliquota, ritenuta_causale, ritenuta_tipo, ritenuta_su_cassa,
///  cassa_tipo, cassa_aliquota, cassa_iva, bollo)
pub fn fisc_values(body: &serde_json::Value) -> (f64, String, String, i64, String, f64, f64, i64) {
    use serde_json::Value;
    let n = |k: &str| body.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    let s = |k: &str| body.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let bf = |k: &str| matches!(body.get(k), Some(Value::Bool(true))) as i64;
    (
        n("ritenutaAliquota"),
        s("ritenutaCausale"),
        s("ritenutaTipo"),
        bf("ritenutaSuCassa"),
        s("cassaTipo"),
        n("cassaAliquota"),
        n("cassaIva"),
        bf("bollo"),
    )
}

/// Le 8 colonne fiscali, nell'ordine usato da INSERT/UPDATE.
pub const FISC_COLS: [&str; 8] = [
    "ritenuta_aliquota",
    "ritenuta_causale",
    "ritenuta_tipo",
    "ritenuta_su_cassa",
    "cassa_tipo",
    "cassa_aliquota",
    "cassa_iva",
    "bollo",
];

#[cfg(test)]
mod test_centesimo {
    use super::*;

    fn senza_fiscali() -> Fisc {
        Fisc {
            ritenuta_aliquota: 0.0,
            ritenuta_causale: String::new(),
            ritenuta_tipo: String::new(),
            ritenuta_su_cassa: false,
            cassa_tipo: String::new(),
            cassa_aliquota: 0.0,
            cassa_iva: 0.0,
            bollo: false,
        }
    }

    /// Righe scritte col prezzo IVA inclusa: il netto è lo scorporo a 6 decimali,
    /// e il totale deve tornare alla somma dei prezzi ivati — quello che il
    /// cliente paga e che chiunque rifà con la calcolatrice.
    fn da_ivati(casi: &[(f64, f64, f64)]) -> (Vec<(f64, f64, f64, f64)>, f64) {
        let righe: Vec<_> = casi
            .iter()
            .map(|&(q, ivato, aliq)| {
                let netto = (ivato / (1.0 + aliq / 100.0) * 1_000_000.0).round() / 1_000_000.0;
                (q, netto, 0.0, aliq)
            })
            .collect();
        let atteso = round2(casi.iter().map(|&(q, ivato, _)| q * ivato).sum());
        (righe, atteso)
    }

    /// Il caso raccontato da chi lo usa: 15 pezzi a 65 € ivati e 10 a 75 € ivati
    /// fanno 1.725,00, non 1.725,08.
    #[test]
    fn quindici_a_sessantacinque_e_dieci_a_settantacinque() {
        let (righe, atteso) = da_ivati(&[(15.0, 65.0, 22.0), (10.0, 75.0, 22.0)]);
        let t = calcola_totali_fiscali(&righe, &senza_fiscali());
        assert_eq!(atteso, 1725.0);
        assert_eq!(t.totale, atteso);
    }

    /// Nove righe con tre aliquote diverse: prima il totale usciva un centesimo
    /// sotto, perché imponibile e IVA venivano arrotondati separatamente e poi
    /// sommati. Capitava su circa un documento su cinquecento.
    #[test]
    fn nove_righe_con_aliquote_diverse_non_perdono_un_centesimo() {
        let (righe, atteso) = da_ivati(&[
            (20.0, 137.08, 4.0),
            (6.0, 239.20, 4.0),
            (12.0, 173.81, 22.0),
            (1.0, 181.25, 22.0),
            (28.0, 47.87, 4.0),
            (5.0, 167.23, 4.0),
            (26.0, 68.72, 22.0),
            (9.0, 246.11, 10.0),
            (18.0, 154.74, 10.0),
        ]);
        let t = calcola_totali_fiscali(&righe, &senza_fiscali());
        assert_eq!(atteso, 15407.31);
        assert_eq!(t.totale, atteso, "il totale non torna con la somma dei prezzi ivati");
    }

    /// Anche con bollo e cassa il totale resta la somma delle righe più quegli
    /// importi, che sono già al centesimo.
    #[test]
    fn con_bollo_e_cassa_il_conto_resta_quadrato() {
        let (righe, atteso_righe) = da_ivati(&[(15.0, 65.0, 22.0), (10.0, 75.0, 22.0)]);
        let mut f = senza_fiscali();
        f.bollo = true;
        f.cassa_aliquota = 4.0;
        f.cassa_iva = 22.0;
        let t = calcola_totali_fiscali(&righe, &f);
        assert_eq!(t.totale, round2(atteso_righe + t.cassa_importo + t.iva_cassa + 2.0));
    }
}
