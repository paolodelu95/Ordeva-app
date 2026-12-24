import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rispondi } from './memoria';
import { ErroreProva, NonDisponibileInProva } from './dati';

const get = (p: string): any => rispondi('GET', `/api/${p}`, null);
const post = (p: string, b: unknown = {}): any => rispondi('POST', `/api/${p}`, b);
const del = (p: string): any => rispondi('DELETE', `/api/${p}`, null);
const per = (elenco: any[], id: number) => elenco.find((x) => x.id === id);

describe('prova online: ciò che si salva poi si vede', () => {
  it('un cliente creato compare in elenco e nella ricerca, eliminato sparisce', () => {
    const { id } = post('clienti', { ragioneSociale: 'Officina Zeta Srl' });
    assert.equal(per(get('clienti'), id).ragioneSociale, 'Officina Zeta Srl');
    assert.equal(get('search?q=zeta').clienti.length, 1);
    del(`clienti/${id}`);
    assert.equal(per(get('clienti'), id), undefined);
  });

  it('il preventivo diventa fattura con stesso cliente e totale, e la fattura entra nello scadenzario', () => {
    const preventivo = get('preventivi')[0];
    const { id, numero } = post(`preventivi/${preventivo.id}/to-fattura`);
    const fattura = per(get('fatture'), id);
    assert.equal(fattura.numero, numero);
    assert.equal(fattura.clienteId, preventivo.clienteId);
    assert.ok(Math.abs(fattura.totale - preventivo.totale) < 0.02);
    assert.ok(get('pagamenti/scadenzario').some((v: any) => v.tipoEntry === 'FATTURA' && v.id === id));
  });

  it('un pagamento parziale abbassa il residuo, il saldo chiude la voce, annullarlo la riapre', () => {
    const cerca = (id: number) => get('pagamenti/scadenzario').find((v: any) => v.tipoEntry === 'FATTURA' && v.id === id);
    const voce = get('pagamenti/scadenzario').find((v: any) => v.tipoEntry === 'FATTURA');
    post('pagamenti', { fatturaId: voce.id, importo: 10 });
    assert.ok(Math.abs(cerca(voce.id).rimanente - (voce.rimanente - 10)) < 0.01);
    const saldo = post('pagamenti', { fatturaId: voce.id, importo: cerca(voce.id).rimanente });
    assert.equal(cerca(voce.id), undefined);
    assert.equal(per(get('fatture'), voce.id).stato, 'PAGATA');
    del(`pagamenti/${saldo.id}`);
    assert.equal(per(get('fatture'), voce.id).stato, 'EMESSA');
    assert.ok(cerca(voce.id));
  });

  it('una fattura da DDT li segna fatturati, eliminarla li libera', () => {
    const ddt = get('ddt/non-fatturati')[0];
    const { id } = post('fatture', { clienteId: ddt.clienteId, stato: 'EMESSA', ddtIds: [ddt.id], righe: ddt.righe });
    assert.equal(per(get('ddt'), ddt.id).fatturaId, id);
    del(`fatture/${id}`);
    assert.equal(per(get('ddt'), ddt.id).fatturaId, null);
  });

  it('un documento salvato senza stato prende quello del programma vero', () => {
    const stati = { acquisti: 'RICEVUTA', preventivi: 'INVIATO', ordini: 'APERTO', 'note-credito': 'EMESSA' };
    const salvato = (nome: string, corpo: unknown) => { const { id } = post(nome, corpo); return per(get(nome), id).stato; };
    for (const [nome, stato] of Object.entries(stati)) assert.equal(salvato(nome, {}), stato, nome);
    assert.equal(salvato('preventivi', { stato: 'ACCETTATO' }), 'ACCETTATO');
  });

  it("dall'acquisto si carica il magazzino: giacenza su, prodotto nuovo creato, riga esclusa no", () => {
    const prima = get('prodotti/2').quantita;
    const riga = (descrizione: string, prodottoId?: number) => ({ prodottoId, descrizione, quantita: 4, prezzo: 10, iva: 22 });
    const { id } = post('acquisti', { fornitoreId: 1, righe: [riga('Noto', 2), riga('Guarnizione nuova'), riga('Trasporto')] });
    const analisi = get(`acquisti/${id}/analisi-magazzino`);
    assert.deepEqual(analisi.righe.map((r: any) => r.stato), ['matched', 'unmatched', 'unmatched']);
    const [a, b, c] = analisi.righe;
    const esito = post(`acquisti/${id}/genera-arrivo-merce`, {
      personalizzazioni: { [a.rigaId]: { prodottoId: a.prodottoId }, [b.rigaId]: { nuovoProdotto: b.nuovoProdotto }, [c.rigaId]: { prodottoId: null } },
    });
    assert.equal(esito.prodottiCreati.length, 1);
    assert.equal(get('prodotti/2').quantita, prima + 4);
    assert.equal(get(`prodotti/${esito.prodottiCreati[0].id}`).quantita, 4);
    assert.equal(per(get('arrivi-merce'), esito.arrivoId).numero, esito.numero);
  });
});

describe('prova online: buoni, listini, commesse, agenda, inventario', () => {
  it('il buono sbagliato è rifiutato, quello giusto si consuma lasciando il residuo', () => {
    assert.throws(() => get('buoni/verifica/NON-ESISTE'), ErroreProva);
    const buono = post('buoni', { importo: 100 });
    assert.match(buono.codice, /^BA-\d+$/);
    const vendita = post('vendite-banco', { righe: [{ prodottoId: 2, quantita: 1, prezzo: 50, iva: 22 }], buono: { codice: buono.codice } });
    assert.equal(vendita.buonoResiduo.importo, 39);
    assert.throws(() => get(`buoni/verifica/${buono.codice}`), ErroreProva);
    assert.equal(get('buoni/storico')[0].esito, 'REDENTO_CON_RESIDUO');
  });

  it('i prodotti aggiunti al listino si vedono, non si duplicano e danno il prezzo al cliente', () => {
    assert.deepEqual(post('listini/1/prezzi/bulk', { prodottoIds: [2, 3] }), { aggiunti: 2 });
    assert.deepEqual(post('listini/1/prezzi/bulk', { prodottoIds: [3] }), { aggiunti: 0 });
    post('listini/1/prezzi', { prodottoId: 2, prezzo: 7.5 });
    const righe = get('listini/1/prezzi');
    assert.equal(righe.length, 2);
    assert.ok(righe.every((r: any) => r.prodottoCodice && r.prodottoDescrizione));
    const { id } = post('clienti', { ragioneSociale: 'Con listino', listinoId: 1 });
    assert.equal(get(`listini/resolve/${id}/2`).prezzo, 7.5);
  });

  it('un prodotto nuovo porta il suo prezzo nei documenti', () => {
    const { id } = post('prodotti', { descrizione: 'Nuovo', prezzo: 12, iva: 10 });
    assert.equal(get(`listini/resolve/1/${id}`).prezzo, 12);
  });

  it('la commessa si apre con costi e documenti, e un costo nuovo ne cambia il margine', () => {
    const prima = get('commesse/1');
    assert.ok(prima.costi.length && prima.documenti.length === prima.numDocumenti);
    const costo = post('commesse/1/costi', { descrizione: 'Nolo', quantita: 2, costoUnitario: 50 });
    assert.ok(Math.abs(get('commesse/1').margine - (prima.margine - 100)) < 0.02);
    del(`commesse/1/costi/${costo.id}`);
    assert.ok(Math.abs(get('commesse/1').margine - prima.margine) < 0.02);
    const nuova = post('commesse', { nome: 'Nuova' });
    assert.ok(nuova.codice);
    assert.deepEqual(get(`commesse/${nuova.id}`).costi, []);
  });

  it('un appuntamento nuovo è anche nel calendario', () => {
    const { id } = post('agenda/appuntamenti', { titolo: 'Collaudo', inizio: '2030-01-10T09:00' });
    assert.ok(get('agenda/calendario').some((e: any) => e.sourceId === id && e.titolo === 'Collaudo'));
    del(`agenda/appuntamenti/${id}`);
    assert.ok(!get('agenda/calendario').some((e: any) => e.titolo === 'Collaudo'));
  });

  it("l'inventario porta la giacenza a quella contata", () => {
    const riga = get('movimenti-magazzino/inventario-foglio')[0];
    const esito = post('movimenti-magazzino/inventario-sessione', { righe: [{ prodottoId: riga.prodottoId, contato: riga.giacenza + 3 }] });
    assert.equal(esito.deltaPezzi, 3);
    assert.equal(get(`prodotti/${riga.prodottoId}`).quantita, riga.giacenza + 3);
  });
});

describe('prova online: niente finte spedizioni e niente dati di persone vere', () => {
  for (const p of ['fattura-xml/1/invia-sdi', 'autofatture/1/invia-sdi', 'email/send', 'pec/invia', 'backup/run', 'marketplace/ebay/sync', 'ocr/fattura/testo']) {
    it(`${p} è spenta`, () => assert.throws(() => post(p), NonDisponibileInProva));
  }

  it('email e telefoni non esistono davvero', () => {
    for (const c of [...get('clienti'), ...get('fornitori')].filter((x) => x.email)) {
      assert.match(c.email, /\.example$/);
      assert.match(c.telefono, /^000 /);
    }
  });
});
