import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';

import { DataService } from '../../services/data.service';
import { ConfirmService } from '../shared/confirm-dialog';
import { ScadenzaFiscale } from '../../models';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';

/**
 * Calendario delle scadenze fiscali italiane (edizione offline). Le scadenze standard
 * (IVA, LIPE, ritenute, imposte, dichiarazioni) sono generate dal backend in base a due
 * impostazioni (periodicità IVA, sostituto d'imposta); qui si consultano per anno, si
 * segnano "fatto", si aggiungono scadenze manuali. Le imminenti/scadute alimentano anche
 * le notifiche di sistema (badge).
 */
@Component({
  selector: 'app-scadenze-fiscali',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatIconModule, MatButtonModule, MatCheckboxModule,
    MatSelectModule, MatSlideToggleModule, MatFormFieldModule, MatInputModule, TPipe,
    EmptyStateComponent,
  ],
  template: `
    <div class="page">
      <div class="page-header">
        <div class="page-heading">
          <h1 class="page-title">{{ 'scadenzeFiscali.title' | t }}</h1>
          <p class="page-sub">{{ 'scadenzeFiscali.subtitle' | t }}</p>
        </div>
        <div class="header-actions">
          <button mat-flat-button color="primary" type="button" (click)="toggleNuova()"><mat-icon>add</mat-icon> {{ 'scadenzeFiscali.aggiungiScadenza' | t }}</button>
          <div class="year">
            <button mat-icon-button type="button" (click)="cambiaAnno(-1)" [attr.aria-label]="'scadenzeFiscali.annoPrecedente' | t" [title]="'scadenzeFiscali.annoPrecedente' | t"><mat-icon>chevron_left</mat-icon></button>
            <span class="year-val">{{ anno }}</span>
            <button mat-icon-button type="button" (click)="cambiaAnno(1)" [attr.aria-label]="'scadenzeFiscali.annoSuccessivo' | t" [title]="'scadenzeFiscali.annoSuccessivo' | t"><mat-icon>chevron_right</mat-icon></button>
          </div>
        </div>
      </div>

      @if (mostraNuova) {
        <div class="card nuova">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'scadenzeFiscali.nuova.data' | t }}</mat-label>
            <input matInput type="date" [(ngModel)]="nuova.data">
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" style="flex:1;min-width:200px">
            <mat-label>{{ 'scadenzeFiscali.nuova.descrizione' | t }}</mat-label>
            <input matInput [(ngModel)]="nuova.titolo" [placeholder]="'scadenzeFiscali.nuova.descrizionePlaceholder' | t">
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" style="width:170px">
            <mat-label>{{ 'scadenzeFiscali.nuova.categoria' | t }}</mat-label>
            <mat-select [(value)]="nuova.categoria">
              @for (c of categorie; track c) { <mat-option [value]="c">{{ categoriaLabel(c) }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" style="width:130px">
            <mat-label>{{ 'scadenzeFiscali.nuova.importo' | t }}</mat-label>
            <input matInput type="number" [(ngModel)]="nuova.importo">
          </mat-form-field>
          <button mat-flat-button color="primary" [disabled]="!nuova.data || !nuova.titolo" (click)="creaNuova()">{{ 'fatture.dialog.salva' | t }}</button>
        </div>
      }

      <div class="card">
        <!-- Periodicità IVA e sostituto d'imposta cambiano quali scadenze
             esistono: stanno sopra l'elenco, nella barra alta 32 px delle
             altre pagine, non in una card a parte. -->
        <div class="filter-bar config">
          <span class="lbl">{{ 'scadenzeFiscali.liquidazioneIva' | t }}</span>
          <mat-select [(value)]="ivaPeriodicita" (selectionChange)="salvaConfig()">
            <mat-option value="trimestrale">{{ 'scadenzeFiscali.trimestrale' | t }}</mat-option>
            <mat-option value="mensile">{{ 'scadenzeFiscali.mensile' | t }}</mat-option>
          </mat-select>
          <mat-slide-toggle [(ngModel)]="sostitutoImposta" (change)="salvaConfig()">
            {{ 'scadenzeFiscali.sostitutoImposta' | t }}
          </mat-slide-toggle>
        </div>

        <table>
          <thead>
            <tr>
              <th class="c-fatto"></th>
              <th class="c-data">{{ 'scadenzeFiscali.col.data' | t }}</th>
              <th>{{ 'scadenzeFiscali.col.scadenza' | t }}</th>
              <th class="c-cat hide-tablet">{{ 'scadenzeFiscali.col.categoria' | t }}</th>
              <th class="c-imp">{{ 'scadenzeFiscali.col.importo' | t }}</th>
              <th class="c-stato">{{ 'scadenzeFiscali.col.stato' | t }}</th>
              <th class="c-az"></th>
            </tr>
          </thead>
          <tbody>
            @for (s of scadenze; track s.id) {
              <tr [class.fatto]="s.stato === 'fatto'" [class.riga-scaduta]="stato(s) === 'scaduta'">
                <td class="c-fatto">
                  <mat-checkbox [checked]="s.stato === 'fatto'" (change)="segna(s, $event.checked)" [title]="'scadenzeFiscali.segnaFatto' | t"></mat-checkbox>
                </td>
                <td class="c-data">{{ s.data | date:'dd/MM/yyyy' }}</td>
                <td>
                  <span class="titolo">{{ s.titolo }}</span>
                  <!-- Quel che serve per pagare (codice tributo, interessi, credito
                       riportato) sta sulla stessa riga, in grigio: prima erano tre
                       righe di testo per ogni scadenza IVA. -->
                  @if (s.iva) {
                    @if (s.iva.aCredito) {
                      <span class="nota">{{ i18n.t('scadenzeFiscali.iva.creditoBreve', { importo: fmt(-s.iva.saldo) }) }}</span>
                    } @else if (s.iva.daVersare > 0) {
                      <span class="nota">{{ i18n.t('scadenzeFiscali.iva.tributoBreve', { codice: s.iva.codiceTributo }) }}</span>
                      @if (s.iva.interessi > 0) {
                        <span class="nota">{{ i18n.t('scadenzeFiscali.iva.interessiBreve', { importo: fmt(s.iva.interessi) }) }}</span>
                      }
                      @if (s.iva.scaduta) {
                        <span class="nota nota-warn" [title]="i18n.t('scadenzeFiscali.iva.ritardo', { giorni: s.iva.giorniRitardo })">{{ 'scadenzeFiscali.iva.ravvedimento' | t }}</span>
                      }
                    } @else {
                      <span class="nota">{{ 'scadenzeFiscali.iva.nullaBreve' | t }}</span>
                    }
                  }
                </td>
                <td class="c-cat hide-tablet">{{ categoriaLabel(s.categoria) }}</td>
                <td class="c-imp">
                  @if (s.iva) {
                    @if (s.iva.aCredito) { <span class="credito">{{ fmt(-s.iva.saldo) }}</span> }
                    @else if (s.iva.daVersare > 0) { <b>{{ fmt(s.iva.daVersare) }}</b> }
                    @else { <span class="vuoto-cella">—</span> }
                  } @else if (s.importo) {
                    {{ fmt(s.importo) }}
                  } @else {
                    <span class="vuoto-cella">—</span>
                  }
                </td>
                <td class="c-stato">
                  @if (s.stato === 'fatto') {
                    <span class="stato-chip fatto">{{ 'scadenzeFiscali.statoFatto' | t }}</span>
                  } @else if (stato(s) === 'scaduta') {
                    <span class="stato-chip scaduta">{{ 'scadenzeFiscali.scaduta' | t }}</span>
                  } @else if (stato(s) === 'imminente') {
                    <span class="stato-chip imminente">{{ 'scadenzeFiscali.inArrivo' | t }}</span>
                  } @else {
                    <span class="vuoto-cella">—</span>
                  }
                </td>
                <td class="c-az">
                  @if (!s.auto) {
                    <button mat-icon-button (click)="elimina(s)" [title]="'scadenzeFiscali.elimina' | t"><mat-icon>delete_outline</mat-icon></button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>

        @if (scadenze.length === 0) {
          <app-empty-state [letturaKo]="caricamentoKo" compact icon="event_available"
            [title]="i18n.t('scadenzeFiscali.nessunaScadenza', { anno })"
            [message]="'scadenzeFiscali.empty.message' | t" />
        }
      </div>
    </div>
  `,
  styles: [`
    .year { display:flex; align-items:center; gap:2px; }
    .year-val { font-size:16px; font-weight:700; min-width:48px; text-align:center; font-variant-numeric: tabular-nums; }
    .card { margin-bottom: 12px; }
    .config { gap:12px; margin-bottom:10px; }
    .config .lbl { font-size:12px; color:var(--text-secondary); }
    .config mat-slide-toggle { font-size:13px; margin-left:6px; }
    .nuova { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
    /* Una tabella come le altre liste del gestionale: righe da 34 px, colonne
       fisse, numeri a destra. L'elenco a riquadri (una scheda per scadenza)
       occupava tre volte lo spazio per le stesse informazioni. */
    td.c-fatto, th.c-fatto { width:30px; padding-left:2px; padding-right:0; }
    td.c-fatto { --mdc-checkbox-state-layer-size: 26px; }
    td.c-data, th.c-data { width:92px; white-space:nowrap; font-variant-numeric:tabular-nums; }
    td.c-cat, th.c-cat { width:118px; color:var(--text-secondary); }
    td.c-imp, th.c-imp { width:124px; text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
    td.c-stato, th.c-stato { width:104px; }
    td.c-az, th.c-az { width:36px; padding-left:0; padding-right:2px; }
    .titolo { font-weight:500; }
    /* Dettagli di pagamento: leggibili ma secondari rispetto alla scadenza. */
    .nota { color:var(--text-tertiary); font-size:12px; margin-left:8px; white-space:nowrap; }
    @media (max-width: 1023.98px) { .titolo, .nota { white-space:normal; } }
    .nota-warn { color:var(--danger-on); font-weight:600; cursor:help; }
    .credito { color:var(--success-on); font-weight:600; }
    .vuoto-cella { color:var(--text-tertiary); }
    .c-stato .stato-chip { text-transform:capitalize; }
    tr.fatto td { color:var(--text-tertiary); }
    tr.fatto .titolo { text-decoration:line-through; }
    /* La barretta rossa a sinistra è lo stesso segno usato nello scadenzario. */
    tr.riga-scaduta td:first-child { box-shadow: inset 3px 0 0 0 var(--danger); }
  `],
})
export class ScadenzeFiscaliComponent implements OnInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  i18n = inject(I18nService);
  private ds = inject(DataService);
  private confirm = inject(ConfirmService);
  private snack = inject(MatSnackBar);

  anno = new Date().getFullYear();
  ivaPeriodicita = 'trimestrale';
  sostitutoImposta = false;
  scadenze: ScadenzaFiscale[] = [];
  readonly categorie = ['IVA', 'LIPE', 'Ritenute', 'Imposte', 'Dichiarazioni', 'Altro'];
  private static readonly CATEGORIA_I18N: Record<string, string> = {
    IVA: 'scadenzeFiscali.categoria.iva',
    LIPE: 'scadenzeFiscali.categoria.lipe',
    Ritenute: 'scadenzeFiscali.categoria.ritenute',
    Imposte: 'scadenzeFiscali.categoria.imposte',
    Dichiarazioni: 'scadenzeFiscali.categoria.dichiarazioni',
    Altro: 'scadenzeFiscali.categoria.altro',
  };
  /** Importo in euro come lo scrive chi compila un F24. */
  fmt(n: number): string {
    return new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }).format(n ?? 0);
  }

  categoriaLabel(c: string | undefined): string {
    return this.i18n.t(ScadenzeFiscaliComponent.CATEGORIA_I18N[c ?? ''] || c || '');
  }

  mostraNuova = false;
  nuova: Partial<ScadenzaFiscale> = { categoria: 'Altro' };

  ngOnInit() { this.carica(); }

  carica() {
    this.caricamentoKo = false;
    this.ds.getScadenzeFiscali(this.anno).subscribe({
      next: r => {
        this.scadenze = r.scadenze;
        this.ivaPeriodicita = r.config.ivaPeriodicita;
        this.sostitutoImposta = r.config.sostitutoImposta;
      },
      error: () => { this.scadenze = []; this.caricamentoKo = true; },
    });
  }

  cambiaAnno(d: number) { this.anno += d; this.carica(); }

  /** Stato visivo della scadenza: 'scaduta' | 'imminente' | 'ok'. */
  stato(s: ScadenzaFiscale): 'scaduta' | 'imminente' | 'ok' {
    if (s.stato === 'fatto') return 'ok';
    // Un periodo IVA chiuso a credito (o a zero) non ha niente da versare:
    // marcarlo "scaduta" spaventerebbe per un adempimento che non esiste.
    if (s.iva && s.iva.daVersare <= 0) return 'ok';
    const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
    const d = new Date(s.data + 'T00:00:00');
    const giorni = Math.round((d.getTime() - oggi.getTime()) / 86400000);
    if (giorni < 0) return 'scaduta';
    if (giorni <= 7) return 'imminente';
    return 'ok';
  }

  segna(s: ScadenzaFiscale, fatto: boolean) {
    const stato = fatto ? 'fatto' : 'pendente';
    s.stato = stato;
    this.ds.updateScadenzaFiscale(s.id!, { stato }).subscribe({ error: () => this.carica() });
  }

  salvaConfig() {
    this.ds.setScadenzeFiscaliConfig({ ivaPeriodicita: this.ivaPeriodicita, sostitutoImposta: this.sostitutoImposta })
      .subscribe({ next: () => this.carica(), error: () => this.snack.open(this.i18n.t('scadenzeFiscali.msg.erroreSalvataggio'), '', { duration: 2500 }) });
  }

  toggleNuova() { this.mostraNuova = !this.mostraNuova; if (this.mostraNuova) this.nuova = { categoria: 'Altro', data: this.anno + '-01-01' }; }

  creaNuova() {
    this.ds.createScadenzaFiscale(this.nuova).subscribe({
      next: () => { this.mostraNuova = false; this.nuova = { categoria: 'Altro' }; this.carica(); this.snack.open(this.i18n.t('scadenzeFiscali.msg.scadenzaAggiunta'), '', { duration: 2000 }); },
      error: e => this.snack.open(e.error?.error || this.i18n.t('scadenzeFiscali.msg.errore'), '', { duration: 3000 }),
    });
  }

  async elimina(s: ScadenzaFiscale) {
    if (!await this.confirm.delete(this.i18n.t('scadenzeFiscali.msg.confermaElimina', { titolo: s.titolo }))) return;
    this.ds.deleteScadenzaFiscale(s.id!).subscribe({
      next: () => { this.carica(); this.snack.open(this.i18n.t('scadenzeFiscali.msg.eliminata'), '', { duration: 2000 }); },
      error: () => this.snack.open(this.i18n.t('scadenzeFiscali.msg.errore'), '', { duration: 2500 }),
    });
  }
}
