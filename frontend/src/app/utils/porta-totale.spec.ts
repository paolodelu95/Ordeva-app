import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calcolaTotaliFiscali, importiRighe, portaTotale, prezzoPerInput } from './doc-calc.ts';

const riga = (quantita: number, prezzo: number, iva = 22, sconto = 0): any =>
  ({ tipo: 'PRODOTTO', descrizione: 'x', quantita, prezzo, iva, sconto });

/** L'esito quando la cifra si raggiunge: altrimenti il test si ferma col motivo. */
const riuscito = (esito: any) => {
  assert.ok(esito.esatto, JSON.stringify(esito));
  return esito;
};

describe('porta il totale a…', () => {
  it('7 pezzi a 14 € ivati: 2,00 € l\'uno', () => {
    const e = riuscito(portaTotale([riga(7, 2.5)], { obiettivo: 14, ivato: true, modo: 'prezzo' }));
    assert.equal(prezzoPerInput(e.righe[0], false), '2.00');
    assert.equal(importiRighe(e.righe).ivato, 14);
  });

  it('7 pezzi a 14 € netti: 2,00 € l\'uno più IVA', () => {
    const e = riuscito(portaTotale([riga(7, 2.5)], { obiettivo: 14, ivato: false, modo: 'prezzo' }));
    assert.equal(e.righe[0].prezzo, 2);
    assert.deepEqual(importiRighe(e.righe), { ivato: 17.08, netto: 14 });
  });

  it('con lo sconto il prezzo non si tocca', () => {
    const e = riuscito(portaTotale([riga(7, 2.5)], { obiettivo: 14, ivato: false, modo: 'sconto' }));
    assert.deepEqual([e.righe[0].prezzo, e.righe[0].sconto], [2.5, 20]);
  });

  it('senza prezzi divide in parti uguali, ma non può scontare', () => {
    const righe = [riga(3, 0, 22), riga(4, 0, 10)];
    const e = riuscito(portaTotale(righe, { obiettivo: 14, ivato: true, modo: 'prezzo' }));
    assert.deepEqual(e.righe.map((r: any) => prezzoPerInput(r, false)), ['2.00', '2.00']);
    assert.deepEqual(portaTotale(righe, { obiettivo: 14, ivato: true, modo: 'sconto' }), { motivo: 'senzaPrezzi' });
  });

  it('non cambia le righe ricevute, le note e gli omaggi', () => {
    const righe = [riga(2, 10), { tipo: 'NOTA', descrizione: 'nota' } as any, riga(1, 0)];
    const prima = structuredClone(righe);
    const e = riuscito(portaTotale(righe, { obiettivo: 20, ivato: true, modo: 'prezzo' }));
    assert.deepEqual(righe, prima);
    assert.deepEqual(e.righe[1], prima[1]);
    assert.equal(e.righe[2].prezzo, 0);
  });

  it('uno sconto già presente si può ridurre, ma non oltre il prezzo pieno', () => {
    const righe = [riga(1, 100, 0, 30)];
    const e = riuscito(portaTotale(righe, { obiettivo: 80, ivato: true, modo: 'sconto' }));
    assert.equal(e.righe[0].sconto, 20);
    assert.deepEqual(portaTotale(righe, { obiettivo: 101, ivato: true, modo: 'sconto' }), { motivo: 'troppoAlto' });
  });

  it('in fattura tiene conto di bollo e cassa', () => {
    const fisc = { cassaAliquota: 4, cassaIva: 22, bollo: true };
    const calcola = (r: any[]) => { const t = calcolaTotaliFiscali(r, fisc); return { ivato: t.totale, netto: t.imponibile }; };
    const e = riuscito(portaTotale([riga(3, 100)], { obiettivo: 300, ivato: true, modo: 'prezzo' }, calcola));
    assert.equal(calcolaTotaliFiscali(e.righe, fisc).totale, 300);
    assert.deepEqual(portaTotale([riga(3, 100)], { obiettivo: 2, ivato: true, modo: 'prezzo' }, calcola), { motivo: 'troppoBasso' });
  });

  it('senza righe non fa nulla', () => {
    assert.deepEqual(portaTotale([], { obiettivo: 5, ivato: true, modo: 'prezzo' }), { motivo: 'vuoto' });
    assert.deepEqual(portaTotale([riga(0, 5)], { obiettivo: 5, ivato: true, modo: 'prezzo' }), { motivo: 'vuoto' });
  });

  it('3.000 documenti a caso: la cifra torna sempre al centesimo', () => {
    let seme = 7;
    const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 3000; i++) {
      const righe = Array.from({ length: 1 + Math.floor(caso() * 6) }, () => riga(
        1 + Math.floor(caso() * 300), +(0.05 + caso() * 400).toFixed(2), [0, 4, 10, 22][Math.floor(caso() * 4)], Math.floor(caso() * 30)));
      const ivato = caso() < 0.5, modo = caso() < 0.5 ? 'prezzo' as const : 'sconto' as const;
      const adesso = importiRighe(righe)[ivato ? 'ivato' : 'netto'];
      const obiettivo = +(adesso * (0.3 + caso() * (modo === 'prezzo' ? 1.5 : 0.7))).toFixed(2);
      const e = riuscito(portaTotale(righe, { obiettivo, ivato, modo }));
      assert.equal(importiRighe(e.righe)[ivato ? 'ivato' : 'netto'], obiettivo);
    }
  });
});
