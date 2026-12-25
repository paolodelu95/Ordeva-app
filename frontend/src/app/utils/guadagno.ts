/** Cosa non va nel prezzo di vendita di una riga rispetto al suo costo d'acquisto. */
export type EsitoGuadagno = 'perdita' | 'nullo' | null;

/** Mezzo centesimo, meno sugli articoli da pochi centesimi: è lo scarto di un prezzo ivato scorporato. */
const tolleranza = (costo: number) => Math.min(0.005, costo * 0.001);

/**
 * Confronta costo e prezzo unitario, entrambi senza IVA e a sconto già tolto.
 * Senza un costo registrato non si può dire nulla; un prezzo a zero è una riga
 * ancora da compilare o un omaggio voluto, non una svista sul prezzo.
 */
export function esitoGuadagno(costo: number | null | undefined, netto: number): EsitoGuadagno {
  if (!costo || costo <= 0 || !(netto > 0)) return null;
  const guadagno = netto - costo;
  if (Math.abs(guadagno) <= tolleranza(costo)) return 'nullo';
  return guadagno < 0 ? 'perdita' : null;
}

/** Riga di vendita, per quanto serve al controllo. */
interface RigaVenduta {
  tipo?: string;
  prodottoId?: number | null;
  descrizione?: string;
  prezzo?: number | null;
  sconto?: number | null;
}

export interface RigaSenzaGuadagno {
  descrizione: string;
  costo: number;
  /** Prezzo unitario senza IVA, a sconto già tolto. */
  netto: number;
  esito: 'perdita' | 'nullo';
}

/** Le righe del documento vendute sotto il costo o al costo: le stesse che mostrano il triangolo. */
export function righeSenzaGuadagno(righe: readonly RigaVenduta[], costoDi: (prodottoId: number) => number | null): RigaSenzaGuadagno[] {
  return righe.flatMap(r => {
    if (r.tipo === 'NOTA' || !r.prodottoId) return [];
    const costo = costoDi(r.prodottoId);
    const netto = (Number(r.prezzo) || 0) * (1 - (Number(r.sconto) || 0) / 100);
    const esito = esitoGuadagno(costo, netto);
    return esito && costo != null ? [{ descrizione: r.descrizione ?? '', costo, netto, esito }] : [];
  });
}

/** Decimali da mostrare: sotto il centesimo di differenza due cifre direbbero "2,50 contro 2,50". */
export const cifreGuadagno = (costo: number, netto: number, esito: EsitoGuadagno): number =>
  (Math.abs(costo - netto) < 0.01 && esito === 'perdita' ? 4 : 2);
