import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { coseDaSistemare, lineaPrevisione, type DatiDaSistemare, type Testo } from './da-sistemare.ts';

const f = { euro: (n: number) => `${n} €`, data: (s: string) => s };
const vuoto: DatiDaSistemare = {
  oggi: '2026-12-23', scadenze: [], daInviareSdi: [], ddt: [], riordino: [], passiveNonLette: [],
  pecNuove: 0, pecErrori: 0, backup: { stato: 'ok', giorni: 0 },
};
const scad = (tipo: string, dataScadenza: string | null, totale: number, controparte = 'Rossi') =>
  ({ id: 1, tipo, direzione: tipo === 'fattura' ? 'ENTRATA' : 'USCITA', dataScadenza, totale, controparte });

describe('cose da sistemare', () => {
  it('senza nulla in sospeso non mostra righe', () => assert.deepEqual(coseDaSistemare(vuoto, f), []));

  it('mette in ordine di urgenza e tiene il rosso per lo scaduto', () => {
    const v = coseDaSistemare({
      ...vuoto, riordino: ['A'], ddt: [{ clienteId: 1, totale: 5 }], pecErrori: 1, passiveNonLette: [{ totale: 3 }],
      daInviareSdi: [{ dataEmissione: '2026-12-20', totale: 9 }], scadenze: [scad('fattura', '2026-12-01', 10), scad('acquisto', '2026-12-24', 7)],
      backup: { stato: 'unconfigured', giorni: null },
    }, f);
    assert.deepEqual(v.map(x => x.id), ['scadute', 'pecErrori', 'sdi', 'fornitori', 'ddt', 'pagare', 'riordino', 'backup']);
    assert.deepEqual(v.filter(x => x.urgente).map(x => x.id), ['scadute']);
  });

  it('le scadute sommano il residuo e nominano la più vecchia; chi scade oggi non è scaduto', () => {
    const [v] = coseDaSistemare({ ...vuoto, scadenze: [
      scad('fattura', '2026-12-20', 100), scad('fattura', '2026-11-19', 50.5, 'Edil Nord'), scad('fattura', '2026-12-23', 999), scad('fattura', null, 1),
    ] }, f);
    assert.equal(v.n, 2);
    assert.equal(v.importo, 150.5);
    assert.deepEqual(v.dettaglio, { chiave: 'dashboard.voce.scadute.vecchia', n: 34, params: { nome: 'Edil Nord' } });
  });

  it('per i pagamenti dice prima gli scaduti, poi i prossimi 7 giorni, poi la prima data', () => {
    const chiave = (...s: (string | null)[]) =>
      (coseDaSistemare({ ...vuoto, scadenze: s.map(d => scad('acquisto', d, 10)) }, f)[0].dettaglio as Testo | undefined)?.chiave;
    assert.equal(chiave('2026-12-22', '2026-12-24'), 'dashboard.voce.pagare.scadute');
    assert.equal(chiave('2026-12-30', '2027-01-30'), 'dashboard.voce.pagare.entro7');
    assert.equal(chiave('2026-12-31'), 'dashboard.voce.pagare.prossima');
    assert.equal(chiave(null), undefined);
  });

  it('conta tutti i DDT, non solo i primi dieci', () => {
    const [v] = coseDaSistemare({ ...vuoto, ddt: Array.from({ length: 27 }, (_, i) => ({ clienteId: i % 4, totale: 1 })) }, f);
    assert.equal(v.n, 27);
    assert.deepEqual(v.dettaglio, { chiave: 'dashboard.voce.ddt.clienti', n: 4 });
  });

  it('con PEC nuove non mostra un importo parziale', () => {
    const [v] = coseDaSistemare({ ...vuoto, pecNuove: 2, passiveNonLette: [{ totale: 10 }] }, f);
    assert.equal(v.n, 3);
    assert.equal(v.importo, undefined);
  });

  it('una cartella di backup irraggiungibile viene prima di tutto', () => {
    const v = coseDaSistemare({ ...vuoto, scadenze: [scad('fattura', '2026-12-01', 1)], backup: { stato: 'dir_missing', giorni: 3 } }, f);
    assert.deepEqual(v.map(x => [x.id, x.urgente]), [['backup', true], ['scadute', true]]);
  });
});

describe('linea della previsione', () => {
  it('disegna i gradini e trova il punto più basso', () => {
    const l = lineaPrevisione([{ date: '2026-12-23', cumulativo: 100 }, { date: '2027-01-22', cumulativo: -100 }, { date: '2027-02-21', cumulativo: 50 }], '2026-12-23', 60)!;
    assert.equal(l.d, 'M0 50H0V0H50V100H100V25H100');
    assert.deepEqual(l.minimo, { x: 50, y: 100, data: '2027-01-22', valore: -100 });
  });
  it('senza scendere sotto zero non segnala nulla, senza dati non disegna', () => {
    assert.equal(lineaPrevisione([{ date: '2026-12-24', cumulativo: 5 }], '2026-12-23', 60)!.minimo, null);
    assert.equal(lineaPrevisione([], '2026-12-23', 60), null);
  });
});
