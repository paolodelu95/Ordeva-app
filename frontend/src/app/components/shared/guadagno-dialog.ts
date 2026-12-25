import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TPipe } from '../../pipes/t.pipe';
import { I18nService } from '../../services/i18n.service';
import { fmtImporto } from '../../utils/format';
import { cifreGuadagno, RigaSenzaGuadagno } from '../../utils/guadagno';

export interface SceltaGuadagno {
  continua: boolean;
  /** Ha spuntato "Non avvisarmi più". */
  spegni: boolean;
}

/**
 * Prima di salvare o stampare: quali righe si vendono al costo o sotto.
 * Il fuoco parte da "Torna al documento": l'avviso serve a fermare una svista,
 * e un Invio di troppo non deve scavalcarlo. Esc equivale a tornare indietro.
 */
@Component({
  selector: 'app-guadagno-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatDialogModule, MatIconModule, TPipe],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon is-danger"><mat-icon>warning</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ 'guadagno.avviso.titolo' | t }}</span>
        <span class="dialog-hero-sub">{{ 'guadagno.avviso.intro' | t }}</span>
      </div>
    </div>
    <mat-dialog-content>
      <table>
        <thead><tr>
          <th>{{ 'guadagno.avviso.prodotto' | t }}</th><th class="r">{{ 'guadagno.avviso.costo' | t }}</th>
          <th class="r">{{ 'guadagno.avviso.prezzo' | t }}</th><th class="r">{{ 'guadagno.avviso.guadagno' | t }}</th>
        </tr></thead>
        <tbody>
          @for (r of righe; track $index) {
            <tr><td>{{ r.descrizione }}</td><td class="r">{{ r.costo }}</td><td class="r">{{ r.prezzo }}</td><td class="r meno">{{ r.guadagno }}</td></tr>
          }
        </tbody>
      </table>
      <mat-checkbox [ngModel]="spegni()" (ngModelChange)="spegni.set($event)">{{ 'guadagno.avviso.nonPiu' | t }}</mat-checkbox>
      @if (spegni()) { <p class="dove">{{ 'guadagno.avviso.dove' | t }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" cdkFocusInitial (click)="chiudi(false)">{{ 'guadagno.avviso.torna' | t }}</button>
      <button mat-flat-button type="button" (click)="chiudi(true)">{{ 'guadagno.avviso.continua' | t }}</button>
    </mat-dialog-actions>`,
  styles: [`
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 10px; }
    th { padding: 6px 8px; text-align: left; font-size: 12px; font-weight: 600; color: var(--text-secondary); border-bottom: 1px solid var(--border); }
    td { padding: 8px; color: var(--text-primary); border-bottom: 1px solid var(--border-subtle); }
    .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .meno { font-weight: 600; color: var(--danger-on); }
    .dove { margin: 0 0 0 40px; font-size: 12px; color: var(--text-secondary); }
  `],
})
export class GuadagnoDialogComponent {
  private ref = inject<MatDialogRef<GuadagnoDialogComponent, SceltaGuadagno>>(MatDialogRef);
  private lang = inject(I18nService).lang();

  readonly spegni = signal(false);
  readonly righe = inject<RigaSenzaGuadagno[]>(MAT_DIALOG_DATA).map(({ descrizione, costo, netto, esito }) => {
    const soldi = (n: number) => `${fmtImporto(n, this.lang, cifreGuadagno(costo, netto, esito))} €`;
    return { descrizione, costo: soldi(costo), prezzo: soldi(netto), guadagno: soldi(esito === 'nullo' ? 0 : netto - costo) };
  });

  chiudi(continua: boolean) { this.ref.close({ continua, spegni: this.spegni() }); }
}
