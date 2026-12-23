import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { fmtEuro } from '../../utils/format';
import { Testo, VoceDaSistemare } from '../../utils/da-sistemare';

/** Elenco "Da sistemare": una riga per cosa, un'azione per riga. */
@Component({
  selector: 'app-da-sistemare',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, TPipe],
  template: `
    @for (v of voci(); track v.id) {
      <a class="riga" [class.urgente]="v.urgente" [routerLink]="[v.link]" [queryParams]="v.queryParams" [state]="v.state">
        <span class="quante">
          @if (v.n !== null) { {{ v.n }} } @else { <mat-icon aria-hidden="true">cloud_off</mat-icon> }
        </span>
        <span class="testo">
          <span class="titolo">{{ testo(v.titolo) }}</span>
          @if (v.dettaglio; as d) { <span class="dettaglio">{{ testo(d) }}</span> }
        </span>
        <span class="importo">{{ v.importo ? euro(v.importo) : '' }}</span>
        <span class="azione">{{ v.azione | t }}</span>
      </a>
    } @empty {
      <p class="vuoto">{{ (datiMancanti() ? 'comune.erroreCaricamento.titolo' : 'dashboard.voce.vuoto') | t }}</p>
    }
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .riga {
      display: grid; grid-template-columns: 54px minmax(0, 1fr) auto 128px; column-gap: 12px; align-items: center;
      min-height: 68px; padding: 10px 14px; margin: 0 -14px;
      color: var(--text-primary); text-decoration: none; border-radius: 10px; position: relative;
    }
    .riga::after { content: ''; position: absolute; inset: auto 14px 0; border-bottom: 1px solid var(--border); }
    .riga:hover { background: var(--bg-subtle); text-decoration: none; }
    .riga:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
    .quante { font-size: 24px; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1; }
    .testo { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .titolo { font-size: 14px; font-weight: 600; }
    .dettaglio { font-size: 13px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .importo { font-size: 14px; font-weight: 500; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .azione {
      justify-self: end; padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; white-space: nowrap;
      background: var(--primary-soft); color: var(--primary);
    }
    .riga:hover .azione { background: var(--primary-soft-hover); }
    .urgente { background: var(--danger-soft); margin-bottom: 4px; }
    .urgente::after, .riga:last-of-type::after { content: none; }
    .urgente:hover { background: color-mix(in srgb, var(--danger-on) 6%, var(--danger-soft)); }
    .urgente .quante, .urgente .importo, .urgente .dettaglio { color: var(--danger-on); }
    .urgente .importo { font-weight: 600; }
    /* Il fondo della pagina come testo: bianco su rosso scuro, scuro su rosso chiaro. */
    .urgente .azione, .urgente:hover .azione { background: var(--danger-on); color: var(--bg-surface); }
    .vuoto { margin: 0; padding: 14px 0 6px; font-size: 14px; color: var(--text-secondary); max-width: 60ch; }

    @container (max-width: 560px) {
      .riga { grid-template-columns: 40px minmax(0, 1fr) auto; column-gap: 10px; }
      .quante { font-size: 20px; }
      .importo { grid-column: 2; grid-row: 2; text-align: left; }
      .azione { grid-column: 3; grid-row: 1 / span 2; }
      .dettaglio { white-space: normal; }
    }
    :host-context(html.density-compact) .riga { min-height: 58px; padding-block: 7px; }
  `,
})
export class DaSistemareComponent {
  private i18n = inject(I18nService);
  readonly voci = input.required<VoceDaSistemare[]>();
  /** Qualche lettura è fallita: l'elenco vuoto non vuol dire "tutto a posto". */
  readonly datiMancanti = input(false);

  testo(x: Testo | string): string {
    if (typeof x === 'string') return x;
    return x.n === undefined ? this.i18n.t(x.chiave, x.params) : this.i18n.tn(x.chiave, x.n, x.params);
  }
  euro(n: number): string { return fmtEuro(n, this.i18n.lang()); }
}
