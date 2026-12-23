import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { fmtEuro, localeForLang } from '../../utils/format';
import { lineaPrevisione } from '../../utils/da-sistemare';

/**
 * Soldi in arrivo e in uscita. "Differenza", mai "saldo": sono incassi meno
 * pagamenti attesi, il conto in banca Ordeva non lo conosce.
 */
@Component({
  selector: 'app-soldi',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TPipe],
  template: `
    <div class="testa">
      <h2 class="dash-h2">{{ 'dashboard.soldi.titolo' | t }}</h2>
      <a routerLink="/scadenzario" class="dash-link">{{ 'nav.scadenzario' | t }}</a>
    </div>
    <div class="voce"><span>{{ 'dashboard.kpi.daIncassare' | t }}</span><b>{{ euro(daIncassare()) }}</b></div>
    <div class="barra entra" [style.width.%]="quota(daIncassare())"></div>
    <div class="voce"><span>{{ 'dashboard.kpi.daPagare' | t }}</span><b>{{ euro(daPagare()) }}</b></div>
    <div class="barra esce" [style.width.%]="quota(daPagare())"></div>
    <div class="voce"><span>{{ 'dashboard.soldi.differenza' | t }}</span><b>{{ conSegno(differenza()) }}</b></div>
    @if (linea(); as l) {
      <div class="linea" role="img" [attr.aria-label]="descrizione()">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2="100" [attr.y1]="l.zero" [attr.y2]="l.zero" />
          <path [attr.d]="l.d" />
        </svg>
        @if (l.minimo; as m) { <i [style.left.%]="m.x" [style.top.%]="m.y"></i> }
      </div>
      @if (minimo(); as testo) { <p class="minimo">{{ testo }}</p> }
    } @else if (differenza() !== null) {
      <p class="nulla">{{ 'dashboard.forecast.emptyMessage' | t }}</p>
    }
  `,
  styles: `
    :host { display: block; }
    .testa { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
    .voce { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 14px; color: var(--text-primary); }
    .voce b { font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .barra { height: 10px; border-radius: 3px; margin: 5px 0 14px; }
    .entra { background: var(--primary); }
    .esce { background: color-mix(in srgb, var(--text-secondary) 55%, var(--bg-surface)); }
    .linea { position: relative; height: 84px; margin: 12px 0 10px; }
    svg { width: 100%; height: 100%; display: block; overflow: visible; }
    line { stroke: var(--border-strong); stroke-width: 1; vector-effect: non-scaling-stroke; }
    path { fill: none; stroke: var(--primary); stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
    i { position: absolute; width: 9px; height: 9px; margin: -4.5px; border-radius: 50%; background: var(--danger-on); }
    .minimo { margin: 0; font-size: 13px; font-weight: 600; color: var(--danger-on); }
    .nulla { margin: 4px 0 0; font-size: 13px; color: var(--text-secondary); }
  `,
  styleUrl: './dashboard-comune.scss',
})
export class SoldiComponent {
  private i18n = inject(I18nService);
  /** null = lettura fallita: si scrive "—", non zero. */
  readonly daIncassare = input.required<number | null>();
  readonly daPagare = input.required<number | null>();
  readonly differenza = input.required<number | null>();
  readonly previsione = input.required<{ date: string; cumulativo: number }[]>();
  readonly oggi = input.required<string>();

  readonly linea = computed(() => lineaPrevisione(this.previsione(), this.oggi(), 60));

  euro(n: number | null): string { return n === null ? '—' : fmtEuro(n, this.i18n.lang(), 0); }
  conSegno(n: number | null): string { return n === null ? '—' : (n > 0 ? '+' : '') + this.euro(n); }
  quota(n: number | null): number {
    const max = Math.max(this.daIncassare() ?? 0, this.daPagare() ?? 0);
    return max > 0 ? Math.max(0, (n ?? 0) / max * 100) : 0;
  }
  minimo(): string {
    const m = this.linea()?.minimo;
    if (!m) return '';
    const data = new Date(`${m.data}T12:00:00`).toLocaleDateString(localeForLang(this.i18n.lang()), { day: 'numeric', month: 'long' });
    return this.i18n.t('dashboard.soldi.minimo', { data, importo: this.euro(m.valore) });
  }
  descrizione(): string {
    return [`${this.i18n.t('dashboard.soldi.differenza')}: ${this.conSegno(this.differenza())}`, this.minimo()].filter(Boolean).join('. ');
  }
}
