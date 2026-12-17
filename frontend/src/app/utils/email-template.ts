/**
 * Sostituisce i segnaposto `{{chiave}}` in un template email o WhatsApp.
 * I segnaposto sconosciuti o vuoti vengono lasciati puliti (stringa vuota).
 */
export const EMAIL_TEMPLATE_PLACEHOLDERS = [
  '{{cliente}}',
  '{{numero}}',
  '{{data}}',
  '{{totale}}',
  '{{scadenza}}',
  '{{residuo}}',
  '{{azienda}}',
] as const;

export type EmailTemplateTipo =
  | 'fattura'
  | 'preventivo'
  | 'ddt'
  | 'ordine'
  | 'nota_credito'
  | 'sollecito';

export function renderEmailTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    const v = vars[key];
    return v == null ? '' : String(v);
  });
}
