import type { Prodotto, ProdottoVariante, RigaDocumento } from '../models';

/** Conti e righe della vendita al banco, senza schermo: qui si provano da soli. */

export interface RigaVendita extends RigaDocumento {
  /** Varianti tra cui scegliere, caricate quando il prodotto ne ha. */
  varianti?: ProdottoVariante[];
}

export interface Pagamento { metodo: string; importo: number | null; }

type ProdottoVendibile = Pick<Prodotto, 'id' | 'codice' | 'descrizione' | 'prezzo' | 'iva' | 'unitaMisura' | 'barcode' | 'haVarianti'>;

export const cent = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const imponibile = (r: RigaVendita): number => (r.quantita || 0) * (r.prezzo || 0) * (1 - (r.sconto || 0) / 100);
export const importoRiga = (r: RigaVendita): number => imponibile(r) * (1 + (r.iva || 0) / 100);
export const totaleVendita = (righe: readonly RigaVendita[]): number => righe.reduce((s, r) => s + importoRiga(r), 0);

export function riepilogoIva(righe: readonly RigaVendita[]): { aliquota: number; imponibile: number; iva: number }[] {
  const aliquote = [...new Set(righe.map(r => Number(r.iva) || 0))].sort((a, b) => a - b);
  return aliquote
    .map(aliquota => {
      const imp = righe.filter(r => (Number(r.iva) || 0) === aliquota).reduce((s, r) => s + imponibile(r), 0);
      return { aliquota, imponibile: imp, iva: imp * aliquota / 100 };
    })
    .filter(x => x.imponibile > 0);
}

/** Il buono copre al massimo il totale: il di più diventa un buono residuo. */
export const copertoDalBuono = (buono: number | null | undefined, totale: number): number => Math.min(buono ?? 0, totale);

export const daPagare = (totale: number, buono: number | null | undefined): number =>
  cent(totale - copertoDalBuono(buono, totale));

export const resto = (ricevuto: number | null, dovuto: number): number | null =>
  ricevuto == null ? null : cent(ricevuto - dovuto);

/** Quanto manca (o avanza, se negativo) tra i pagamenti divisi e il dovuto. */
export const daDividere = (pagamenti: readonly Pagamento[], dovuto: number): number =>
  cent(dovuto - pagamenti.reduce((s, p) => s + (p.importo ?? 0), 0));

/**
 * I pagamenti da mandare al salvataggio, o null se basta il metodo della vendita.
 * Con un buono che copre solo una parte il resto va dichiarato, altrimenti la
 * vendita viene rifiutata.
 */
export function pagamentiDaInviare(
  divisi: readonly Pagamento[], metodo: string, dovuto: number, conBuono: boolean,
): { metodo: string; importo: number }[] | null {
  if (dovuto <= 0.01 && conBuono) return null;
  if (divisi.length) return divisi.map(p => ({ metodo: p.metodo, importo: p.importo ?? 0 }));
  return conBuono ? [{ metodo, importo: dovuto }] : null;
}

/** Unità che si misurano: 2 kg e poi 3 kg sono due pesate, non "uno in più". */
const A_MISURA = new Set(['kg', 'g', 'gr', 'hg', 't', 'q', 'm', 'ml', 'mt', 'cm', 'mm', 'mq', 'm2', 'm²', 'mc', 'm3', 'm³', 'l', 'lt', 'cl', 'h', 'ore', 'ora']);
const aPezzi = (um?: string): boolean => !A_MISURA.has((um ?? '').trim().toLowerCase());

/** Quantità ammessa: pezzi interi da 1 in su, il resto fino al grammo. */
export const quantitaValida = (q: number, um?: string): number =>
  um === 'pz' ? Math.max(1, Math.round(q || 1)) : Math.max(0.001, q || 0.001);

/**
 * Mette un prodotto nella vendita. Lo stesso articolo contato (pezzi, scatole,
 * sacchi), passato di nuovo allo scanner, aumenta la quantità; se il prezzo o lo sconto sono stati
 * ritoccati, o manca la variante, è una riga nuova.
 */
export function aggiungiProdotto(
  righe: readonly RigaVendita[], p: ProdottoVendibile, v?: ProdottoVariante | null,
): { righe: RigaVendita[]; indice: number } {
  const uguale = (p.haVarianti && !v) || !aPezzi(p.unitaMisura) ? -1 : righe.findIndex(r =>
    r.prodottoId === p.id && (r.varianteId ?? null) === (v?.id ?? null) && r.prezzo === p.prezzo && !r.sconto && aPezzi(r.unitaMisura));
  if (uguale >= 0) {
    return { indice: uguale, righe: righe.map((r, i) => i === uguale ? { ...r, quantita: r.quantita + 1 } : r) };
  }
  const nuova: RigaVendita = {
    prodottoId: p.id, descrizione: p.descrizione || p.codice, quantita: 1, unitaMisura: p.unitaMisura,
    prezzo: p.prezzo, sconto: 0, iva: p.iva,
    varianteId: v?.id ?? null, varianteTaglia: v?.taglia ?? '', varianteColore: v?.colore ?? '',
  };
  return { righe: [...righe, nuova], indice: righe.length };
}

export const rigaLibera = (descrizione: string): RigaVendita =>
  ({ descrizione, quantita: 1, prezzo: 0, sconto: 0, iva: 22 });

/** Le righe come le vuole il salvataggio, senza l'elenco delle varianti. */
export const righePulite = (righe: readonly RigaVendita[]): RigaDocumento[] =>
  righe.map(({ varianti: _varianti, ...r }) => r);

export function cercaProdotti<T extends ProdottoVendibile>(prodotti: readonly T[], testo: string, massimo = 30): T[] {
  const parole = testo.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const trovati: T[] = [];
  for (const p of prodotti) {
    const dove = `${p.codice ?? ''} ${p.descrizione ?? ''} ${p.barcode ?? ''}`.toLowerCase();
    if (parole.every(x => dove.includes(x)) && trovati.push(p) >= massimo) break;
  }
  return trovati;
}

/** Il prodotto con esattamente questo codice a barre o codice articolo. */
export function prodottoEsatto<T extends ProdottoVendibile>(prodotti: readonly T[], testo: string): T | undefined {
  const t = testo.trim().toLowerCase();
  if (!t) return undefined;
  return prodotti.find(p => p.barcode?.toLowerCase() === t) ?? prodotti.find(p => p.codice?.toLowerCase() === t);
}
