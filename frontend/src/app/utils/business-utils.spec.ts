import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { righeDaSalvare } from './righe-documento.ts';
import { avvisoScorta, gestitoAScorta, quantitaScaricate } from './scorta.ts';
import { ordinaPer } from './ordina.ts';
import { isoLocale, isoOraLocale } from './data-locale.ts';

describe('righeDaSalvare', () => {
  it('scarta righe prodotto vuote e righe nota senza testo', () => {
    const out = righeDaSalvare([
      { tipo: 'PRODOTTO', descrizione: '', codiceProdotto: '', prodottoId: null },
      { tipo: 'PRODOTTO', descrizione: '   ', prodottoId: 0 },
      { tipo: 'PRODOTTO', descrizione: 'Consulenza' },
      { tipo: 'PRODOTTO', prodottoId: 7 },
      { tipo: 'NOTA', descrizione: '  ' },
      { tipo: 'NOTA', descrizione: 'Consegna piano terra' },
    ]);
    assert.equal(out.length, 3);
    assert.deepEqual(out.map(r => r.descrizione ?? r.prodottoId), ['Consulenza', 7, 'Consegna piano terra']);
  });
});

describe('scorta utilities', () => {
  it('distingue servizi (giacenza 0, soglia 0) da articoli a scorta', () => {
    assert.equal(gestitoAScorta(null), false);
    assert.equal(gestitoAScorta({ quantita: 0, sogliaMinima: 0 }), false);
    assert.equal(gestitoAScorta({ quantita: 0, sogliaMinima: 5 }), true);
    assert.equal(gestitoAScorta({ quantita: 3, sogliaMinima: 0 }), true);
  });

  it('calcola le quantità scaricate per prodotto e gli avvisi di scorta', () => {
    const m = quantitaScaricate([
      { prodottoId: 1, quantita: 3, scaricaMagazzino: true },
      { prodottoId: 1, quantita: 2, scaricaMagazzino: true },
      { prodottoId: 2, quantita: 10, scaricaMagazzino: false },
      { tipo: 'NOTA', prodottoId: 1, quantita: 99, scaricaMagazzino: true },
    ]);
    assert.equal(m.get(1), 5);
    assert.equal(m.has(2), false);

    assert.equal(avvisoScorta(4, 5, 2), 'insufficiente');
    assert.equal(avvisoScorta(5, 4, 2), 'sottoSoglia');
    assert.equal(avvisoScorta(5, 3, 2), null);
    assert.equal(avvisoScorta(5, 5, 0), null);
  });
});

describe('ordinaPer', () => {
  it('ordina in modo naturale mettendo i valori vuoti sempre in fondo', () => {
    const rows = [
      { codice: 'RO-10', qta: 1 },
      { codice: '', qta: 99 },
      { codice: 'RO-2', qta: 5 },
      { codice: null, qta: 0 },
    ];
    const asc = ordinaPer(rows, { active: 'codice', direction: 'asc' });
    assert.deepEqual(asc.map(r => r.codice), ['RO-2', 'RO-10', '', null]);

    const desc = ordinaPer(rows, { active: 'codice', direction: 'desc' });
    assert.deepEqual(desc.map(r => r.codice), ['RO-10', 'RO-2', '', null]);
  });
});

describe('data-locale', () => {
  it('formatta date e ore in ora locale con zero-padding', () => {
    const d = new Date(2026, 0, 5, 7, 9);
    assert.equal(isoLocale(d), '2026-01-05');
    assert.equal(isoOraLocale(d), '2026-01-05T07:09');
  });
});
