import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { esitoGuadagno, righeSenzaGuadagno } from './guadagno.ts';

describe('guadagno di una riga', () => {
  it('sotto il costo è una perdita, al costo è nullo, sopra va bene', () => {
    assert.equal(esitoGuadagno(2.5, 2), 'perdita');
    assert.equal(esitoGuadagno(2.5, 2.5), 'nullo');
    assert.equal(esitoGuadagno(2.5, 2.51), null);
    assert.equal(esitoGuadagno(2.5, 2.49), 'perdita');
  });
  it('un prezzo ivato scorporato non diventa una perdita per un decimale', () => {
    assert.equal(esitoGuadagno(8.2, 10 / 1.22), 'nullo'); // 8,1967
  });
  it('sugli articoli da pochi millesimi il guadagno piccolo resta un guadagno', () => {
    assert.equal(esitoGuadagno(0.003, 0.004), null);
    assert.equal(esitoGuadagno(0.004, 0.003), 'perdita');
  });
  it('senza costo o senza prezzo non segnala', () => {
    for (const costo of [null, undefined, 0]) assert.equal(esitoGuadagno(costo, 5), null);
    assert.equal(esitoGuadagno(2.5, 0), null);
    assert.equal(esitoGuadagno(2.5, NaN), null);
  });
});

describe('righe da segnalare prima di salvare', () => {
  const costi = new Map([[1, 2.5], [2, 2]]);
  const costoDi = (id: number) => costi.get(id) ?? null;

  it('prende solo le righe in perdita o a guadagno nullo, a sconto tolto', () => {
    const righe = [
      { prodottoId: 1, descrizione: 'A', prezzo: 2 },
      { prodottoId: 1, descrizione: 'B', prezzo: 2.5, sconto: 0 },
      { prodottoId: 2, descrizione: 'C', prezzo: 3 },
      { prodottoId: 2, descrizione: 'D', prezzo: 3, sconto: 50 },
    ];
    assert.deepEqual(righeSenzaGuadagno(righe, costoDi), [
      { descrizione: 'A', costo: 2.5, netto: 2, esito: 'perdita' },
      { descrizione: 'B', costo: 2.5, netto: 2.5, esito: 'nullo' },
      { descrizione: 'D', costo: 2, netto: 1.5, esito: 'perdita' },
    ]);
  });
  it('salta note, righe libere e prodotti senza costo', () => {
    const righe = [{ tipo: 'NOTA', prodottoId: 1, prezzo: 1 }, { descrizione: 'a mano', prezzo: 1 }, { prodottoId: 9, prezzo: 1 }];
    assert.deepEqual(righeSenzaGuadagno(righe, costoDi), []);
  });
});
