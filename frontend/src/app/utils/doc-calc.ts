import type { RigaDocumento } from '../models';

/** Arrotonda un importo al centesimo (parità con `fiscale.rs::round2`). */
export function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/**
 * Numero utilizzabile nei conti: `null`, `undefined`, stringhe vuote e NaN
 * diventano 0.
 *
 * Serve perché un solo campo non numerico bastava a propagare NaN in tutta la
 * catena dei totali, e la pipe `currency` su NaN non stampa "0,00 €" ma una
 * stringa VUOTA: l'utente vedeva l'Imponibile e il totale della riga sparire,
 * senza alcun messaggio d'errore.
 */
export function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(v as string);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Totale di una riga documento: qta × prezzo × (1 − sconto%) × (1 + IVA%).
 * Se `showNetto` è true l'IVA viene esclusa (si mostra l'imponibile).
 *
 * Logica condivisa da fatture, DDT, ordini, preventivi, note di credito e
 * acquisti: prima era duplicata identica in ognuno di questi componenti.
 */
export function docRigaTotale(riga: RigaDocumento, showNetto: boolean): number {
  const netto = num(riga.quantita) * num(riga.prezzo) * (1 - num(riga.sconto) / 100);
  return showNetto ? netto : netto * (1 + num(riga.iva) / 100);
}

/**
 * Totale del documento (IVA inclusa) delle sole righe.
 *
 * Si somma il lordo di ogni riga e si arrotonda UNA volta. Sommare invece
 * imponibile e IVA già arrotondati faceva comparire un centesimo dal nulla su
 * circa un documento su cinquecento: il totale non tornava con la somma delle
 * righe che si leggono a video, e non c'era modo di spiegarselo. Gli elementi
 * fiscali (cassa, bollo) restano a parte perché sono importi loro, già
 * arrotondati al centesimo.
 */
export function totaleRighe(righe: RigaDocumento[]): number {
  const esatto = (righe ?? []).reduce((s, r) => {
    if (r.tipo === 'NOTA') return s;
    const base = num(r.quantita) * num(r.prezzo) * (1 - num(r.sconto) / 100);
    return s + base * (1 + num(r.iva) / 100);
  }, 0);
  return round2(esatto);
}

/** Imponibile del documento: somma delle righe al netto degli sconti. */
export function imponibileRighe(righe: RigaDocumento[]): number {
  return (righe ?? []).reduce(
    (s, r) => r.tipo === 'NOTA' ? s : s + num(r.quantita) * num(r.prezzo) * (1 - num(r.sconto) / 100),
    0,
  );
}

export interface ParametriFiscali {
  cassaAliquota?: number;
  cassaIva?: number;
  ritenutaAliquota?: number;
  ritenutaSuCassa?: boolean;
  bollo?: boolean;
}

export interface TotaliFiscali {
  imponibile: number;
  ivaRighe: number;
  cassaImporto: number;
  ivaCassa: number;
  iva: number;
  ritenutaImporto: number;
  bolloImporto: number;
  totale: number;
  nettoAPagare: number;
  /** Riepilogo imponibile + IVA raggruppato per aliquota (per stampa PDF / dettagli). */
  riepilogoIva: Map<number, { imp: number; iva: number }>;
}

/**
 * Calcolo unico dei totali fiscali di un documento (dialog Fattura, stampa PDF e
 * copia di cortesia XML) con parità esatta rispetto a `src-tauri/src/fiscale.rs`.
 */
export function calcolaTotaliFiscali(
  righe: RigaDocumento[],
  fisc: ParametriFiscali = {},
): TotaliFiscali {
  let imponibileEsatto = 0;
  let ivaRigheEsatta = 0;
  let lordoRighe = 0;
  const riepilogoIva = new Map<number, { imp: number; iva: number }>();

  for (const r of righe ?? []) {
    if (r.tipo === 'NOTA') continue;
    const ivaPct = num(r.iva);
    const imp = num(r.quantita) * num(r.prezzo) * (1 - num(r.sconto) / 100);
    const ivaAmt = imp * (ivaPct / 100);
    imponibileEsatto += imp;
    ivaRigheEsatta += ivaAmt;
    lordoRighe += imp + ivaAmt;
    const prev = riepilogoIva.get(ivaPct) ?? { imp: 0, iva: 0 };
    riepilogoIva.set(ivaPct, { imp: prev.imp + imp, iva: prev.iva + ivaAmt });
  }

  const imponibile = round2(imponibileEsatto);
  const ivaRighe = round2(ivaRigheEsatta);

  const cassaAliq = num(fisc.cassaAliquota);
  const cassaImporto = cassaAliq ? round2(imponibile * cassaAliq / 100) : 0;
  const ivaCassa = cassaImporto ? round2(cassaImporto * num(fisc.cassaIva) / 100) : 0;
  const iva = round2(ivaRighe + ivaCassa);

  const ritAliq = num(fisc.ritenutaAliquota);
  const ritenutaBase = imponibile + (fisc.ritenutaSuCassa ? cassaImporto : 0);
  const ritenutaImporto = ritAliq ? round2(ritenutaBase * ritAliq / 100) : 0;

  const bolloImporto = fisc.bollo ? 2 : 0;
  const totale = round2(lordoRighe + cassaImporto + ivaCassa + bolloImporto);
  const nettoAPagare = round2(totale - ritenutaImporto);

  return {
    imponibile,
    ivaRighe,
    cassaImporto,
    ivaCassa,
    iva,
    ritenutaImporto,
    bolloImporto,
    totale,
    nettoAPagare,
    riepilogoIva,
  };
}

/**
 * Converte il valore digitato nel campo prezzo in prezzo unitario NETTO.
 * In modalità "lordo" (showNetto = false) scorpora l'IVA. Mai negativo.
 *
 * **Un prezzo scorporato non si arrotonda a 2 decimali.** 65,00 ivato al 22%
 * fa 53,278689 netti: arrotondarlo a 53,28 e poi rimoltiplicarlo per la
 * quantità riporta a 65,0016 l'uno — su 15 pezzi sono 2 centesimi, su una
 * fattura con due righe diventano 8, e chi l'ha scritta non capisce da dove
 * escono. Il netto resta quindi a 6 decimali (lo XML della fattura elettronica
 * ne ammette fino a 8); a video si continuano a mostrare 2 o 3 cifre.
 *
 * `decimali` vale solo quando è l'utente a digitare il NETTO: quello è il suo
 * numero e si rispetta com'è. Prima veniva applicato anche allo scorporo, e
 * DDT, preventivi, ordini e acquisti sbagliavano il totale mentre fatture e
 * note di credito — che non lo passano — lo azzeccavano: lo stesso gesto dava
 * due risultati diversi a seconda del documento.
 */
export function prezzoNettoDaInput(value: number, iva: number, showNetto: boolean, decimali?: number): number {
  if (!showNetto) {
    const scorporato = num(value) / (1 + num(iva) / 100);
    return Math.max(0, +scorporato.toFixed(6));
  }
  const raw = num(value);
  if (decimali == null) return Math.max(0, raw);
  const f = 10 ** decimali;
  return Math.max(0, Math.round(raw * f) / f);
}

/**
 * Valore da mostrare nel campo prezzo della riga.
 *
 * In modalità netta si stampava `riga.prezzo` grezzo: scorporando un prezzo
 * ivato il netto ha fino a 6 decimali e il campo mostrava "8,196721". In
 * modalità ivata `+(...).toFixed(2)` faceva cadere gli zeri finali ("143,3"
 * invece di "143,30"). Qui il valore è sempre arrotondato ai decimali del
 * documento e con gli zeri finali conservati.
 */
export function prezzoPerInput(riga: RigaDocumento, showNetto: boolean, decimali = 2): string {
  const lordo = num(riga.prezzo) * (1 + num(riga.iva) / 100);
  return (showNetto ? num(riga.prezzo) : lordo).toFixed(decimali);
}

/** Percentuale da leggere su un documento: "33.333333" diventa "33.33". */
export function percentualeBreve(sconto: unknown): string {
  return `${round2(num(sconto))}%`;
}

/** Importi del documento, con e senza IVA: ogni documento li calcola a modo suo. */
export type CalcoloImporti = (righe: RigaDocumento[]) => { ivato: number; netto: number };

export const importiRighe: CalcoloImporti = righe => ({
  ivato: totaleRighe(righe),
  netto: round2(imponibileRighe(righe)),
});

export interface RichiestaTotale {
  /** Cifra a cui portare il documento. */
  obiettivo: number;
  /** La cifra comprende l'IVA. */
  ivato: boolean;
  /** Cosa cambiare: i prezzi unitari o lo sconto. */
  modo: 'prezzo' | 'sconto';
}

export type EsitoTotale =
  | { righe: RigaDocumento[]; raggiunto: number; esatto: boolean }
  /** Perché non si può: niente quantità, niente prezzi da scontare, cifra oltre il pieno, sotto le spese fisse. */
  | { motivo: 'vuoto' | 'senzaPrezzi' | 'troppoAlto' | 'troppoBasso' };

const DECIMALI_MASSIMI = 8;
/** I totali arrivano già al centesimo: calcolati su prezzi ingranditi danno la proporzione esatta. */
const LENTE = 1e6;

/** Il documento con ogni riga trasformata; note e righe senza quantità restano com'erano. */
function conRighe(righe: RigaDocumento[], cambia: (r: RigaDocumento) => Partial<RigaDocumento>): RigaDocumento[] {
  return righe.map(r => (r.tipo === 'NOTA' || !num(r.quantita) ? r : { ...r, ...cambia(r) }));
}

function rigaPortata(r: RigaDocumento, k: number, decimali: number, { modo, ivato }: RichiestaTotale) {
  if (modo === 'sconto') {
    if (!num(r.prezzo)) return {};
    const sconto = 100 - (100 - num(r.sconto)) * k;
    return { sconto: Math.min(100, Math.max(0, +sconto.toFixed(decimali))) };
  }
  // Si arrotonda il prezzo che si legge (ivato o netto), così resta un prezzo pulito: 2,00 €.
  const conIva = 1 + num(r.iva) / 100;
  const letto = +(num(r.prezzo) * (ivato ? conIva : 1) * k).toFixed(decimali);
  return { prezzo: ivato ? +(letto / conIva).toFixed(DECIMALI_MASSIMI) : letto };
}

/**
 * "Porta il totale a…": cambia i prezzi o lo sconto di tutte le righe, in
 * proporzione, finché il documento arriva alla cifra voluta. Usa il minor numero
 * di decimali che ci riesce. Se nessuna riga ha un prezzo, la cifra si divide in
 * parti uguali fra i pezzi. Non modifica le righe ricevute.
 */
export function portaTotale(
  righe: RigaDocumento[],
  richiesta: RichiestaTotale,
  calcola: CalcoloImporti = importiRighe,
): EsitoTotale {
  const { modo, ivato } = richiesta;
  const obiettivo = round2(richiesta.obiettivo);
  const importo = (r: RigaDocumento[]) => round2(ivato ? calcola(r).ivato : calcola(r).netto);
  if (!righe.some(r => r.tipo !== 'NOTA' && num(r.quantita) > 0)) return { motivo: 'vuoto' };

  // Quel che non dipende dalle righe, come il bollo in fattura.
  const fisso = importo(conRighe(righe, () => ({ prezzo: 0 })));
  let base = righe;
  if (importo(base) - fisso <= 0) {
    if (modo === 'sconto') return { motivo: 'senzaPrezzi' };
    base = conRighe(righe, r => ({ prezzo: ivato ? 1 / (1 + num(r.iva) / 100) : 1, sconto: 0 }));
  }
  if (obiettivo <= fisso) return { motivo: 'troppoBasso' };

  const pieno = importo(conRighe(base, r => ({ prezzo: num(r.prezzo) * LENTE }))) - fisso;
  const k = (obiettivo - fisso) * LENTE / pieno;
  // Si può anche salire riducendo uno sconto che c'è già, ma non oltre il prezzo pieno.
  if (modo === 'sconto' && obiettivo > importo(conRighe(base, () => ({ sconto: 0 })))) return { motivo: 'troppoAlto' };

  let migliore = { righe: base, raggiunto: importo(base) };
  for (let decimali = 2; decimali <= DECIMALI_MASSIMI; decimali++) {
    const prova = conRighe(base, r => rigaPortata(r, k, decimali, richiesta));
    const raggiunto = importo(prova);
    if (raggiunto === obiettivo) return { righe: prova, raggiunto, esatto: true };
    if (Math.abs(raggiunto - obiettivo) < Math.abs(migliore.raggiunto - obiettivo)) migliore = { righe: prova, raggiunto };
  }
  return { ...migliore, esatto: false };
}
