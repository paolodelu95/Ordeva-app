import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { delLato, fasciaDi, filtraScadenze, perFasce, sommaScadenze, type Scadenza } from './scadenze.ts';

const s = (giorni: number | null, totale = 100, altro: Partial<Scadenza> = {}): Scadenza =>
  ({ direzione: 'ENTRATA', totale, giorniMancanti: giorni, scaduto: giorni !== null && giorni < 0, ...altro });

describe('scadenze', () => {
  it('ogni scadenza sta in una fascia sola, anche sui confini', () => {
    assert.deepEqual([-1, 0, 7, 8, 30, 31, null].map(g => fasciaDi(s(g))),
      ['scadute', 'settimana', 'settimana', 'mese', 'mese', 'oltre', 'senzaData']);
  });

  it('le fasce sommano esattamente il totale del lato', () => {
    const righe = [s(-3, 10), s(-40, 20), s(0, 5), s(12, 7.5), s(90, 1)];
    const f = perFasce(righe);
    assert.deepEqual(f.map(g => [g.fascia, g.n, g.importo]), [['scadute', 2, 30], ['settimana', 1, 5], ['mese', 1, 7.5], ['oltre', 1, 1]]);
    assert.equal(f.reduce((t, g) => t + g.importo, 0), sommaScadenze(righe));
  });

  it('la fascia senza data compare solo quando c’è qualcosa', () => {
    assert.equal(perFasce([s(1)]).some(g => g.fascia === 'senzaData'), false);
    assert.equal(perFasce([s(null)]).at(-1)?.fascia, 'senzaData');
  });

  it('incassi e pagamenti non si mescolano', () => {
    assert.deepEqual(delLato([s(1, 1), s(1, 2, { direzione: 'USCITA' })], 'USCITA').map(x => x.totale), [2]);
  });

  it('cerca per nome e numero insieme, senza badare alle maiuscole, dentro la fascia scelta', () => {
    const righe = [s(-1, 1, { controparte: 'Rossi Impianti', numero: '2026/0042' }), s(5, 2, { controparte: 'Rossi Impianti', numero: '2026/0050' }), s(-1, 3, { controparte: null, numero: null })];
    assert.deepEqual(filtraScadenze(righe, null, 'rossi 0042').map(x => x.totale), [1]);
    assert.deepEqual(filtraScadenze(righe, 'scadute', '').map(x => x.totale), [1, 3]);
    assert.deepEqual(filtraScadenze(righe, 'settimana', '  ROSSI ').map(x => x.totale), [2]);
  });
});
