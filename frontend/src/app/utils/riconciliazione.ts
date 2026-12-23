/** Estratto conto: dal foglio al testo e dai suggerimenti alle proposte. */
export interface Candidato {
  tipoEntry: 'FATTURA' | 'ACQUISTO';
  id: number;
  numero: string;
  data: string;
  controparte: string;
  residuo: number;
  score: number;
}
export interface Movimento {
  data: string;
  importo: number;
  descrizione: string;
  riferimento?: string;
}
export type Gruppo = 'proposti' | 'daScegliere' | 'senza';
export interface MovimentoAbbinato extends Movimento {
  id: number;
  candidati: Candidato[];
  scelto: Candidato | null;
  gruppo: Gruppo;
}

/** Da questo punteggio il documento si propone già scelto (vedi match_h nel backend). */
const SICURO = 10;

export const chiave = (c: Candidato): string => `${c.tipoEntry}-${c.id}`;

/** Celle di un foglio Excel come testo che il backend sa leggere. */
export function testoDaFoglio(righe: readonly (readonly unknown[])[]): string {
  return righe.map(r => Array.from(r, cella).join(';')).join('\n');
}

function cella(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    // xlsx dà la mezzanotte locale, a volte con qualche secondo in meno.
    const d = new Date(v.getTime() + 60_000);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  }
  if (typeof v === 'number') return v.toFixed(2).replace('.', ',');
  return `"${String(v).replace(/"/g, ' ').replace(/\s+/g, ' ').trim()}"`;
}

/**
 * Sceglie da sola solo dove non c'è dubbio: punteggio alto, nessun pari merito e
 * documento non già preso da un altro movimento (due bonifici uguali non devono
 * finire sulla stessa fattura).
 */
export function proponi(movimenti: readonly Movimento[], candidati: readonly (readonly Candidato[])[]): MovimentoAbbinato[] {
  const presi = new Set<string>();
  const scelte = movimenti
    .map((_, i) => ({ i, c: sicuro(candidati[i] ?? []) }))
    .filter((x): x is { i: number; c: Candidato } => !!x.c)
    .sort((a, b) => b.c.score - a.c.score)
    .reduce((m, { i, c }) => {
      if (presi.has(chiave(c))) return m;
      presi.add(chiave(c));
      return m.set(i, c);
    }, new Map<number, Candidato>());
  return movimenti.map((m, i) => {
    const suoi = [...(candidati[i] ?? [])];
    const scelto = scelte.get(i) ?? null;
    return { ...m, id: i, candidati: suoi, scelto, gruppo: scelto ? 'proposti' : suoi.length ? 'daScegliere' : 'senza' };
  });
}

function sicuro(c: readonly Candidato[]): Candidato | null {
  const [primo, secondo] = c;
  if (!primo || primo.score < SICURO) return null;
  return secondo && secondo.score >= primo.score ? null : primo;
}

/** Già scelto da un altro movimento: non si può scegliere due volte. */
export function occupato(c: Candidato, da: MovimentoAbbinato, tutti: readonly MovimentoAbbinato[]): boolean {
  return tutti.some(m => m.id !== da.id && !!m.scelto && chiave(m.scelto) === chiave(c));
}

/** Quanto resterebbe da saldare (positivo) o quanto avanza (negativo). */
export function scarto(m: MovimentoAbbinato): number {
  if (!m.scelto) return 0;
  const d = Math.round((m.scelto.residuo - Math.abs(m.importo)) * 100) / 100;
  return Math.abs(d) < 0.01 ? 0 : d;
}
