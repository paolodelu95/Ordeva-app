/** Lettura dello scadenzario: chi deve pagare (lato) e quanto manca (fascia). */
export type Lato = 'ENTRATA' | 'USCITA';
export type Fascia = 'scadute' | 'settimana' | 'mese' | 'oltre' | 'senzaData';

export interface Scadenza {
  direzione: Lato;
  totale: number;
  giorniMancanti: number | null;
  scaduto: boolean;
  numero?: string | null;
  controparte?: string | null;
}
export interface GruppoFascia { fascia: Fascia; n: number; importo: number }

const ORDINE: readonly Fascia[] = ['scadute', 'settimana', 'mese', 'oltre', 'senzaData'];

export function fasciaDi(s: Scadenza): Fascia {
  if (s.scaduto) return 'scadute';
  if (s.giorniMancanti === null) return 'senzaData';
  if (s.giorniMancanti <= 7) return 'settimana';
  return s.giorniMancanti <= 30 ? 'mese' : 'oltre';
}

export const sommaScadenze = (righe: readonly Scadenza[]): number => righe.reduce((t, s) => t + (s.totale || 0), 0);

export const delLato = <T extends Scadenza>(righe: readonly T[], lato: Lato): T[] => righe.filter(s => s.direzione === lato);

/** Le fasce nell'ordine del tempo. Quella senza data compare solo se serve. */
export function perFasce(righe: readonly Scadenza[]): GruppoFascia[] {
  return ORDINE
    .map(fascia => {
      const sue = righe.filter(s => fasciaDi(s) === fascia);
      return { fascia, n: sue.length, importo: sommaScadenze(sue) };
    })
    .filter(g => g.fascia !== 'senzaData' || g.n > 0);
}

export function filtraScadenze<T extends Scadenza>(righe: readonly T[], fascia: Fascia | null, testo: string): T[] {
  const parole = testo.toLowerCase().split(/\s+/).filter(Boolean);
  return righe.filter(s => {
    if (fascia && fasciaDi(s) !== fascia) return false;
    const dove = `${s.controparte ?? ''} ${s.numero ?? ''}`.toLowerCase();
    return parole.every(p => dove.includes(p));
  });
}
