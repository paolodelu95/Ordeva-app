/**
 * Helper di formattazione coerenti per importi e date costruiti da codice TypeScript
 * (messaggi di conferma, snackbar, tooltip Chart.js) dove i pipe Angular del template
 * non sono utilizzabili. Usa `Intl` nativo così rispetta la lingua attiva senza
 * dipendere da bundle di locale aggiuntivi.
 */

const LOCALE_BY_LANG: Record<string, string> = {
  it: 'it-IT',
  en: 'en-US',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
};

export function localeForLang(lang?: string | null): string {
  return (lang && LOCALE_BY_LANG[lang]) || 'it-IT';
}

/** Formatta un numero con 2 decimali nella locale attiva, senza simbolo valuta (es. "1.234,50").
 *  Utile quando il template i18n contiene già il simbolo "€". */
export function fmtImporto(value: number, lang?: string | null, decimals = 2): string {
  const n = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(localeForLang(lang), {
    // `it` raggruppa solo da cinque cifre in su: senza, "6110,30" accanto a "18.420,50".
    useGrouping: true,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/** Formatta un importo in Euro nella locale attiva (es. "1.234,50 €" o "1.235 €"). */
export function fmtEuro(value: number, lang?: string | null, decimals = 2): string {
  const n = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(localeForLang(lang), {
    style: 'currency',
    currency: 'EUR',
    // `it` raggruppa solo da cinque cifre in su: senza, "6110,30" accanto a "18.420,50".
    useGrouping: true,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/** Formatta una data/ora (ISO o timestamp) nella locale attiva in formato compatto. */
export function fmtDataOra(
  input: string | number | Date | null | undefined,
  lang?: string | null,
  shortYear = false,
): string {
  if (input == null || input === '') return '';
  let d: Date;
  if (input instanceof Date) {
    d = input;
  } else if (typeof input === 'number') {
    d = new Date(input);
  } else {
    // Timestamp SQLite "YYYY-MM-DD HH:MM:SS" (senza T/Z) → interpretato come UTC
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(input)
      ? input.replace(' ', 'T') + 'Z'
      : input;
    d = new Date(normalized);
  }
  if (Number.isNaN(d.getTime())) return String(input);
  return d.toLocaleString(localeForLang(lang), {
    day: '2-digit',
    month: '2-digit',
    year: shortYear ? '2-digit' : 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
