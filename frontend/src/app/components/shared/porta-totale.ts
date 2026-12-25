import { Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule, formatCurrency } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AvvisoGuadagnoComponent } from './avviso-guadagno';
import { RigaDocumento } from '../../models';
import { TPipe } from '../../pipes/t.pipe';
import { I18nService } from '../../services/i18n.service';
import { CalcoloImporti, RichiestaTotale, importiRighe, num, percentualeBreve, portaTotale } from '../../utils/doc-calc';

interface DatiPortaTotale {
  righe: RigaDocumento[];
  calcola: CalcoloImporti;
  ivato: boolean;
  vendita: boolean;
}
interface RisultatoPortaTotale { righe: RigaDocumento[]; raggiunto: number }

const euro = (n: number) => formatCurrency(n, 'it', '€', 'EUR', '1.2-2');
/** Un prezzo che non sta in due decimali si mostra con quelli che servono, fino a quattro. */
const euroPreciso = (n: number) => formatCurrency(n, 'it', '€', 'EUR', '1.2-4');

/** "Porta il totale a…": la cifra, cosa cambiare e l'anteprima riga per riga. */
@Component({
  selector: 'app-porta-totale-dialog',
  imports: [AvvisoGuadagnoComponent, CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatRadioModule, TPipe],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon"><mat-icon>price_change</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ 'portaTotale.titolo' | t }}</span>
        <span class="dialog-hero-sub">{{ 'portaTotale.adesso' | t: { ivato: adesso.ivato, netto: adesso.netto } }}</span>
      </div>
    </div>
    <mat-dialog-content>
      <form class="pt-corpo" id="portaTotale" (ngSubmit)="applica()">
        <div class="pt-cifra">
          <mat-form-field>
            <mat-label>{{ 'portaTotale.cifra' | t }}</mat-label>
            <span matTextPrefix>€&nbsp;</span>
            <input matInput type="number" name="cifra" min="0.01" step="0.01" cdkFocusInitial [(ngModel)]="cifra">
          </mat-form-field>
          <mat-button-toggle-group name="ivato" [(ngModel)]="ivato" [hideSingleSelectionIndicator]="true">
            <mat-button-toggle [value]="true">{{ 'portaTotale.ivaInclusa' | t }}</mat-button-toggle>
            <mat-button-toggle [value]="false">{{ 'portaTotale.senzaIva' | t }}</mat-button-toggle>
          </mat-button-toggle-group>
        </div>

        <mat-radio-group class="pt-modi" name="modo" [(ngModel)]="modo" [attr.aria-label]="'portaTotale.come' | t">
          <mat-radio-button value="prezzo">{{ 'portaTotale.modo.prezzo' | t }}
            <span class="pt-aiuto">{{ 'portaTotale.modo.prezzoAiuto' | t }}</span></mat-radio-button>
          <mat-radio-button value="sconto">{{ 'portaTotale.modo.sconto' | t }}
            <span class="pt-aiuto">{{ 'portaTotale.modo.scontoAiuto' | t }}</span></mat-radio-button>
        </mat-radio-group>

        <div aria-live="polite">
          @if (motivo(); as m) {
            <p class="pt-avviso">{{ 'portaTotale.motivo.' + m | t }}</p>
          } @else if (riuscito(); as e) {
            <ul class="pt-righe">
              @for (r of cambiate(); track $index) {
                <li><span class="pt-nome">{{ r.nome }}</span><span class="pt-prima">{{ r.prima }}</span>
                  <app-avviso-guadagno [prodottoId]="r.riga.prodottoId" [prezzo]="r.riga.prezzo" [sconto]="r.riga.sconto" [attivo]="vendita" /><strong>{{ r.dopo }}</strong></li>
              }
            </ul>
            @if (!e.esatto) { <p class="pt-avviso">{{ 'portaTotale.nonEsatto' | t: { importo: euro(e.raggiunto) } }}</p> }
          }
        </div>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'fatture.dialog.annulla' | t }}</button>
      <button mat-flat-button type="submit" form="portaTotale" [disabled]="!riuscito()">
        {{ riuscito() ? ('portaTotale.applicaA' | t: { importo: euro(riuscito()!.raggiunto) }) : ('portaTotale.applica' | t) }}
      </button>
    </mat-dialog-actions>`,
  styles: [`
    .pt-corpo { display: flex; flex-direction: column; gap: 18px; padding-top: 8px; }
    .pt-cifra { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
    .pt-cifra mat-form-field { flex: 1 1 180px; }
    .pt-modi { display: flex; flex-direction: column; gap: 6px; }
    .pt-aiuto { display: block; font-size: 12.5px; color: var(--text-secondary); }
    .pt-righe { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow-y: auto; border-top: 1px solid var(--border); font-size: 13.5px; }
    .pt-righe li { display: flex; align-items: baseline; gap: 14px; padding: 8px 2px; border-bottom: 1px solid var(--border-subtle); font-variant-numeric: tabular-nums; }
    .pt-nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pt-prima { color: var(--text-tertiary); text-decoration: line-through; }
    .pt-avviso { margin: 0; padding: 10px 12px; border-radius: var(--radius-sm); font-size: 13px; background: var(--warning-soft); color: var(--warning-on); }
  `],
})
export class PortaTotaleDialogComponent {
  private rif = inject<MatDialogRef<PortaTotaleDialogComponent, RisultatoPortaTotale>>(MatDialogRef);
  private dati = inject<DatiPortaTotale>(MAT_DIALOG_DATA);
  readonly euro = euro;
  readonly vendita = this.dati.vendita;

  cifra = signal<number | null>(null);
  ivato = signal(this.dati.ivato);
  modo = signal<RichiestaTotale['modo']>('prezzo');

  readonly adesso = (() => {
    const { ivato, netto } = this.dati.calcola(this.dati.righe);
    return { ivato: euro(ivato), netto: euro(netto) };
  })();

  private esito = computed(() => {
    const obiettivo = num(this.cifra());
    if (obiettivo <= 0) return null;
    return portaTotale(this.dati.righe, { obiettivo, ivato: this.ivato(), modo: this.modo() }, this.dati.calcola);
  });
  motivo = computed(() => { const e = this.esito(); return e && 'motivo' in e ? e.motivo : null; });
  riuscito = computed(() => { const e = this.esito(); return e && 'righe' in e ? e : null; });

  /** Prima e dopo delle sole righe che cambiano: prezzo unitario o sconto. */
  cambiate = computed(() => {
    const leggi = (r: RigaDocumento) => this.modo() === 'sconto'
      ? percentualeBreve(r.sconto)
      : euroPreciso(num(r.prezzo) * (this.ivato() ? 1 + num(r.iva) / 100 : 1));
    return (this.riuscito()?.righe ?? [])
      .map((r, i) => ({ nome: `${num(r.quantita)} × ${r.descrizione || r.codiceProdotto || ''}`, prima: leggi(this.dati.righe[i]), dopo: leggi(r), riga: r }))
      .filter(r => r.riga.tipo !== 'NOTA' && r.prima !== r.dopo);
  });

  applica() {
    const e = this.riuscito();
    if (e) this.rif.close({ righe: e.righe, raggiunto: e.raggiunto });
  }
}

/** Il pulsante sotto le righe del documento. Cambia le righe sul posto e lascia annullare. */
@Component({
  selector: 'app-porta-totale',
  imports: [MatButtonModule, MatIconModule, TPipe],
  template: `
    <button mat-button type="button" [disabled]="bloccato() || !conRighe()" (click)="apri()">
      <mat-icon>price_change</mat-icon> {{ 'portaTotale.pulsante' | t }}
    </button>`,
  styles: [`:host { margin-left: auto; }`],
})
export class PortaTotaleComponent {
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  private i18n = inject(I18nService);

  righe = input.required<RigaDocumento[]>();
  conRighe = input.required<boolean>();
  bloccato = input(false);
  /** Il documento mostra i prezzi senza IVA. */
  netto = input(false);
  /** Falso per ordini, resi e note di credito: lì il guadagno non c'entra. */
  vendita = input(true);
  calcola = input<CalcoloImporti>(importiRighe);

  apri() {
    const righe = this.righe();
    this.dialog.open<PortaTotaleDialogComponent, DatiPortaTotale, RisultatoPortaTotale>(PortaTotaleDialogComponent, {
      data: { righe, calcola: this.calcola(), ivato: !this.netto(), vendita: this.vendita() },
      width: '520px', maxWidth: '94vw', panelClass: 'dialog-compact', autoFocus: '[cdkFocusInitial]',
    }).afterClosed().subscribe(esito => {
      if (!esito) return;
      const prima = righe.map(({ prezzo, sconto }) => ({ prezzo, sconto }));
      righe.forEach((r, i) => Object.assign(r, { prezzo: esito.righe[i].prezzo, sconto: esito.righe[i].sconto }));
      this.snack.open(this.i18n.t('portaTotale.fatto', { importo: euro(esito.raggiunto) }), this.i18n.t('portaTotale.annulla'), { duration: 8000 })
        .onAction().subscribe(() => righe.forEach((r, i) => Object.assign(r, prima[i])));
    });
  }
}
