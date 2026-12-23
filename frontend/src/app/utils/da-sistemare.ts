/**
 * Le "cose da sistemare" in cima alla dashboard: da dati già letti a righe in
 * ordine di urgenza. Niente Angular qui dentro, così si prova con `node --test`.
 */

/** Testo da tradurre; con `n` la chiave ha le forme `.one`/`.other`. */
export interface Testo { chiave: string; n?: number; params?: Record<string, string | number> }

export interface VoceDaSistemare {
  id: 'backup' | 'scadute' | 'pecErrori' | 'sdi' | 'fornitori' | 'ddt' | 'pagare' | 'riordino';
  /** Quante sono; null quando non è un conteggio (backup). */
  n: number | null;
  /** Rosso: solo soldi già scaduti e copie dei dati ferme. */
  urgente: boolean;
  titolo: Testo;
  dettaglio?: Testo | string;
  importo?: number;
  /** Dice quello che succede davvero al clic. */
  azione: string;
  link: string;
  queryParams?: Record<string, string>;
  state?: Record<string, unknown>;
}

/** Riga di `/api/scadenzario`: importo residuo, al netto di acconti e storni. */
export interface Scadenza {
  id: number;
  tipo: string;
  direzione: string;
  dataScadenza: string | null;
  totale: number;
  controparte?: string | null;
}

export interface DatiDaSistemare {
  oggi: string;
  scadenze: Scadenza[];
  daInviareSdi: { dataEmissione: string; totale?: number }[];
  ddt: { clienteId?: number | null; clienteNome?: string; totale?: number }[];
  /** Codici dei prodotti sotto la scorta minima. */
  riordino: string[];
  passiveNonLette: { totale?: number }[];
  pecNuove: number;
  pecErrori: number;
  backup: { stato: string | null; giorni: number | null };
}

export interface Formati { euro: (n: number) => string; data: (iso: string) => string }

const GIORNO = 86_400_000;
const giorni = (da: string, a: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${da}T00:00:00Z`)) / GIORNO);
const somma = (righe: { totale?: number }[]) => righe.reduce((s, r) => s + (Number(r.totale) || 0), 0);
const perData = (a: Scadenza, b: Scadenza) => a.dataScadenza!.localeCompare(b.dataScadenza!);
const titolo = (id: string, n: number): Testo => ({ chiave: `dashboard.voce.${id}.titolo`, n });

export function coseDaSistemare(d: DatiDaSistemare, f: Formati): VoceDaSistemare[] {
  return [
    backup(d, true), scadute(d), pecErrori(d), daInviare(d, f), fornitori(d),
    daFatturare(d), daPagare(d, f), riordino(d), backup(d, false),
  ].filter((v): v is VoceDaSistemare => v !== null);
}

/** Copie ferme in testa; "mai configurato" in coda: è un consiglio, non un guasto. */
function backup(d: DatiDaSistemare, inTesta: boolean): VoceDaSistemare | null {
  const { stato, giorni: g } = d.backup;
  const guasto = stato === 'dir_missing' || stato === 'overdue';
  if (inTesta ? !guasto : stato !== 'unconfigured') return null;
  const titoli: Record<string, Testo> = {
    dir_missing: { chiave: 'dashboard.alert.backupDirMissing' },
    unconfigured: { chiave: 'dashboard.alert.backupUnconfigured' },
    overdue: g === null ? { chiave: 'dashboard.alert.backupNeverRun' } : { chiave: 'dashboard.alert.backupOverdue', params: { n: g } },
  };
  return {
    id: 'backup', n: null, urgente: stato === 'dir_missing', titolo: titoli[stato!],
    dettaglio: { chiave: stato === 'unconfigured' ? 'dashboard.voce.backup.soloQui' : 'dashboard.voce.backup.fermo' },
    azione: stato === 'unconfigured' ? 'dashboard.voce.backup.configura' : 'dashboard.voce.controlla',
    link: '/impostazioni', queryParams: { sezione: 'backup' },
  };
}

function scadute(d: DatiDaSistemare): VoceDaSistemare | null {
  const righe = d.scadenze.filter(s => s.tipo === 'fattura' && !!s.dataScadenza && s.dataScadenza < d.oggi).sort(perData);
  if (!righe.length) return null;
  const g = giorni(righe[0].dataScadenza!, d.oggi);
  const nome = righe[0].controparte || '—';
  return {
    id: 'scadute', n: righe.length, urgente: true, titolo: titolo('scadute', righe.length),
    dettaglio: { chiave: righe.length === 1 ? 'dashboard.voce.scadute.unica' : 'dashboard.voce.scadute.vecchia', n: g, params: { nome } },
    importo: somma(righe), azione: 'dashboard.voce.scadute.azione', link: '/scadenzario', state: { vista: 'scaduti' },
  };
}

function pecErrori(d: DatiDaSistemare): VoceDaSistemare | null {
  if (!d.pecErrori) return null;
  return {
    id: 'pecErrori', n: d.pecErrori, urgente: false, titolo: titolo('pecErrori', d.pecErrori),
    dettaglio: { chiave: 'dashboard.voce.pecErrori.dettaglio' }, azione: 'dashboard.voce.controlla', link: '/sdi-passive',
  };
}

function daInviare(d: DatiDaSistemare, f: Formati): VoceDaSistemare | null {
  const righe = d.daInviareSdi;
  if (!righe.length) return null;
  const prima = righe.map(r => r.dataEmissione.slice(0, 10)).sort()[0];
  return {
    id: 'sdi', n: righe.length, urgente: false, titolo: titolo('sdi', righe.length),
    dettaglio: { chiave: righe.length === 1 ? 'dashboard.voce.sdi.unica' : 'dashboard.voce.sdi.vecchia', params: { data: f.data(prima) } },
    importo: somma(righe), azione: 'dashboard.voce.sdi.azione', link: '/fatture',
  };
}

function fornitori(d: DatiDaSistemare): VoceDaSistemare | null {
  const n = d.passiveNonLette.length + d.pecNuove;
  if (!n) return null;
  return {
    id: 'fornitori', n, urgente: false, titolo: titolo('fornitori', n),
    dettaglio: d.pecNuove ? { chiave: 'dashboard.voce.fornitori.pec', n: d.pecNuove } : undefined,
    // Delle PEC nuove si conosce solo il numero: un importo parziale ingannerebbe.
    importo: d.pecNuove ? undefined : somma(d.passiveNonLette),
    azione: 'dashboard.voce.fornitori.azione', link: '/sdi-passive',
  };
}

function daFatturare(d: DatiDaSistemare): VoceDaSistemare | null {
  if (!d.ddt.length) return null;
  const clienti = new Set(d.ddt.map(x => x.clienteId ?? x.clienteNome ?? ''));
  return {
    id: 'ddt', n: d.ddt.length, urgente: false, titolo: titolo('ddt', d.ddt.length),
    dettaglio: clienti.size === 1 && d.ddt[0].clienteNome ? d.ddt[0].clienteNome : { chiave: 'dashboard.voce.ddt.clienti', n: clienti.size },
    importo: somma(d.ddt), azione: 'dashboard.voce.ddt.azione', link: '/fatture', state: { generaDaDdt: true },
  };
}

function daPagare(d: DatiDaSistemare, f: Formati): VoceDaSistemare | null {
  const righe = d.scadenze.filter(s => s.tipo === 'acquisto');
  if (!righe.length) return null;
  const datate = righe.filter(s => !!s.dataScadenza).sort(perData);
  const passate = datate.filter(s => s.dataScadenza! < d.oggi);
  const vicine = datate.filter(s => s.dataScadenza! >= d.oggi && giorni(d.oggi, s.dataScadenza!) <= 7);
  let dettaglio: Testo | undefined;
  if (passate.length) dettaglio = { chiave: 'dashboard.voce.pagare.scadute', n: passate.length, params: { importo: f.euro(somma(passate)) } };
  else if (vicine.length) dettaglio = { chiave: 'dashboard.voce.pagare.entro7', n: vicine.length, params: { importo: f.euro(somma(vicine)) } };
  else if (datate.length) dettaglio = { chiave: 'dashboard.voce.pagare.prossima', params: { data: f.data(datate[0].dataScadenza!) } };
  return {
    id: 'pagare', n: righe.length, urgente: false, titolo: titolo('pagare', righe.length),
    dettaglio, importo: somma(righe), azione: 'dashboard.voce.vedi', link: '/scadenzario', state: { lato: 'USCITA' },
  };
}

function riordino(d: DatiDaSistemare): VoceDaSistemare | null {
  const n = d.riordino.length;
  if (!n) return null;
  return {
    id: 'riordino', n, urgente: false, titolo: titolo('riordino', n),
    dettaglio: d.riordino.slice(0, 3).join(', ') + (n > 3 ? '…' : ''),
    azione: 'dashboard.voce.riordino.azione', link: '/magazzino', queryParams: { tab: 'riordino' },
  };
}

// ── Linea della previsione ───────────────────────────────────────────────────

export interface LineaPrevisione {
  /** Tracciato a gradini in un riquadro 100 × 100. */
  d: string;
  /** Altezza dello zero. */
  zero: number;
  /** Il punto più basso, solo se si scende sotto zero. */
  minimo: { x: number; y: number; data: string; valore: number } | null;
}

/** Entrate meno uscite, sommate giorno per giorno a partire da oggi. */
export function lineaPrevisione(voci: { date: string; cumulativo: number }[], oggi: string, durata: number): LineaPrevisione | null {
  if (!voci.length) return null;
  const valori = voci.map(v => v.cumulativo);
  const alto = Math.max(0, ...valori), basso = Math.min(0, ...valori);
  const y = (v: number) => alto === basso ? 50 : Math.round((alto - v) / (alto - basso) * 1000) / 10;
  const x = (data: string) => Math.max(0, Math.min(100, Math.round(giorni(oggi, data) / durata * 1000) / 10));
  const punti = voci.map(v => `H${x(v.date)}V${y(v.cumulativo)}`).join('');
  const min = voci.reduce((m, v) => v.cumulativo < m.cumulativo ? v : m);
  return {
    d: `M0 ${y(0)}${punti}H100`, zero: y(0),
    minimo: min.cumulativo < 0 ? { x: x(min.date), y: y(min.cumulativo), data: min.date, valore: min.cumulativo } : null,
  };
}
