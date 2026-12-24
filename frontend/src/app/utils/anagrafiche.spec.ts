import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anagraficaDaInvio, cercaAnagrafiche } from './anagrafiche.ts';

const clienti = [
  { ragioneSociale: 'Alfa S.r.l.', pIva: '01234567897', citta: 'Torino' },
  { ragioneSociale: 'Bianchi Automazioni', pIva: '09876543210', codiceFiscale: 'BNCMRA80A01F205X', citta: 'Milano' },
];
const nomi = (testo: unknown) => cercaAnagrafiche(clienti, testo).map(c => c.ragioneSociale);

test('il cliente si trova per nome, partita IVA, codice fiscale e città', () => {
  assert.deepEqual(nomi('bianchi'), ['Bianchi Automazioni']);
  assert.deepEqual(nomi('0123456'), ['Alfa S.r.l.']);
  assert.deepEqual(nomi('bncmra'), ['Bianchi Automazioni']);
  assert.deepEqual(nomi(' torino '), ['Alfa S.r.l.']);
  assert.deepEqual(nomi('zzz'), []);
});

test('campo vuoto o cliente già scelto: resta tutto l\'elenco', () => {
  assert.equal(nomi('').length, 2);
  assert.equal(nomi(clienti[0]).length, 2);
});

test('Invio a campo vuoto non sceglie nessuno', () => {
  assert.equal(anagraficaDaInvio(clienti, ''), null);
  assert.equal(anagraficaDaInvio(clienti, '  '), null);
  assert.equal(anagraficaDaInvio(clienti, clienti[1]), null);
  assert.equal(anagraficaDaInvio(clienti, 'al'), clienti[0]);
  assert.equal(anagraficaDaInvio([], 'zzz'), null);
});
