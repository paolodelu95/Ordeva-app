import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggiungiProdotto, cercaProdotti, copertoDalBuono, daDividere, daPagare, pagamentiDaInviare, prodottoEsatto,
  quantitaValida, resto, riepilogoIva, righePulite, rigaLibera, totaleVendita, type RigaVendita,
} from './vendita.ts';

const vite = { id: 1, codice: 'VIT-01', descrizione: 'Vite zincata', prezzo: 10, iva: 22, unitaMisura: 'pz', barcode: '8001234567890' };
const cavo = { id: 2, codice: 'CAV-01', descrizione: 'Cavo elettrico', prezzo: 2, iva: 10, unitaMisura: 'm' };
const maglia = { id: 3, codice: 'MAG', descrizione: 'Maglia', prezzo: 20, iva: 22, unitaMisura: 'pz', haVarianti: true };
const rossa = { id: 9, taglia: 'M', colore: 'Rosso', quantita: 3, barcode: '' };
const metti = (...p: Parameters<typeof aggiungiProdotto>[1][]) =>
  p.reduce<RigaVendita[]>((r, x) => aggiungiProdotto(r, x).righe, []);

describe('righe della vendita', () => {
  it('lo stesso articolo passato due volte aumenta la quantità, senza toccare le righe di prima', () => {
    const prima = metti(vite);
    const dopo = aggiungiProdotto(prima, vite);
    assert.equal(dopo.righe.length, 1);
    assert.equal(dopo.righe[0].quantita, 2);
    assert.equal(prima[0].quantita, 1);
  });

  it('riga nuova se il prezzo o lo sconto sono stati ritoccati, o se si vende a misura', () => {
    assert.equal(aggiungiProdotto([{ ...metti(vite)[0], sconto: 10 }], vite).righe.length, 2);
    assert.equal(aggiungiProdotto([{ ...metti(vite)[0], prezzo: 8 }], vite).righe.length, 2);
    assert.equal(metti(cavo, cavo).length, 2);
    assert.equal(metti({ ...cavo, unitaMisura: 'sacco' }, { ...cavo, unitaMisura: 'sacco' }).length, 1);
  });

  it('le varianti si sommano solo se sono la stessa', () => {
    assert.equal(metti(maglia, maglia).length, 2);
    const una = aggiungiProdotto([], maglia, rossa).righe;
    assert.equal(aggiungiProdotto(una, maglia, rossa).righe[0].quantita, 2);
    assert.equal(aggiungiProdotto(una, maglia, { ...rossa, id: 10 }).righe.length, 2);
  });

  it('i pezzi sono interi da 1 in su, il resto può essere frazionato', () => {
    assert.deepEqual([quantitaValida(0, 'pz'), quantitaValida(2.4, 'pz'), quantitaValida(0.25, 'kg'), quantitaValida(-1, 'kg')], [1, 2, 0.25, 0.001]);
  });

  it('al salvataggio non viaggia l\'elenco delle varianti', () =>
    assert.equal('varianti' in righePulite([{ ...rigaLibera('x'), varianti: [rossa] }])[0], false));
});

describe('conti della cassa', () => {
  const righe = [{ ...metti(vite)[0], quantita: 2, sconto: 50 }, metti(cavo)[0]];

  it('totale e IVA per aliquota tengono conto dello sconto', () => {
    assert.equal(totaleVendita(righe).toFixed(2), '14.40');
    assert.deepEqual(riepilogoIva(righe).map(x => [x.aliquota, x.imponibile, +x.iva.toFixed(2)]), [[10, 2, 0.2], [22, 10, 2.2]]);
  });

  it('il buono non copre mai più del totale', () => {
    assert.equal(copertoDalBuono(50, 14.4), 14.4);
    assert.equal(daPagare(14.4, 50), 0);
    assert.equal(daPagare(14.4, 10), 4.4);
    assert.equal(daPagare(14.4, null), 14.4);
  });

  it('il resto si calcola su quanto resta dopo il buono', () => {
    assert.equal(resto(5, daPagare(14.4, 10)), 0.6);
    assert.equal(resto(10, 14.4), -4.4);
    assert.equal(resto(null, 14.4), null);
  });

  it('con un buono parziale il pagamento del resto viene dichiarato', () => {
    assert.deepEqual(pagamentiDaInviare([], 'CONTANTI', 4.4, true), [{ metodo: 'CONTANTI', importo: 4.4 }]);
    assert.equal(pagamentiDaInviare([], 'CONTANTI', 14.4, false), null);
    assert.equal(pagamentiDaInviare([{ metodo: 'BANCOMAT', importo: 3 }], 'CONTANTI', 0, true), null);
  });

  it('dice quanto manca quando il pagamento è diviso', () => {
    assert.equal(daDividere([{ metodo: 'CONTANTI', importo: 10 }, { metodo: 'BANCOMAT', importo: null }], 14.4), 4.4);
    assert.equal(daDividere([{ metodo: 'CONTANTI', importo: 0.1 }, { metodo: 'BANCOMAT', importo: 0.2 }], 0.3), 0);
  });
});

describe('ricerca prodotti', () => {
  const tutti = [vite, cavo, maglia];
  it('trova per parole in qualunque ordine', () => assert.deepEqual(cercaProdotti(tutti, 'elettr cav').map(p => p.id), [2]));
  it('il codice a barre o articolo deve essere esatto', () => {
    assert.equal(prodottoEsatto(tutti, '8001234567890')?.id, 1);
    assert.equal(prodottoEsatto(tutti, 'cav-01')?.id, 2);
    assert.equal(prodottoEsatto(tutti, '800123'), undefined);
    assert.equal(prodottoEsatto([{ ...cavo, barcode: '' }], ''), undefined);
  });
});
