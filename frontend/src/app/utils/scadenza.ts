/** Quanto serve di un tipo di pagamento per ricavarne la scadenza. */
export interface TerminiPagamento { giorniScadenza?: number | null; fineMese?: boolean | null }

/**
 * Scadenza `yyyy-MM-dd`: emissione + giorni e, se "fine mese", l'ultimo giorno
 * di quel mese. Stessa regola del file FatturaPA (`xml.rs::calc_scadenza`):
 * la data stampata e quella trasmessa allo SDI devono coincidere.
 */
export function calcolaScadenza(emissione: string | null | undefined, termini: TerminiPagamento | null | undefined): string | null {
  const [y, m, g] = (emissione ?? '').slice(0, 10).split('-').map(Number);
  if (!termini || !y || !m || !g) return null;
  const d = new Date(y, m - 1, g + (termini.giorniScadenza || 0));
  const fine = termini.fineMese ? new Date(d.getFullYear(), d.getMonth() + 1, 0) : d;
  const due = (n: number) => String(n).padStart(2, '0');
  return `${fine.getFullYear()}-${due(fine.getMonth() + 1)}-${due(fine.getDate())}`;
}

/** Pagamento che il cliente fa da sé verso l'IBAN: per RiBa, addebiti, contanti e carte l'IBAN non serve. */
export function pagaConBonifico(nome: string | null | undefined): boolean {
  return !/contant|cass|assegno|riba|ri\.ba|ricevuta bancaria|\brid\b|sdd|domicil|\bpos\b|carta|bancomat|satispay|paypal/i.test(nome ?? '');
}
