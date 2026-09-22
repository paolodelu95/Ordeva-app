import { RigaDocumento } from '../models';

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
    const base = num(r.quantita) * num(r.prezzo) * (1 - num(r.sconto) / 100);
    return s + base * (1 + num(r.iva) / 100);
  }, 0);
  return Math.round(esatto * 100) / 100;
}

/** Imponibile del documento: somma delle righe al netto degli sconti. */
export function imponibileRighe(righe: RigaDocumento[]): number {
  return (righe ?? []).reduce(
    (s, r) => s + num(r.quantita) * num(r.prezzo) * (1 - num(r.sconto) / 100),
    0,
  );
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
