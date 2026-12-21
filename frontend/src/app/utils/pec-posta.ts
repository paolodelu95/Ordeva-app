/**
 * Logica pura della casella PEC (nessuna dipendenza Angular, testabile con
 * `node --test`): indirizzi, oggetti di risposta/inoltro, citazioni, limiti di
 * invio e il documento isolato in cui si mostra l'HTML della posta.
 */

/** Limiti del server (`POST /api/pec/invia`), ripetuti qui per bloccare prima. */
/** La PEC accetta 30 MB a messaggio già codificato: in base64 un file pesa il 37% in più. */
export const PEC_MAX_BYTES = 21 * 1024 * 1024;
export const PEC_MAX_ALLEGATI = 30;
export const PEC_MAX_DESTINATARI = 50;

const EMAIL_RE = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/;

/** Controllo di base: un indirizzo plausibile, senza nome né spazi. */
export function emailValida(s: string): boolean {
  return EMAIL_RE.test(s.trim());
}

/** "Mario Rossi <mario@x.it>" → "mario@x.it"; un indirizzo nudo resta com'è (minuscolo). */
export function estraiIndirizzo(s: string): string {
  const m = /<([^<>]+)>\s*$/.exec(s ?? '');
  return (m ? m[1] : s ?? '').trim().toLowerCase();
}

/** Testo incollato ("a@x.it, b@y.it; c@z.it") → indirizzi non vuoti. */
export function dividiIndirizzi(testo: string): string[] {
  return (testo ?? '')
    .split(/[,;\s]+/)
    .map((s) => estraiIndirizzo(s))
    .filter((s) => s.length > 0);
}

/** Elenco senza doppioni (confronto senza maiuscole), nell'ordine d'arrivo. */
export function senzaDoppioni(indirizzi: readonly string[], esclusi: readonly string[] = []): string[] {
  const visti = new Set(esclusi.map((e) => estraiIndirizzo(e)).filter(Boolean));
  const out: string[] = [];
  for (const raw of indirizzi) {
    const a = estraiIndirizzo(raw);
    if (!a || visti.has(a)) continue;
    visti.add(a);
    out.push(a);
  }
  return out;
}

/** Oggetto per la risposta: "Re: " una volta sola (anche se c'era già "R:" o "RE:"). */
export function oggettoRisposta(oggetto: string): string {
  const o = (oggetto ?? '').trim();
  return /^(re|r)\s*:/i.test(o) ? o : `Re: ${o}`.trim();
}

/** Oggetto per l'inoltro: "I: " una volta sola (anche se c'era "Fwd:" o "Fw:"). */
export function oggettoInoltro(oggetto: string): string {
  const o = (oggetto ?? '').trim();
  return /^(i|fw|fwd|inoltro)\s*:/i.test(o) ? o : `I: ${o}`.trim();
}

/** Ogni riga preceduta da "> " (una riga vuota diventa ">"). */
export function citaTesto(testo: string): string {
  return (testo ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((r) => (r ? `> ${r}` : '>'))
    .join('\n');
}

export interface DestinatariOriginale {
  daIndirizzo: string;
  da: string;
  a: readonly string[];
  cc: readonly string[];
}

/**
 * "Rispondi a tutti": il mittente in A, tutti gli altri (A + Cc dell'originale)
 * in Cc, tolti il nostro indirizzo e i doppioni.
 */
export function destinatariRispondiTutti(m: DestinatariOriginale, mio: string): { a: string[]; cc: string[] } {
  const a = senzaDoppioni([m.daIndirizzo || m.da], [mio]);
  const cc = senzaDoppioni([...m.a, ...m.cc], [mio, ...a]);
  return { a, cc };
}

/** Byte effettivi di un contenuto base64 (senza intestazione `data:`). */
export function byteDaBase64(b64: string): number {
  const s = (b64 ?? '').replace(/\s/g, '');
  if (!s) return 0;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.floor((s.length * 3) / 4) - pad;
}

/** "980 B", "12 KB", "1,4 MB" nella lingua indicata (locale Intl). */
export function formatDimensione(byte: number, locale = 'it-IT'): string {
  const n = Number.isFinite(byte) && byte > 0 ? byte : 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  const mb = n / (1024 * 1024);
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(mb)} MB`;
}

export interface Mailto {
  a: string[];
  cc: string[];
  oggetto: string;
  testo: string;
}

/** `mailto:a@x.it?subject=…&cc=…&body=…` → campi del messaggio (null se non è un mailto). */
export function leggiMailto(url: string): Mailto | null {
  if (!/^mailto:/i.test(url ?? '')) return null;
  const resto = url.slice(7);
  const q = resto.indexOf('?');
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s;
    }
  };
  const a = dividiIndirizzi(dec(q >= 0 ? resto.slice(0, q) : resto));
  const out: Mailto = { a, cc: [], oggetto: '', testo: '' };
  if (q < 0) return out;
  for (const coppia of resto.slice(q + 1).split('&')) {
    const [k, v = ''] = coppia.split('=');
    const chiave = (k ?? '').toLowerCase();
    if (chiave === 'to') out.a = senzaDoppioni([...out.a, ...dividiIndirizzi(dec(v))]);
    else if (chiave === 'cc') out.cc = senzaDoppioni([...out.cc, ...dividiIndirizzi(dec(v))]);
    else if (chiave === 'subject') out.oggetto = dec(v);
    else if (chiave === 'body') out.testo = dec(v);
  }
  return out;
}

/** Stile minimo del corpo: la posta HTML presume fondo bianco, come in ogni client. */
const STILE_CORPO =
  'html,body{margin:0;background:#fff;color:#1f2933}' +
  'body{padding:16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-wrap:anywhere}' +
  'img{max-width:100%;height:auto}pre{white-space:pre-wrap}a{color:#0b63c5}' +
  'blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #d0d7de;color:#57606a}';

/**
 * Prefisso del documento isolato: CSP che blocca tutto tranne stili inline e
 * immagini/font incorporati: quelle esterne direbbero al mittente che la si è aperta.
 */
export function intestazioneSrcdoc(): string {
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";
  return (
    '<!doctype html><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<style>${STILE_CORPO}</style>`
  );
}

/** Documento completo per `srcdoc`: l'intestazione sicura PRIMA di qualsiasi contenuto della mail. */
export function costruisciSrcdoc(htmlMail: string): string {
  return intestazioneSrcdoc() + (htmlMail ?? '');
}
