import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { conScarico, scaricoAlCambio } from './scorta.ts';

const merce = { id: 1, quantita: 10 };
const servizio = { id: 2, quantita: 0 };

describe('casella "Scarico"', () => {
  it('riga nuova: accesa per la merce, spenta per un servizio', () => {
    assert.equal(scaricoAlCambio(undefined, undefined, merce), true);
    assert.equal(scaricoAlCambio(undefined, undefined, servizio), false);
  });
  it('cambiando prodotto segue quello nuovo', () => {
    assert.equal(scaricoAlCambio(false, servizio, merce), true);
    assert.equal(scaricoAlCambio(true, merce, servizio), false);
  });
  it('una scelta fatta a mano resta', () => {
    assert.equal(scaricoAlCambio(false, merce, { id: 3, quantita: 5 }), false);
    assert.equal(scaricoAlCambio(true, servizio, servizio), true);
  });
  it('righe copiate: riempie solo quelle senza casella', () => {
    const righe = [{ prodottoId: 1 }, { prodottoId: 2 }, { prodottoId: 1, scaricaMagazzino: false }, { tipo: 'NOTA' }, { prodottoId: 99 }];
    assert.deepEqual(conScarico(righe, [merce, servizio]).map((r: any) => r.scaricaMagazzino), [true, false, false, undefined, true]);
  });
});
