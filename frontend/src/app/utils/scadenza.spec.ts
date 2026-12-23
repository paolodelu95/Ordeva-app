import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calcolaScadenza, pagaConBonifico } from './scadenza.ts';

describe('scadenza dei pagamenti', () => {
  it('somma i giorni e scavalca mese e anno', () => {
    assert.equal(calcolaScadenza('2026-12-23', { giorniScadenza: 30 }), '2027-01-22');
    assert.equal(calcolaScadenza('2026-12-23T10:00', { giorniScadenza: 0 }), '2026-12-23');
  });

  it('fine mese: ultimo giorno del mese raggiunto, anche partendo dal 29, 30 o 31', () => {
    assert.equal(calcolaScadenza('2026-12-23', { giorniScadenza: 30, fineMese: true }), '2027-01-31');
    assert.equal(calcolaScadenza('2027-01-31', { giorniScadenza: 0, fineMese: true }), '2027-01-31');
    assert.equal(calcolaScadenza('2028-02-01', { giorniScadenza: 0, fineMese: true }), '2028-02-29');
  });

  it('senza termini o senza data non inventa una scadenza', () => {
    assert.equal(calcolaScadenza('2026-12-23', null), null);
    assert.equal(calcolaScadenza('', { giorniScadenza: 30 }), null);
  });

  it('riconosce i pagamenti in cui il cliente usa l\'IBAN', () => {
    for (const si of ['Bonifico 30 gg', 'Bonifico anticipato', '', null]) assert.equal(pagaConBonifico(si), true, String(si));
    for (const no of ['Contanti', 'RiBa 60 gg', 'Ri.Ba. 30', 'SDD', 'Carta di credito', 'POS']) assert.equal(pagaConBonifico(no), false, no);
  });
});
