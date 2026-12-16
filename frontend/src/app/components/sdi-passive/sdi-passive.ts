import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { DataService } from '../../services/data.service';
import { ApiService } from '../../services/api.service';
import { AcquistoRegistraDialogComponent } from '../acquisti/acquisto-registra-dialog';
import { markSdiSeen } from '../../utils/sdi-letture';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { isoOggi } from '../../utils/data-locale';
import { fmtImporto } from '../../utils/format';

interface Ricevuta {
  id: number;
  numero: string;
  dataEmissione: string;
  fornitoreNome: string;
  stato: string;
  numRighe: number;
  totale: number;
  importoPagato: number;
  pagato: boolean;
  caricatoMagazzino: boolean;
}

@Component({
  selector: 'app-sdi-passive',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatButtonModule, MatIconModule, MatFormFieldModule,
    MatInputModule, MatSelectModule, MatMenuModule, MatTooltipModule, MatProgressBarModule,
    MatSnackBarModule, MatDialogModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent,
  ],
  template: `
    <div class="page">
      <div class="page-header">
        <h1 class="page-title">{{ 'sdiPassive.title' | t }}</h1>
        <div class="header-actions">
          <button mat-flat-button type="button" (click)="scarica()" [disabled]="polling">
            <mat-icon>cloud_download</mat-icon> {{ 'sdiPassive.scaricaSdi' | t }}
          </button>
          <button mat-stroked-button type="button" (click)="xmlInput.click()">
            <mat-icon>upload_file</mat-icon> {{ 'sdiPassive.importaXml' | t }}
          </button>
          <input #xmlInput type="file" accept=".xml,text/xml,application/xml" hidden (change)="importaXml($event)">
        </div>
      </div>

      <!-- ── Scarica dallo SDI ────────────────────────────────────────────── -->
      <div class="card scarica-card">
        <div class="filter-bar">
          <mat-form-field appearance="outline" style="max-width:160px">
            <mat-label>{{ 'sdiPassive.provider' | t }}</mat-label>
            <mat-select [(ngModel)]="provider">
              <mat-option value="aruba">Aruba</mat-option>
              <mat-option value="fic">Fatture in Cloud</mat-option>
              <mat-option value="acube">Acubeapi</mat-option>
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>{{ 'sdiPassive.dal' | t }}</mat-label>
            <input matInput type="date" [(ngModel)]="dataDa">
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>{{ 'sdiPassive.al' | t }}</mat-label>
            <input matInput type="date" [(ngModel)]="dataA">
          </mat-form-field>
        </div>
        @if (polling) { <mat-progress-bar mode="indeterminate"></mat-progress-bar> }
        @if (pollResult) {
          <div class="poll-result" [class.poll-error]="pollResult.error">
            @if (pollResult.error) {
              <mat-icon>error_outline</mat-icon>
              <div>
                <b>{{ pollResult.error }}</b>
                @if (pollResult.hint) { <div class="hint">{{ pollResult.hint }}</div> }
              </div>
            } @else {
              <mat-icon>check_circle</mat-icon>
              <span>{{ i18n.t('sdiPassive.trovateImportateSaltate', { trovate: pollResult.trovate, importate: pollResult.importate, saltate: pollResult.saltate }) }}@if (pollResult.errori?.length) { {{ i18n.t('sdiPassive.errori', { n: pollResult.errori.length }) }} }</span>
            }
          </div>
        }
        <p class="config-note">
          <mat-icon>info_outline</mat-icon>
          <span class="config-note__text">{{ 'sdiPassive.configNote.part1' | t }} <code>ARUBA_USER</code> / <code>ARUBA_PASS</code>{{ 'sdiPassive.configNote.part3' | t }} <b>{{ 'sdiPassive.configNote.boldPart' | t }}</b> {{ 'sdiPassive.configNote.part4' | t }}</span>
        </p>
      </div>

      <!-- ── Fatture passive ricevute ─────────────────────────────────────── -->
      <div class="card">
        <div class="lista-toolbar">
          <span class="conteggio">{{ i18n.t('sdiPassive.fattureRicevute', { n: ricevute.length }) }}</span>
          <button mat-icon-button type="button" (click)="load()" [attr.aria-label]="'sdiPassive.aggiorna' | t" [matTooltip]="'sdiPassive.aggiorna' | t"><mat-icon>refresh</mat-icon></button>
        </div>

        @if (loading) {
          <app-loading-skeleton />
        } @else if (!ricevute.length) {
          <app-empty-state compact icon="inbox"
            [title]="'sdiPassive.nessunaFatturaPassiva' | t"
            [message]="'sdiPassive.empty.message' | t" />
        } @else {
          <table>
            <thead>
              <tr>
                <th class="c-num">{{ 'sdiPassive.col.numero' | t }}</th>
                <th class="c-data">{{ 'sdiPassive.col.data' | t }}</th>
                <th>{{ 'sdiPassive.col.fornitore' | t }}</th>
                <th class="c-righe">{{ 'sdiPassive.col.righe' | t }}</th>
                <th class="c-imp">{{ 'sdiPassive.col.importo' | t }}</th>
                <th class="c-stato">{{ 'sdiPassive.col.stato' | t }}</th>
                <th class="c-az"></th>
              </tr>
            </thead>
            <tbody>
              @for (r of ricevute; track r.id) {
                <tr>
                  <td class="c-num"><b>{{ r.numero }}</b></td>
                  <td class="c-data">{{ r.dataEmissione | date:'dd/MM/yyyy' }}</td>
                  <td class="c-forn">{{ r.fornitoreNome }}</td>
                  <td class="c-righe">{{ r.numRighe || '—' }}</td>
                  <td class="c-imp">{{ r.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                  <!-- Le due cose che dicono se la fattura è "lavorata":
                       merce caricata a magazzino e pagamento registrato. -->
                  <td class="c-stato">
                    <span class="mini" [class.on]="r.caricatoMagazzino">{{ (r.caricatoMagazzino ? 'sdiPassive.aMagazzino' : 'sdiPassive.nonCaricata') | t }}</span>
                    <span class="mini" [class.on]="r.pagato" [class.attesa]="!r.pagato">{{ (r.pagato ? 'sdiPassive.pagata' : 'sdiPassive.daPagare') | t }}</span>
                  </td>
                  <td class="c-az">
                    <button mat-icon-button type="button" (click)="registra(r)"
                            [disabled]="r.pagato && r.caricatoMagazzino"
                            [matTooltip]="'sdiPassive.registraTooltip' | t"><mat-icon>task_alt</mat-icon></button>
                    <button mat-icon-button type="button" [matMenuTriggerFor]="m"
                            [attr.aria-label]="i18n.t('sdiPassive.azioniPerFattura', { numero: r.numero || r.id })" [title]="'sdiPassive.azioni' | t"><mat-icon>more_vert</mat-icon></button>
                    <mat-menu #m="matMenu">
                      <button mat-menu-item type="button" (click)="registra(r)" [disabled]="r.pagato && r.caricatoMagazzino"><mat-icon>task_alt</mat-icon> {{ 'sdiPassive.registra' | t }}</button>
                      <button mat-menu-item type="button" (click)="vaiAcquisto()"><mat-icon>open_in_new</mat-icon> {{ 'sdiPassive.apriInAcquisti' | t }}</button>
                    </mat-menu>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </div>
    </div>
  `,
  styles: [`
    .header-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .scarica-card { margin-bottom: 12px; }
    .filter-bar { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
    /* Larghezze fisse: i campi si allargavano per tutta la card, e una data
       lunga 700 px non serve a nessuno. */
    .filter-bar mat-form-field { flex: 0 0 auto; width: 160px; }
    .poll-result { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: var(--radius-sm); background: var(--success-soft); color: var(--success-on); font-size: 13px; margin-top: 4px; }
    .poll-result mat-icon { flex-shrink: 0; }
    .poll-result.poll-error { background: var(--danger-soft); color: var(--danger-on); align-items: flex-start; }
    .poll-result .hint { font-size: 12px; font-weight: 400; margin-top: 2px; opacity: 0.9; }
    .config-note { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; color: var(--text-tertiary); margin: 10px 0 0; line-height: 1.5; }
    .config-note mat-icon { font-size: 16px; width: 16px; height: 16px; flex-shrink: 0; }
    .config-note__text { min-width: 0; flex: 1 1 auto; }
    .config-note code { background: var(--bg-subtle); padding: 1px 5px; border-radius: 4px; font-size: 11px; overflow-wrap: anywhere; word-break: break-word; }

    /* Intestazione dell'elenco: conteggio e aggiorna, alta quanto una barra filtri. */
    .lista-toolbar { display: flex; align-items: center; justify-content: space-between; height: 32px; margin-bottom: 4px; }
    .conteggio { font-size: 12px; font-weight: 600; color: var(--text-secondary); }

    /* Stessa tabella delle altre liste: righe da 34 px, numeri a destra. */
    table { table-layout: fixed; }
    th.c-num, td.c-num { width: 108px; }
    th.c-data, td.c-data { width: 96px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    td.c-forn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    th.c-righe, td.c-righe { width: 62px; text-align: right; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    th.c-imp, td.c-imp { width: 132px; text-align: right; white-space: nowrap; font-weight: 600; font-variant-numeric: tabular-nums; }
    th.c-stato, td.c-stato { width: 220px; white-space: nowrap; }
    th.c-az, td.c-az { width: 88px; text-align: right; white-space: nowrap; padding-right: 2px; }
    td.c-az button { vertical-align: middle; }

    /* Punto + testo: verde quando la cosa è fatta, ambra quando resta da fare. */
    .mini { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; color: var(--text-tertiary); }
    .mini + .mini { margin-left: 12px; }
    .mini::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .mini.on { color: var(--success-on); }
    .mini.attesa { color: var(--warning-on); }
  `]
})
export class SdiPassiveComponent implements OnInit {
  i18n = inject(I18nService);
  provider = 'aruba';
  dataDa = `${new Date().getFullYear()}-01-01`;
  dataA = isoOggi();
  polling = false;
  pollResult: any = null;

  loading = true;
  ricevute: Ricevuta[] = [];

  constructor(
    private ds: DataService,
    private api: ApiService,
    private dialog: MatDialog,
    private snack: MatSnackBar,
    private router: Router,
  ) {}

  ngOnInit() { this.load(); }

  load() {
    this.loading = true;
    this.ds.getSdiRicevute().subscribe({
      next: r => {
        this.ricevute = r || [];
        this.loading = false;
        // Visitando questa pagina le fatture passive correnti diventano "lette":
        // azzera la pillola "non lette" in dashboard finché non ne arrivano di nuove.
        markSdiSeen(this.ricevute.map(x => x.id));
      },
      error: () => { this.ricevute = []; this.loading = false; },
    });
  }

  scarica() {
    this.polling = true;
    this.pollResult = null;
    this.ds.sdiPoll(this.provider, this.dataDa, this.dataA).subscribe({
      next: r => {
        this.polling = false;
        this.pollResult = r;
        if (r?.importate > 0) this.load();
      },
      error: e => {
        this.polling = false;
        this.pollResult = { error: e.error?.error || this.i18n.t('sdiPassive.msg.erroreScarico'), hint: e.error?.hint };
      },
    });
  }

  importaXml(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    (event.target as HTMLInputElement).value = '';
    const reader = new FileReader();
    reader.onload = () => {
      this.ds.sdiImportXml(reader.result as string).subscribe({
        next: (r: any) => {
          this.snack.open(this.i18n.t('sdiPassive.msg.importataFattura', { numero: r.numero, righe: r.righe, ragSoc: r.ragSoc }), this.i18n.t('sdiPassive.msg.ok'), { duration: 4500, panelClass: 'snack-ok' });
          this.load();
        },
        error: e => this.snack.open(e.error?.error || this.i18n.t('sdiPassive.msg.xmlNonValido'), this.i18n.t('sdiPassive.msg.ok'), { duration: 4000, panelClass: 'snack-error' }),
      });
    };
    reader.readAsText(file, 'UTF-8');
  }

  registra(r: Ricevuta) {
    const ref = this.dialog.open(AcquistoRegistraDialogComponent, {
      data: { acquistoId: r.id, api: this.api, fornitoreNome: r.fornitoreNome },
      maxWidth: '92vw',
    });
    ref.afterClosed().subscribe(result => {
      if (!result?.registered) return;
      const parts: string[] = [];
      if (result.arrivo) parts.push(this.i18n.t('sdiPassive.msg.arrivoMerce', { numero: result.arrivo.numero }));
      if (result.pagamento) parts.push(this.i18n.t('sdiPassive.msg.pagamentoImporto', { importo: fmtImporto(result.pagamento.importo, this.i18n.lang()) }));
      this.snack.open(this.i18n.t('sdiPassive.msg.registrato', { parts: parts.join(' + ') || this.i18n.t('sdiPassive.msg.nessunaOperazione') }), this.i18n.t('sdiPassive.msg.ok'), { duration: 4500, panelClass: 'snack-ok' });
      this.load();
    });
  }

  vaiAcquisto() { this.router.navigate(['/acquisti']); }
}
