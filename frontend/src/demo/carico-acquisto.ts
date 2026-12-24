/**
 * PROVA ONLINE: dalla fattura del fornitore al magazzino. Rifà in piccolo le rotte
 * `acquisti/:id/analisi-magazzino` e `acquisti/:id/genera-arrivo-merce` del backend.
 */
import { ErroreProva, Riga, cent, inserisci, muoviMagazzino, oggi, trova } from './dati';

function acquisto(id: string): Riga {
  const doc = trova('acquisti', id);
  if (!doc) throw new ErroreProva('Acquisto non trovato');
  return doc;
}

const righeMerce = (doc: Riga): Riga[] => ((doc['righe'] ?? []) as Riga[]).filter((r) => r['tipo'] !== 'NOTA');

function analizzaRiga(r: Riga, i: number): Riga {
  const descrizione = String(r['descrizione'] ?? '').trim();
  const base = { rigaId: i + 1, descrizione, quantita: r['quantita'], prezzoAcquisto: r['prezzo'], codiceFornitore: '' };
  const prodotto = r['prodottoId'] ? trova('prodotti', r['prodottoId']) : null;
  if (prodotto) return { ...base, stato: 'matched', prodottoId: prodotto['id'], prodottoCodice: prodotto['codice'] };
  if (!descrizione) return { ...base, stato: 'noCode' };
  return {
    ...base, stato: 'unmatched', codiceFornitore: descrizione,
    nuovoProdotto: {
      codice: descrizione, descrizione, codiceFornitore: descrizione, prezzoAcquisto: r['prezzo'],
      prezzo: cent(Number(r['prezzo'] || 0) * 1.3), iva: r['iva'] ?? 22, unitaMisura: r['unitaMisura'] || 'pz', quantita: 0, sogliaMinima: 0,
    },
  };
}

export function analisiMagazzino(id: string): Riga {
  const doc = acquisto(id);
  const righe = righeMerce(doc).map(analizzaRiga);
  const quante = (stato: string) => righe.filter((r) => r['stato'] === stato).length;
  return {
    acquistoId: Number(id), numero: doc['numero'], totale: righe.length,
    matched: quante('matched'), unmatched: quante('unmatched'), noCode: quante('noCode'), righe,
  };
}

export function generaArrivo(id: string, scelte: Record<string, Riga>): Riga {
  const doc = acquisto(id);
  const prodottiCreati: Riga[] = [];
  const righe = righeMerce(doc).map((r, i) => {
    const scelta = scelte[i + 1] ?? {};
    let prodottoId = scelta['prodottoId'] || r['prodottoId'] || null;
    if (!prodottoId && scelta['nuovoProdotto']) {
      const nuovo = inserisci('prodotti', scelta['nuovoProdotto']);
      prodottiCreati.push({ id: nuovo['id'], codice: nuovo['codice'] });
      prodottoId = nuovo['id'];
    }
    return { prodottoId, descrizione: r['descrizione'], quantita: r['quantita'], unitaMisura: r['unitaMisura'] || 'pz', prezzoAcquisto: r['prezzo'] };
  });
  if (!righe.length) throw new ErroreProva('Acquisto senza righe');
  const arrivo = inserisci('arrivi-merce', {
    data: oggi(), fornitoreId: doc['fornitoreId'], acquistoId: Number(id), numeroDocumentoFornitore: doc['numero'],
    note: 'Generato da acquisto', righe,
  });
  muoviMagazzino(righe, 1);
  return { arrivoId: arrivo['id'], numero: arrivo['numero'], prodottiCreati, righeTotali: righe.length };
}
