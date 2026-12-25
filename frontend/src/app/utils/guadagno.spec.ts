import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { esitoGuadagno } from './guadagno.ts';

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
