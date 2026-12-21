import { Chart } from 'chart.js';

/**
 * Valore attuale di un token colore (`--primary`, `--danger`…). I grafici si
 * disegnano su canvas, che non capisce `var(--…)`: così seguono comunque il tema.
 */
export function coloreToken(nome: string): string {
  return getComputedStyle(document.body).getPropertyValue(nome).trim();
}

/** Scritte e griglia dei grafici secondo il tema: il grigio di serie sullo scuro non si legge. */
export function coloriGrafici(): void {
  Chart.defaults.color = coloreToken('--text-secondary');
  Chart.defaults.borderColor = coloreToken('--border');
}
