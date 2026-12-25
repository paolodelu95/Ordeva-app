import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CostiService } from '../../services/costi.service';
import { I18nService } from '../../services/i18n.service';
import { num } from '../../utils/doc-calc';
import { fmtImporto } from '../../utils/format';
import { esitoGuadagno } from '../../utils/guadagno';

/**
 * Triangolo rosso accanto al prezzo quando la riga si vende sotto il costo
 * d'acquisto o senza guadagno. Il perché compare passandoci sopra, o toccandolo
 * su tablet. Non blocca nulla e non si stampa.
 */
@Component({
  selector: 'app-avviso-guadagno',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  template: `
    @if (messaggio(); as m) {
      <mat-icon role="img" [attr.aria-label]="m" [matTooltip]="m" #t="matTooltip" (click)="t.show()">warning</mat-icon>
    }`,
  styles: [`
    :host { display: contents; }
    mat-icon { flex: none; width: 18px; height: 18px; font-size: 18px; color: var(--danger-on); cursor: help; vertical-align: middle; align-self: center; }
  `],
})
export class AvvisoGuadagnoComponent {
  private costi = inject(CostiService);
  private i18n = inject(I18nService);

  prodottoId = input<number | null | undefined>();
  /** Prezzo unitario senza IVA, prima dello sconto. */
  prezzo = input<number | null | undefined>(0);
  sconto = input<number | null | undefined>(0);
  /** Falso dove non si vende: ordini e resi a fornitore. */
  attivo = input(true);

  messaggio = computed(() => {
    if (!this.attivo()) return null;
    const costo = this.costi.costo(this.prodottoId());
    const netto = num(this.prezzo()) * (1 - num(this.sconto()) / 100);
    const esito = esitoGuadagno(costo, netto);
    if (!esito || costo == null) return null;
    const lang = this.i18n.lang();
    // Sotto il centesimo di differenza due cifre direbbero "2,50 contro 2,50".
    const cifre = Math.abs(costo - netto) < 0.01 && esito === 'perdita' ? 4 : 2;
    const soldi = (n: number) => fmtImporto(n, lang, cifre);
    return this.i18n.t(`guadagno.${esito}`, { costo: soldi(costo), prezzo: soldi(netto), perdita: soldi(costo - netto) });
  });
}
