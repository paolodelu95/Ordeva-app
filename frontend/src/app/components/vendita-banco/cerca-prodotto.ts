import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { Prodotto, ProdottoVariante } from '../../models';
import { cercaProdotti, prodottoEsatto } from '../../utils/vendita';
import { fmtEuro } from '../../utils/format';
import { BarcodeScannerDialogComponent } from '../shared/barcode-scanner-dialog';

export interface ProdottoScelto { prodotto: Prodotto; variante?: ProdottoVariante | null; }

/**
 * Il campo da cui parte ogni vendita: si scrive, si spara il codice a barre o si
 * usa la fotocamera. L'elenco è fatto a mano, non con mat-autocomplete: uno
 * scanner scrive e preme Invio prima che quello aggiorni la voce evidenziata, e
 * si finirebbe per vendere il prodotto sbagliato.
 */
@Component({
  selector: 'app-cerca-prodotto',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatButtonModule, TPipe],
  template: `
    <div class="campo">
      <mat-icon aria-hidden="true">search</mat-icon>
      <input #campo type="text" role="combobox" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-controls="vb-risultati"
             [attr.aria-expanded]="mostra()" [attr.aria-activedescendant]="mostra() ? 'vb-voce-' + attiva() : null"
             [attr.aria-label]="'venditaBanco.cercaPlaceholder' | t" [placeholder]="'venditaBanco.cercaPlaceholder' | t"
             [value]="testo()" (input)="scrivi(campo.value)" (keydown)="tasto($event)" (focus)="aperto.set(true)" (blur)="aperto.set(false)">
      <button mat-button type="button" (click)="fotocamera()" [title]="'venditaBanco.scansionaTooltip' | t">
        <mat-icon>qr_code_scanner</mat-icon> {{ 'venditaBanco.scansiona' | t }}
      </button>
    </div>
    @if (mostra()) {
      <ul id="vb-risultati" role="listbox" [attr.aria-label]="'venditaBanco.prodotti' | t" (mousedown)="$event.preventDefault()">
        @for (p of risultati(); track p.id; let i = $index) {
          <li role="option" [id]="'vb-voce-' + i" [class.attiva]="i === attiva()" [attr.aria-selected]="i === attiva()"
              (mousemove)="attiva.set(i)" (click)="scegli(p)">
            <span class="nome">{{ p.descrizione || p.codice }}</span>
            <span class="codice">{{ p.codice }}</span>
            <span class="prezzo">{{ prezzo(p) }}</span>
          </li>
        }
        <li role="option" class="libera" [id]="'vb-voce-' + risultati().length" [class.attiva]="attiva() === risultati().length"
            [attr.aria-selected]="attiva() === risultati().length" (mousemove)="attiva.set(risultati().length)" (click)="scegliLibera()">
          <mat-icon aria-hidden="true">edit</mat-icon>
          {{ i18n.t('venditaBanco.rigaLibera', { testo: testo().trim() }) }}
        </li>
      </ul>
    }
    @if (errore(); as e) { <p class="errore" role="alert">{{ e }}</p> }
  `,
  styles: `
    :host { display: block; position: relative; }
    .campo {
      display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 6px 0 16px;
      background: var(--bg-surface); border: 1px solid var(--border-strong); border-radius: var(--radius-lg);
      &:focus-within { border-color: var(--primary); box-shadow: var(--shadow-focus); }
      > mat-icon { color: var(--text-tertiary); flex: none; }
      input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: none; color: var(--text-primary); font: inherit; font-size: 16px; }
      input::placeholder { color: var(--text-tertiary); }
    }
    ul {
      position: absolute; z-index: 20; left: 0; right: 0; top: 56px; margin: 0; padding: 6px; list-style: none; max-height: 380px; overflow-y: auto;
      background: var(--bg-elevated); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg);
    }
    li { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 4px 10px; border-radius: var(--radius-sm); font-size: 14px; cursor: pointer; color: var(--text-primary); }
    li.attiva { background: var(--primary-soft); }
    .nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .codice { color: var(--text-secondary); font-size: 13px; white-space: nowrap; }
    .prezzo { min-width: 84px; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .libera { color: var(--text-secondary); }
    .libera mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .errore { margin: 8px 0 0; font-size: 13px; font-weight: 600; color: var(--danger-on); }
  `,
})
export class CercaProdottoComponent {
  readonly i18n = inject(I18nService);
  private ds = inject(DataService);
  private dialog = inject(MatDialog);

  readonly prodotti = input.required<Prodotto[]>();
  readonly scelto = output<ProdottoScelto>();
  readonly libera = output<string>();

  readonly testo = signal('');
  readonly aperto = signal(false);
  readonly attiva = signal(0);
  readonly errore = signal('');
  readonly risultati = computed(() => cercaProdotti(this.prodotti(), this.testo()));
  readonly mostra = computed(() => this.aperto() && !!this.testo().trim());
  /** Vero dopo le frecce: allora Invio prende la voce evidenziata, non il codice. */
  private conFrecce = false;
  private campo = viewChild.required<ElementRef<HTMLInputElement>>('campo');

  prezzo(p: Prodotto): string { return fmtEuro(p.prezzo * (1 + (p.iva || 0) / 100), this.i18n.lang()); }

  /** Solo con mouse o trackpad: su un tablet aprirebbe la tastiera da sola. */
  metteAFuoco() {
    if (matchMedia('(pointer: fine)').matches) this.campo().nativeElement.focus();
  }

  scrivi(v: string) {
    this.testo.set(v);
    this.attiva.set(0);
    this.errore.set('');
    this.aperto.set(true);
    this.conFrecce = false;
    // Scanner che non mandano Invio: il codice completo basta, se nessun altro inizia così.
    const t = v.trim();
    if (t.length < 8) return;
    const simili = this.prodotti().filter(p => p.barcode?.startsWith(t));
    if (simili.length === 1 && simili[0].barcode === t) this.scegli(simili[0]);
  }

  tasto(ev: KeyboardEvent) {
    if (ev.key === 'Escape') { this.svuota(); return; }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const n = this.risultati().length + 1;
      this.attiva.update(i => (i + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n);
      this.conFrecce = true;
      return;
    }
    if (ev.key === 'Enter') { ev.preventDefault(); this.invio(); }
  }

  private invio() {
    const t = this.testo().trim();
    if (!t) return;
    const voce = this.risultati()[this.attiva()];
    const esatto = prodottoEsatto(this.prodotti(), t);
    if (this.conFrecce) { if (voce) this.scegli(voce); else this.scegliLibera(); }
    else if (esatto) this.scegli(esatto);
    else if (/^\d{6,}$/.test(t)) this.cercaCodice(t);
    else if (voce) this.scegli(voce);
    else this.scegliLibera();
  }

  /** I codici a barre delle varianti li conosce solo l'archivio. */
  private cercaCodice(codice: string) {
    this.svuota(); // subito: il prossimo codice non deve accodarsi a questo
    const ignoto = () => this.errore.set(this.i18n.t('venditaBanco.msg.barcodeNonTrovato', { code: codice }));
    this.ds.searchByBarcode(codice).subscribe({
      next: r => r?.prodotto ? this.scelto.emit({ prodotto: r.prodotto, variante: r.variante }) : ignoto(),
      error: ignoto,
    });
  }

  fotocamera() {
    this.dialog.open(BarcodeScannerDialogComponent, { width: '480px', maxWidth: '95vw' }).afterClosed()
      .subscribe((codice: string | null | undefined) => {
        if (!codice) return;
        const p = this.prodotti().find(x => x.barcode === codice);
        if (p) this.scegli(p); else this.cercaCodice(codice);
      });
  }

  scegli(p: Prodotto) { this.svuota(); this.scelto.emit({ prodotto: p }); }
  scegliLibera() { const t = this.testo().trim(); this.svuota(); this.libera.emit(t); }

  private svuota() {
    this.testo.set('');
    this.campo().nativeElement.value = '';
    this.attiva.set(0);
    this.errore.set('');
    this.conFrecce = false;
  }
}
