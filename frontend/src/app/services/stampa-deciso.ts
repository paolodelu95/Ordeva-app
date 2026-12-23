/**
 * Stile di stampa "Deciso": nome dell'azienda in evidenza, tabella a testata
 * piena e, sulle fatture, una cedola in fondo con tutto ciò che serve per pagare.
 * Funzioni di solo disegno: dati e configurazione li prepara PrintService.
 */
import type jsPDF from 'jspdf';

type RGB = [number, number, number];
export interface ParteStampa { lbl: string; name: string; lines: string[] }
export interface LogoStampa { src: string; fmt: string; w: number; h: number }

export interface TelaStampa {
  doc: jsPDF;
  /** Font e corpo, già scalati secondo le impostazioni. */
  F: (pt: number, style?: 'normal' | 'bold') => void;
  C: { accent: RGB; text: RGB; muted: RGB; headText: RGB; divider: RGB };
  sinistra: number;
  destra: number;
  scala: number;
}

/** Fine dell'area utile: sotto c'è il piè di pagina. */
export const FONDO = 280;
const ALTA_CEDOLA = 41;

const mescola = (a: RGB, b: RGB, quota: number): RGB => a.map((v, i) => Math.round(v * (1 - quota) + b[i] * quota)) as RGB;

/** "NOTA DI CREDITO" → "Nota di credito". Le sigle (DDT) restano come sono. */
export function frase(s: string): string {
  if (s !== s.toUpperCase() || (s.length <= 3 && !/[AEIOU]/.test(s))) return s;
  return s.charAt(0) + s.slice(1).toLowerCase();
}

export function testataDecisa(t: TelaStampa, azienda: string, titolo: string, sotto: string[], logo: LogoStampa | null, lato: 'left' | 'center' | 'right'): number {
  const { doc, F, C } = t;
  const y0 = 15;
  const aDestra = lato === 'right';
  const larghezza = t.destra - t.sinistra;

  F(13, 'bold');
  const larghezzaTitolo = Math.min(78, Math.max(doc.getTextWidth(titolo), 42));
  const righeTitolo = doc.splitTextToSize(titolo, larghezzaTitolo + 1) as string[];
  const xTitolo = aDestra ? t.sinistra : t.destra;
  const allineaTitolo = { align: (aDestra ? 'left' : 'right') as 'left' | 'right' };
  doc.setTextColor(...C.text);
  doc.text(righeTitolo, xTitolo, y0 + 4.5, allineaTitolo);
  let yTitolo = y0 + 4.5 + righeTitolo.length * 5.2 * t.scala;
  F(9.5); doc.setTextColor(...C.muted);
  for (const riga of sotto.filter(Boolean)) { doc.text(riga, xTitolo, yTitolo, allineaTitolo); yTitolo += 4.6 * t.scala; }

  let y = y0;
  let x = aDestra ? t.destra : t.sinistra;
  if (logo) {
    const xLogo = lato === 'center' ? t.sinistra + (larghezza - logo.w) / 2 : aDestra ? t.destra - logo.w : t.sinistra;
    try { doc.addImage(logo.src, logo.fmt, xLogo, y, logo.w, logo.h); } catch { /* logo illeggibile: si stampa senza */ }
    if (lato === 'center') y = Math.max(y + logo.h, yTitolo) + 3;
    else x += (aDestra ? -1 : 1) * (logo.w + 4);
  }
  const spazio = lato === 'center' ? larghezza : Math.max(40, larghezza - larghezzaTitolo - 8 - (logo ? logo.w + 4 : 0));
  // Il nome si riduce finché sta in due righe: non si taglia mai.
  let corpo = 20;
  let nome: string[];
  do { F(corpo, 'bold'); nome = doc.splitTextToSize(azienda, spazio) as string[]; corpo -= 1.5; } while (nome.length > 2 && corpo >= 9);
  const passo = (corpo + 1.5) * 0.375 * t.scala;
  doc.setTextColor(...C.accent);
  const altoNome = nome.length * passo;
  const yNome = y + Math.max(0, ((logo && lato !== 'center' ? logo.h : 0) - altoNome) / 2) + passo * 0.8;
  nome.forEach((r, i) => doc.text(r, x, yNome + i * passo, { align: aDestra ? 'right' : 'left' }));

  return Math.max(yTitolo, yNome + altoNome, logo && lato !== 'center' ? y + logo.h : 0) + 6;
}

export function partiDecise(t: TelaStampa, y: number, sin: ParteStampa, des: ParteStampa): number {
  const { doc, F, C } = t;
  const w = (t.destra - t.sinistra - 12) / 2;
  const k = t.scala;
  const disegna = (x: number, p: ParteStampa): number => {
    doc.setFillColor(...C.accent); doc.rect(x, y, w, 0.9, 'F');
    F(8.5, 'bold'); doc.setTextColor(...C.accent); doc.text(frase(p.lbl), x, y + 5.6);
    let yy = y + 11;
    F(10.5, 'bold'); doc.setTextColor(...C.text);
    for (const r of doc.splitTextToSize(p.name, w) as string[]) { doc.text(r, x, yy); yy += 4.8 * k; }
    F(8.8);
    p.lines.filter(Boolean).forEach((linea, i) => {
      doc.setTextColor(...(i === 0 ? C.text : C.muted));
      for (const r of doc.splitTextToSize(linea, w) as string[]) { doc.text(r, x, yy); yy += 4.3 * k; }
    });
    return yy;
  };
  return Math.max(disegna(t.sinistra, sin), disegna(t.sinistra + w + 12, des)) + 5;
}

export interface TotaliStampa {
  righe: [string, string][];
  finale: [string, string];
  /** Riepilogo per aliquota (vuoto = una sola aliquota): testata e righe. */
  aliquote: string[][];
}

export function totaliDecisi(t: TelaStampa, y: number, tot: TotaliStampa): number {
  const { doc, F, C } = t;
  const x = t.destra - 72;
  const passo = 5.8 * t.scala;
  const numeri = t.destra - 2;
  y += 5;
  let ys = y;
  const colonne = [t.sinistra, t.sinistra + 52, t.sinistra + 84];
  tot.aliquote.forEach((r, i) => {
    F(i ? 9 : 8.2); doc.setTextColor(...(i ? C.text : C.muted));
    r.forEach((v, j) => doc.text(v, colonne[j], ys, { align: j ? 'right' : 'left' }));
    ys += i ? 5 * t.scala : 5.4 * t.scala;
  });
  let yd = y;
  F(9.2); doc.setTextColor(...C.text);
  for (const [l, v] of tot.righe) { doc.text(l, x, yd); doc.text(v, numeri, yd, { align: 'right' }); yd += passo; }
  doc.setDrawColor(...C.accent); doc.setLineWidth(0.35); doc.line(x, yd - 2.6, t.destra, yd - 2.6);
  yd += 3;
  F(12, 'bold'); doc.setTextColor(...C.accent);
  doc.text(frase(tot.finale[0]), x, yd); doc.text(tot.finale[1], numeri, yd, { align: 'right' });
  return Math.max(ys, yd) + 8;
}

/** Quanto spazio prende il blocco totali: serve a non spezzarlo fra due pagine. */
export const altezzaTotali = (tot: TotaliStampa, scala: number): number =>
  Math.max(tot.aliquote.length * 5.4, tot.righe.length * 5.8 + 6) * scala + 9;

export function notaDecisa(t: TelaStampa, y: number, titolo: string, righe: string[]): number {
  const { doc, F, C } = t;
  F(8.8, 'bold'); doc.setTextColor(...C.accent); doc.text(frase(titolo), t.sinistra, y);
  y += 4.8;
  F(8.8); doc.setTextColor(...C.text);
  for (const r of righe) {
    if (y > FONDO) { doc.addPage(); y = t.sinistra + 4; F(8.8); doc.setTextColor(...C.text); }
    doc.text(r, t.sinistra, y); y += 4.4 * t.scala;
  }
  return y + 4;
}

export interface CedolaStampa {
  titolo: string;
  /** Etichetta, valore e, se il primo non ci sta, un valore più corto. */
  voci: [string, string, string?][];
  importo: [string, string];
  scadenza: [string, string] | null;
}

/** In fondo all'ultima pagina; se il testo arriva fin lì, in cima a una pagina nuova. */
export function cedola(t: TelaStampa, y: number, c: CedolaStampa): void {
  const { doc, F, C } = t;
  const nuovaPagina = y > FONDO - ALTA_CEDOLA;
  if (nuovaPagina) doc.addPage();
  const top = nuovaPagina ? 15 : FONDO - ALTA_CEDOLA;
  const larga = t.destra - t.sinistra;
  const taglio = t.destra - Math.min(64, larga * 0.36);
  const tenue = mescola(C.accent, C.headText, 0.72);
  doc.setFillColor(...C.accent); doc.roundedRect(t.sinistra, top, larga, ALTA_CEDOLA, 2.4, 2.4, 'F');
  doc.setDrawColor(...mescola(C.accent, C.headText, 0.5)); doc.setLineWidth(0.35);
  doc.setLineDashPattern([1.2, 1.2], 0); doc.line(taglio, top, taglio, top + ALTA_CEDOLA); doc.setLineDashPattern([], 0);

  const x = t.sinistra + 7;
  F(12, 'bold'); doc.setTextColor(...C.headText); doc.text(c.titolo, x, top + 9.5);
  let yy = top + 17;
  const spazio = taglio - x - 27;
  const voci = c.voci.map(([l, pieno, corto]) => {
    F(9, 'bold');
    let v = pieno;
    if (corto && doc.getTextWidth(v) > spazio) v = corto;
    // Dati che servono a pagare: si stringe il carattere e poi si va a capo, mai tagliati.
    const corpo = Math.max(7, Math.min(9, 9 * spazio / doc.getTextWidth(v)));
    F(corpo, 'bold');
    return { l, corpo, righe: (doc.splitTextToSize(v, spazio + 0.5) as string[]).slice(0, 3) };
  });
  const passo = Math.min(5.4, 22 / Math.max(1, voci.reduce((n, v) => n + v.righe.length, 0)));
  for (const { l, corpo, righe } of voci) {
    F(9); doc.setTextColor(...tenue); doc.text(l, x, yy);
    F(corpo, 'bold'); doc.setTextColor(...C.headText);
    for (const r of righe) { doc.text(r, x + 25, yy); yy += passo; }
  }

  const xd = taglio + 7;
  F(9); doc.setTextColor(...tenue); doc.text(c.importo[0], xd, top + 9.5);
  F(19, 'bold'); doc.setTextColor(...C.headText);
  const largo = doc.getTextWidth(c.importo[1]);
  const max = t.destra - xd - 5;
  if (largo > max) F(19 * max / largo, 'bold');
  doc.text(c.importo[1], xd, top + 18);
  if (!c.scadenza) return;
  F(9); doc.setTextColor(...tenue); doc.text(c.scadenza[0], xd, top + 26.5);
  F(11.5, 'bold'); doc.setTextColor(...C.headText); doc.text(c.scadenza[1], xd, top + 32.5);
}
