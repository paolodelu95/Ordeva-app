/**
 * "Backend" della PROVA ONLINE (ordeva.it/prova): risponde alle chiamate `/api/…`
 * dentro il browser, partendo dai dati finti della galleria (src/preview/fixtures.ts).
 *
 * A differenza della galleria, qui le scritture RESTANO: un cliente creato compare
 * nell'elenco, un preventivo diventa fattura. Tutto vive in memoria — ricaricare la
 * pagina riporta ai dati iniziali e nulla lascia il computer di chi prova.
 *
 * Le funzioni che toccano il mondo esterno (SdI, PEC, email, marketplace, backup,
 * lettura documenti) NON vengono simulate: rispondono con un avviso. Fingere che una
 * fattura sia partita verso lo SdI sarebbe una bugia a chi sta valutando il programma.
 */
import { preparaDatiProva, risolvi } from '../preview/fixtures';
import { NonDisponibileInProva, Riga, aziendaProva, cent, copia, anno, elenchi, elenco, inserisci, modifica, muoviMagazzino, oggetti, oggetto, oggi, originale, percorso, prossimoNumero, trova } from './dati';
import { leggiRegola, saldaVecchi, scriviRegola } from './regole';

/** Scritture che nella prova non si possono fare davvero. */
const SPENTE = [
  /^email\//, /^sdi-pec\/(?!ricevuti\/visti)/, /^sdi-passive\//, /^sdi-esiti\/importa/, /^fattura-xml/,
  /^pec\/(?!letto)/, /^marketplace\//, /^google\//, /^backup\/(?!alert-dismiss)/, /^archivi/,
  /^sistema\/(?!flush)/, /^keychain\//, /^ocr\//, /allegati/, /^autofatture\/da-ocr/, /^bug-reports/, /^setup\//,
  /^utenti/, /^reports\//, /^riconciliazione\//, /\/import(\/|-|$)/, /\/email$/, /^riordino\/genera/,
  /^lookup/, /^autofatture\/\d+\/(verifiche|conferma|riapri|invia-sdi)/, /genera-arrivo-merce$/, /from-acquisto/, /\/emetti$/,
];

/** Letture che restituiscono file o interrogano servizi esterni. */
const LETTURE_SPENTE = [/^stats\/(lipe-xml|esterometro-csv)/, /^agenda\/export/, /analisi-magazzino$/, /^fattura-xml\//, /^pec\/allegato/, /\/file$/, /^lookup/, /^(vies|piva)\//];

/** Conversioni fra documenti: `<origine>/<id>/<azione>` → collezione di arrivo. */
const CONVERSIONI: Record<string, { in: string; campoData: string; stato: string }> = {
  'to-fattura': { in: 'fatture', campoData: 'dataEmissione', stato: 'EMESSA' },
  'genera-fattura': { in: 'fatture', campoData: 'dataEmissione', stato: 'EMESSA' },
  'to-ddt': { in: 'ddt', campoData: 'dataEmissione', stato: 'EMESSO' },
  'to-ordine': { in: 'ordini', campoData: 'dataOrdine', stato: 'APERTO' },
};

// ── Letture ──────────────────────────────────────────────────────────────────

function cerca(q: string): Riga {
  const ago = q.trim().toLowerCase();
  const campi = ['ragioneSociale', 'descrizione', 'codice', 'numero', 'clienteNome', 'fornitoreNome', 'pIva'];
  const esito: Riga = {};
  for (const nome of ['clienti', 'fornitori', 'prodotti', 'fatture', 'ddt', 'ordini', 'preventivi']) {
    const trovati = (elenco(nome) ?? [])
      .filter((x) => ago && campi.some((c) => String(x[c] ?? '').toLowerCase().includes(ago)))
      .slice(0, 5);
    esito[nome] = trovati.map((x) => ({
      ...x,
      label: x['ragioneSociale'] ?? (x['numero'] ? `${x['numero']} · ${x['clienteNome'] ?? x['fornitoreNome'] ?? ''}` : x['descrizione']),
      route: `/${nome}`,
    }));
  }
  return esito;
}

function primaNota(): Riga {
  const entries = elenco('prima-nota') ?? [];
  const somma = (t: string) => cent(entries.filter((e) => e['tipo'] === t).reduce((s, e) => s + Number(e['importo'] || 0), 0));
  const totaleEntrate = somma('ENTRATA');
  const totaleUscite = somma('USCITA');
  return { entries, totaleEntrate, totaleUscite, saldo: cent(totaleEntrate - totaleUscite) };
}

/** Il documento con la controparte per esteso, come lo restituisce il backend per la stampa. */
function perStampa(nome: string, id: string): Riga {
  const doc = trova(nome, id) ?? {};
  return {
    riferimenti: [], pagamenti: [], ddtCollegati: [], ...doc,
    cliente: trova('clienti', doc['clienteId']) ?? null,
    fornitore: trova('fornitori', doc['fornitoreId']) ?? null,
  };
}

function leggi(url: string, path: string): unknown {
  if (LETTURE_SPENTE.some((r) => r.test(path))) throw new NonDisponibileInProva();
  const query = new URLSearchParams(url.split('?')[1] ?? '');

  if (path === 'search') return cerca(query.get('q') ?? '');
  if (path === 'prima-nota') return primaNota();
  if (path === 'scadenze-fiscali') return { ...oggetto(path), anno: anno(), scadenze: elenco(path) };
  if (path === 'azienda') return aziendaProva();
  if (path === 'prodotti/count' || path === 'clienti/count') return elenco(path.split('/')[0])!.length;
  if (path === 'prodotti/sotto-soglia') {
    return elenco('prodotti')!.filter((p) => p['sogliaMinima'] != null && p['quantita'] < p['sogliaMinima']);
  }
  if (path === 'ddt/non-fatturati') return elenco('ddt')!.filter((d) => !d['fatturaId']).slice(0, 25);
  if (path === 'movimenti-magazzino/inventario-foglio') return foglioInventario();
  const doppione = /^(clienti|fornitori)\/check-piva$/.exec(path);
  if (doppione) {
    const altro = elenco(doppione[1])!.find((x) => x['pIva'] === query.get('piva') && String(x['id']) !== query.get('excludeId'));
    return altro ? { exists: true, id: altro['id'] } : { exists: false };
  }
  if (path.startsWith('next-number/')) return { numero: prossimoNumero(path.slice('next-number/'.length)) };

  const speciale = leggiRegola(path, query);
  if (speciale !== undefined) return speciale;

  const stampa = /^([a-z-]+)\/(\d+)\/print$/.exec(path);
  if (stampa) return perStampa(stampa[1], stampa[2]);

  // La rubrica filtra sul server: si lascia fare alla fixture finché nessuno la modifica.
  if (path === 'rubrica' && !elenchi.has('rubrica')) return originale(url);

  const dettaglio = /^(.+)\/(\d+)$/.exec(path);
  if (dettaglio) {
    const riga = trova(dettaglio[1], dettaglio[2]);
    if (riga) return riga;
  }
  if (oggetti.has(path)) return oggetti.get(path);
  return elenco(path) ?? originale(url);
}

function foglioInventario(): Riga[] {
  return elenco('prodotti')!.filter((p) => p['categoria'] !== 'Servizi').map((p) => ({
    prodottoId: p['id'], varianteId: null, codice: p['codice'], descrizione: p['descrizione'], categoria: p['categoria'],
    barcode: p['barcode'] ?? '', unitaMisura: p['unitaMisura'], giacenza: Number(p['quantita'] || 0), prezzoAcquisto: Number(p['prezzoAcquisto'] || 0),
  }));
}

// ── Scritture ────────────────────────────────────────────────────────────────

/** Inventario: la giacenza diventa quella contata; torna il riepilogo delle differenze. */
function applicaInventario(righe: Riga[]): Riga {
  const esito = { ok: true, rettificati: 0, invariati: 0, deltaPezzi: 0, deltaValore: 0 };
  for (const r of righe) {
    const prodotto = trova('prodotti', r['prodottoId']);
    if (!prodotto) continue;
    const delta = Number(r['contato'] || 0) - Number(prodotto['quantita'] || 0);
    if (!delta) { esito.invariati++; continue; }
    prodotto['quantita'] = Number(r['contato'] || 0);
    esito.rettificati++;
    esito.deltaPezzi += delta;
    esito.deltaValore = cent(esito.deltaValore + delta * Number(prodotto['prezzoAcquisto'] || 0));
  }
  return esito;
}

function converti(origine: string, id: string, azione: string, body: Riga): Riga {
  const da = trova(origine, id);
  const verso = CONVERSIONI[azione];
  if (!da) throw new NonDisponibileInProva('Documento non trovato.');
  const nuovo = inserisci(verso.in, {
    clienteId: body['clienteId'] ?? da['clienteId'], righe: copia(da['righe'] ?? []), tipoPagamentoId: da['tipoPagamentoId'],
    note: da['note'] ?? '', tipo: 'CLIENTE', stato: verso.stato, [verso.campoData]: oggi(),
    ...(origine === 'ddt' ? { ddtIds: [Number(id)] } : {}),
  });
  if (origine === 'ddt') Object.assign(da, { fatturaId: nuovo['id'], fatturaNumero: nuovo['numero'] });
  if (origine === 'preventivi') da['stato'] = 'ACCETTATO';
  if (origine === 'ordini') da['stato'] = 'EVASO';
  if (verso.in === 'ddt') muoviMagazzino(nuovo['righe'], -1);
  return { success: true, id: nuovo['id'], numero: nuovo['numero'] };
}

function scrivi(method: string, url: string, path: string, corpo: unknown): unknown {
  const body = (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? copia(corpo) : {}) as Riga;
  if (path === 'comandi') return { tipo: 'nessuno' };
  if (SPENTE.some((r) => r.test(path))) throw new NonDisponibileInProva();
  if (path === 'preferenze' || path === 'azienda/notifiche' || path.startsWith('moduli/')) return risolvi(method, url, body, 'full');

  const conversione = /^([a-z-]+)\/(\d+)\/([a-z-]+)$/.exec(path);
  if (conversione && CONVERSIONI[conversione[3]]) return converti(conversione[1], conversione[2], conversione[3], body);
  if (path === 'fatture/da-ddt') {
    // Una fattura per ogni DDT: il raggruppamento per cliente lo fa il programma vero.
    throw new NonDisponibileInProva('Nella prova online la fatturazione di più DDT insieme è spenta: fattura un DDT alla volta.');
  }

  if (path === 'movimenti-magazzino/inventario-sessione') return applicaInventario(body['righe'] ?? []);
  if (path === 'prodotti/rettifica-bulk') {
    const items: Riga[] = body['items'] ?? [];
    const esito = applicaInventario(items.map((x) => ({ prodottoId: x['prodottoId'], contato: x['quantita'] })));
    return { success: true, applied: items.length, movimenti: esito['rettificati'] };
  }
  const rettifica = /^prodotti\/(\d+)\/rettifica$/.exec(path);
  if (rettifica) {
    const prodotto = trova('prodotti', rettifica[1]);
    if (prodotto) prodotto['quantita'] = Number(body['quantita'] || 0);
    return { success: true };
  }
  const speciale = scriviRegola(method, path, body);
  if (speciale !== undefined) return speciale;

  const elemento = /^(.+)\/(\d+)$/.exec(path);
  if (elemento && method !== 'POST') return modifica(method, elemento[1], Number(elemento[2]), body);
  const campo = /^(.+)\/(\d+)\/(stato|stato-sdi|nascosto|avviso-insoluti|ddt-prezzi|acquisto)$/.exec(path);
  if (campo) return modifica('PATCH', campo[1], Number(campo[2]), body);

  if (method === 'POST') {
    const nuova = inserisci(path, body);
    if (path === 'ddt') muoviMagazzino(nuova['righe'], -1);
    return { success: true, ...nuova };
  }
  if (method === 'DELETE') return { success: true };
  if (path === 'azienda') aziendaProva();
  oggetti.set(path, { ...oggetto(path), ...body });
  return { success: true, ...oggetti.get(path) };
}

// ── Ingresso ─────────────────────────────────────────────────────────────────

let pronta = false;

/** Risponde a una richiesta `/api/…`. Lancia `NonDisponibileInProva` se la funzione è spenta. */
export function rispondi(method: string, url: string, body: unknown): unknown {
  if (!pronta) {
    preparaDatiProva();
    saldaVecchi();
    pronta = true;
  }
  const path = percorso(url);
  return copia(method === 'GET' ? leggi(url, path) : scrivi(method, url, path, body));
}
