/**
 * Archivio in memoria della PROVA ONLINE: elenchi vivi ricavati dai dati finti, con le
 * operazioni comuni (trova, inserisci, modifica). Si azzera ricaricando la pagina.
 */
import { risolvi } from '../preview/fixtures';

export type Riga = Record<string, any>;

/** Funzione spenta nella prova: la barra in alto spiega perché. */
export class NonDisponibileInProva extends Error {
  constructor(messaggio = 'Nella prova online questa funzione è spenta: è attiva nel programma installato.') {
    super(messaggio);
  }
}

/** Errore normale dell'app (es. codice inesistente): lo racconta la schermata, non la barra. */
export class ErroreProva extends Error {}

/** Risposte che incartano l'elenco in un oggetto. */
const CONTENITORI: Record<string, string> = { 'prima-nota': 'entries', 'scadenze-fiscali': 'scadenze' };

const PREFISSI: Record<string, string> = {
  fatture: '{anno}/', ddt: 'DDT/', ordini: 'ORD/', preventivi: 'PRV/', 'note-credito': 'NC/',
  acquisti: 'ACQ/', 'arrivi-merce': 'AM/', 'vendite-banco': '',
};

/** Lo stato che il backend assegna a un documento salvato senza. */
const STATI: Record<string, string> = {
  fatture: 'EMESSA', ddt: 'EMESSO', ordini: 'APERTO', preventivi: 'INVIATO', 'note-credito': 'EMESSA',
  acquisti: 'RICEVUTA', 'arrivi-merce': 'RICEVUTO',
};

export const elenchi = new Map<string, Riga[]>();
export const oggetti = new Map<string, Riga>();

export const copia = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
export const cent = (n: number) => Math.round(n * 100) / 100;
export const anno = () => new Date().getFullYear();

export function oggi(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function percorso(url: string): string {
  const senzaQuery = url.split('?')[0];
  const i = senzaQuery.indexOf('/api/');
  return (i >= 0 ? senzaQuery.slice(i + 5) : senzaQuery.replace(/^\/?(api\/)?/, '')).replace(/\/+$/, '');
}

/** Le fixture hanno numeri "2026/0080": la prova deve parlare dell'anno in corso. */
export function attualizza<T>(v: T): T {
  if (v === null || typeof v !== 'object' || anno() === 2026) return v;
  return JSON.parse(JSON.stringify(v).replaceAll('2026/', `${anno()}/`));
}

export const originale = (url: string) => attualizza(copia(risolvi('GET', url, null, 'full')));

/** L'elenco vivo di un percorso, o `null` se quel percorso non è un elenco. */
export function elenco(path: string): Riga[] | null {
  const gia = elenchi.get(path);
  if (gia) return gia;
  const v = originale(path);
  const righe = Array.isArray(v) ? v : CONTENITORI[path] ? v[CONTENITORI[path]] : null;
  if (!righe) return null;
  elenchi.set(path, righe);
  return righe;
}

export function oggetto(path: string): Riga {
  if (!oggetti.has(path)) {
    const v = originale(path);
    oggetti.set(path, v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  }
  return oggetti.get(path)!;
}

export const trova = (nome: string, id: unknown) => elenco(nome)?.find((x) => x['id'] === Number(id));

export function prossimoNumero(tipo: string): string {
  const massimo = (elenco(tipo) ?? []).reduce((m, x) => {
    const n = /(\d+)$/.exec(String(x['numero'] ?? ''));
    return n ? Math.max(m, Number(n[1])) : m;
  }, 0);
  const prefisso = (PREFISSI[tipo] ?? '').replace('{anno}', String(anno()));
  return prefisso ? prefisso + String(massimo + 1).padStart(4, '0') : String(massimo + 1);
}

export function aziendaProva(): Riga {
  if (!oggetti.has('azienda')) {
    oggetti.set('azienda', {
      ...originale('azienda'),
      pIva: '01234567897', codFiscale: '01234567897', email: 'info@lamiaazienda.example', pec: 'pec@lamiaazienda.example',
    });
  }
  return oggetti.get('azienda')!;
}

/** Aggiunge ciò che nell'app vera calcola il backend: nomi collegati e totali. */
export function completa(riga: Riga): Riga {
  const out: Riga = { ...riga };
  const cliente = out['clienteId'] ? trova('clienti', out['clienteId']) : null;
  const fornitore = out['fornitoreId'] ? trova('fornitori', out['fornitoreId']) : null;
  const pagamento = out['tipoPagamentoId'] ? trova('tipi-pagamento', out['tipoPagamentoId']) : null;
  if (cliente) out['clienteNome'] = cliente['ragioneSociale'];
  if (fornitore) out['fornitoreNome'] = fornitore['ragioneSociale'];
  if (cliente || fornitore) out['controparteNome'] = (cliente ?? fornitore)!['ragioneSociale'];
  if (pagamento) out['tipoPagamentoNome'] = pagamento['nome'];
  if (Array.isArray(out['righe'])) {
    let imponibile = 0;
    let iva = 0;
    for (const r of out['righe']) {
      const netto = Number(r.quantita || 0) * Number(r.prezzo || 0) * (1 - Number(r.sconto || 0) / 100);
      imponibile += netto;
      iva += (netto * Number(r.iva || 0)) / 100;
    }
    out['imponibile'] = cent(imponibile);
    out['totale'] = cent(imponibile + iva);
  }
  return out;
}

export function inserisci(path: string, body: Riga): Riga {
  const righe = elenco(path) ?? [];
  if (!elenchi.has(path)) elenchi.set(path, righe);
  const id = righe.reduce((m, x) => Math.max(m, Number(x['id']) || 0), 0) + 1;
  const nuova = completa({ ...body, id });
  if (PREFISSI[path] !== undefined && !nuova['numero']) nuova['numero'] = prossimoNumero(path);
  if (STATI[path] && !nuova['stato']) nuova['stato'] = STATI[path];
  righe.unshift(nuova);
  return nuova;
}

export function muoviMagazzino(righe: Riga[] | undefined, segno: 1 | -1): void {
  for (const r of righe ?? []) {
    const prodotto = r['prodottoId'] ? trova('prodotti', r['prodottoId']) : null;
    // I servizi non hanno giacenza.
    if (prodotto && prodotto['categoria'] !== 'Servizi') prodotto['quantita'] = Number(prodotto['quantita'] || 0) + segno * Number(r['quantita'] || 0);
  }
}

export function modifica(method: string, nome: string, id: number, body: Riga): unknown {
  const righe = elenco(nome) ?? [];
  const i = righe.findIndex((x) => x['id'] === id);
  if (i < 0) return { success: true };
  if (method === 'DELETE') righe.splice(i, 1);
  else righe[i] = completa({ ...righe[i], ...body, id });
  return { success: true, id };
}
