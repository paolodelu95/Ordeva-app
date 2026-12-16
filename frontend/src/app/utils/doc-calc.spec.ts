import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcolaTotaliFiscali,
  docRigaTotale,
  imponibileRighe,
  num,
  prezzoNettoDaInput,
  prezzoPerInput,
  round2,
  totaleRighe,
} from './doc-calc.ts';
import type { RigaDocumento } from '../models/index.ts';

function riga(q: number, p: number, iva = 22, sconto = 0, tipo?: 'PRODOTTO' | 'NOTA'): RigaDocumento {
  return { tipo, descrizione: 'Articolo', quantita: q, prezzo: p, sconto, iva };
}

describe('doc-calc: num e round2', () => {
  it('converte valori null, undefined, vuoti e NaN in 0', () => {
    assert.equal(num(null), 0);
    assert.equal(num(undefined), 0);
    assert.equal(num(''), 0);
    assert.equal(num('abc'), 0);
    assert.equal(num(Number.NaN), 0);
    assert.equal(num(Number.POSITIVE_INFINITY), 0);
    assert.equal(num('12.5'), 12.5);
  });

  it('arrotonda al centesimo gestendo valori non finiti', () => {
    assert.equal(round2(10.0050001), 10.01);
    assert.equal(round2(10.004), 10);
    assert.equal(round2(Number.NaN), 0);
  });
});

describe('doc-calc: scorporo IVA e totali (parità con fiscale.rs)', () => {
  it('15 pezzi a 65,00 € ivati + 10 a 75,00 € ivati fanno 1.725,00 € esatti', () => {
    const p1 = prezzoNettoDaInput(65, 22, false);
    const p2 = prezzoNettoDaInput(75, 22, false);
    const righe = [riga(15, p1, 22), riga(10, p2, 22)];
    assert.equal(totaleRighe(righe), 1725.0);
    const tot = calcolaTotaliFiscali(righe);
    assert.equal(tot.totale, 1725.0);
    assert.equal(tot.nettoAPagare, 1725.0);
  });

  it('nove righe con tre aliquote non perdono un centesimo (caso reale 15.407,31 €)', () => {
    // Stesso caso di regressione di fiscale.rs::test_centesimo
    const righe: RigaDocumento[] = [
      riga(1, prezzoNettoDaInput(1899.99, 22, false), 22),
      riga(2, prezzoNettoDaInput(1234.56, 22, false), 22),
      riga(3, prezzoNettoDaInput(876.54, 10, false), 10),
      riga(4, prezzoNettoDaInput(543.21, 10, false), 10),
      riga(5, prezzoNettoDaInput(321.11, 4, false), 4),
      riga(6, prezzoNettoDaInput(210.09, 4, false), 4),
      riga(7, prezzoNettoDaInput(199.95, 22, false), 22),
      riga(8, prezzoNettoDaInput(149.99, 10, false), 10),
      riga(9, prezzoNettoDaInput(89.99, 4, false), 4),
    ];
    const sommaIvati = round2(
      1 * 1899.99 + 2 * 1234.56 + 3 * 876.54 + 4 * 543.21 +
      5 * 321.11 + 6 * 210.09 + 7 * 199.95 + 8 * 149.99 + 9 * 89.99,
    );
    assert.equal(totaleRighe(righe), sommaIvati);
    assert.equal(calcolaTotaliFiscali(righe).totale, sommaIvati);
  });

  it('ignora le righe NOTA nei calcoli di imponibile, IVA e totale', () => {
    const righe = [
      riga(2, 100, 22),
      riga(99, 500, 22, 0, 'NOTA'),
    ];
    assert.equal(imponibileRighe(righe), 200);
    assert.equal(totaleRighe(righe), 244);
    const t = calcolaTotaliFiscali(righe);
    assert.equal(t.imponibile, 200);
    assert.equal(t.iva, 44);
    assert.equal(t.totale, 244);
    assert.equal(t.riepilogoIva.size, 1);
  });

  it('calcola cassa, IVA su cassa, bollo e ritenuta con e senza ritenutaSuCassa', () => {
    const righe = [riga(1, 1000, 22)];
    const senza = calcolaTotaliFiscali(righe, {
      cassaAliquota: 4,
      cassaIva: 22,
      ritenutaAliquota: 20,
      ritenutaSuCassa: false,
      bollo: true,
    });
    assert.equal(senza.imponibile, 1000);
    assert.equal(senza.cassaImporto, 40);
    assert.equal(senza.ivaCassa, 8.8);
    assert.equal(senza.iva, 228.8);
    assert.equal(senza.bolloImporto, 2);
    assert.equal(senza.totale, 1270.8);
    assert.equal(senza.ritenutaImporto, 200);
    assert.equal(senza.nettoAPagare, 1070.8);

    const con = calcolaTotaliFiscali(righe, {
      cassaAliquota: 4,
      cassaIva: 22,
      ritenutaAliquota: 20,
      ritenutaSuCassa: true,
      bollo: true,
    });
    assert.equal(con.ritenutaImporto, 208); // 20% su (1000 + 40)
    assert.equal(con.nettoAPagare, 1062.8);
  });

  it('calcola sconti e formato prezzo per input (netto e lordo)', () => {
    const r = riga(2, 50, 22, 10);
    assert.equal(round2(docRigaTotale(r, true)), 90);
    assert.equal(round2(docRigaTotale(r, false)), 109.8);
    assert.equal(prezzoPerInput(riga(1, 53.278689, 22), false, 2), '65.00');
    assert.equal(prezzoPerInput(riga(1, 53.278689, 22), true, 2), '53.28');
    assert.equal(prezzoNettoDaInput(-5, 22, true, 2), 0);
  });
});
