import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { occupato, proponi, scarto, testoDaFoglio, type Candidato } from './riconciliazione.ts';

const c = (id: number, score: number, residuo = 100): Candidato => ({ tipoEntry: 'FATTURA', id, numero: String(id), data: '', controparte: '', residuo, score });
const m = (importo = 100) => ({ data: '2026-09-01', importo, descrizione: '' });

describe('riconciliazione', () => {
  it('due bonifici uguali non finiscono sulla stessa fattura: vince quello con più indizi', () => {
    const r = proponi([m(), m()], [[c(1, 10)], [c(1, 13)]]);
    assert.deepEqual(r.map(x => x.scelto?.id ?? null), [null, 1]);
    assert.deepEqual(r.map(x => x.gruppo), ['daScegliere', 'proposti']);
    assert.equal(occupato(c(1, 10), r[0], r), true);
    assert.equal(occupato(c(1, 10), r[1], r), false);
  });

  it('nel dubbio non sceglie: pari merito o pochi indizi', () => {
    const r = proponi([m(), m(), m()], [[c(1, 12), c(2, 12)], [c(3, 7)], []]);
    assert.deepEqual(r.map(x => x.scelto), [null, null, null]);
    assert.deepEqual(r.map(x => x.gruppo), ['daScegliere', 'daScegliere', 'senza']);
  });

  it('un acquisto con lo stesso numero interno di una fattura è un altro documento', () => {
    const r = proponi([m(), m(-100)], [[c(1, 11)], [{ ...c(1, 11), tipoEntry: 'ACQUISTO' }]]);
    assert.equal(r.filter(x => x.scelto).length, 2);
  });

  it('dice quanto resta o quanto avanza, anche per le uscite', () => {
    const con = (importo: number, residuo: number) => scarto({ ...proponi([m(importo)], [[c(1, 10, residuo)]])[0] });
    assert.deepEqual([con(100, 100), con(100, 150), con(-100, 80.5), con(100, 100.004)], [0, 50, -19.5, 0]);
  });

  it('il foglio Excel mantiene date, importi e testi con il punto e virgola', () => {
    const t = testoDaFoglio([['Data', 'Descrizione', 'Importo'], [new Date(2026, 8, 3), 'Bonifico; "Rossi"\nSrl', -1234.5], [undefined, null, 7]]);
    assert.equal(t, '"Data";"Descrizione";"Importo"\n2026-09-03;"Bonifico; Rossi Srl";-1234,50\n;;7,00');
  });
});
