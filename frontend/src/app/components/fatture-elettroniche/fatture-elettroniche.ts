import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';

interface FatturaSdi {
  id: number;
  numero: string;
  dataEmissione: string;
  clienteNome: string;
  totale: number;
  stato: string;
  statoSdi: string;
  dataInvioSdi: string;
  idTrasmissioneSdi: string;
  /** Ultima notifica ricevuta: per una scartata è il motivo, ed è la cosa da leggere. */
  motivo?: string;
}

interface StatoMeta { key: string; label: string; cls: string; icon: string; }

// Stati notifica SDI (FatturaPA). Riproducono le ricevute dell'intermediario.
const STATI: StatoMeta[] = [
  { key: 'NON_INVIATA',        label: 'fattureElettroniche.stato.nonInviata',        cls: 'sdi-grey',  icon: 'drafts' },
  { key: 'INVIATA',            label: 'fattureElettroniche.stato.inviata',           cls: 'sdi-blue',  icon: 'send' },
  { key: 'CONSEGNATA',         label: 'fattureElettroniche.stato.consegnata',        cls: 'sdi-green', icon: 'mark_email_read' },
  { key: 'MANCATA_CONSEGNA',   label: 'fattureElettroniche.stato.mancataConsegna',   cls: 'sdi-amber', icon: 'unsubscribe' },
  { key: 'ACCETTATA',          label: 'fattureElettroniche.stato.accettata',         cls: 'sdi-green', icon: 'verified' },
  { key: 'RIFIUTATA',          label: 'fattureElettroniche.stato.rifiutata',         cls: 'sdi-red',   icon: 'cancel' },
  { key: 'SCARTATA',           label: 'fattureElettroniche.stato.scartata',          cls: 'sdi-red',   icon: 'report' },
  { key: 'DECORRENZA_TERMINI', label: 'fattureElettroniche.stato.decorrenzaTermini', cls: 'sdi-teal',  icon: 'schedule' },
  { key: 'NON_RECAPITABILE',   label: 'fattureElettroniche.stato.nonRecapitabile',   cls: 'sdi-amber', icon: 'error_outline' },
];

@Component({
  selector: 'app-fatture-elettroniche',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatButtonModule, MatIconModule, MatFormFieldModule,
    MatInputModule, MatSelectModule, MatTooltipModule, MatSnackBarModule, TPipe,
    EmptyStateComponent, LoadingSkeletonComponent,
  ],
  template: `
    <div class="page">
      <div class="page-header">
        <h1 class="page-title">{{ 'fattureElettroniche.title' | t }}</h1>
        <div class="header-actions">
          @if (canalePec) {
            <button mat-stroked-button type="button" (click)="controllaEsitiPec()" [disabled]="controlloPec" [matTooltip]="'fattureElettroniche.controllaPecTip' | t">
              <mat-icon>mark_email_unread</mat-icon> {{ (controlloPec ? 'fattureElettroniche.controlloPecInCorso' : 'fattureElettroniche.controllaPec') | t }}
            </button>
          }
          <button mat-flat-button type="button" (click)="notificaInput.click()">
            <mat-icon>rule_folder</mat-icon> {{ 'fattureElettroniche.importaNotifiche' | t }}
          </button>
          <button mat-icon-button type="button" (click)="load()" [attr.aria-label]="'fattureElettroniche.aggiorna' | t" [matTooltip]="'fattureElettroniche.aggiorna' | t"><mat-icon>refresh</mat-icon></button>
        </div>
        <input #notificaInput type="file" accept=".xml,text/xml,application/xml" multiple hidden (change)="importaNotifiche($event)">
      </div>

      @if (daSistemare.length) {
        <!-- Un avviso alto due righe rubava la parte alta della pagina: qui la
             riga è una sola, il testo lungo sta nel title. -->
        <div class="allarme" [title]="'fattureElettroniche.daSistemareSub' | t">
          <mat-icon>report</mat-icon>
          <b>{{ i18n.t('fattureElettroniche.daSistemare', { n: daSistemare.length }) }}</b>
          <span class="allarme-sub">{{ 'fattureElettroniche.daSistemareSub' | t }}</span>
          <button mat-stroked-button type="button" (click)="mostraSoloDaSistemare()">
            {{ 'fattureElettroniche.mostraQueste' | t }}
          </button>
        </div>
      }

      <!-- Conteggi per stato: sono filtri, non KPI. Gli stati a zero non si
           mostrano (restavano quattro pillole vuote a fare rumore). -->
      <div class="kpi-row">
        @for (s of statiVisibili; track s.key) {
          <button class="kpi-chip" [class.active]="filtroStato === s.key" [ngClass]="s.cls" (click)="toggleStato(s.key)">
            <span class="kpi-n">{{ s.count }}</span>
            <span class="kpi-l">{{ s.label | t }}</span>
          </button>
        }
      </div>

      <div class="card">
        <div class="filter-bar">
          <mat-form-field class="search-field" appearance="outline">
            <mat-label>{{ 'fattureElettroniche.cercaPlaceholder' | t }}</mat-label>
            <input matInput [(ngModel)]="search" (ngModelChange)="applyFilters()">
            <mat-icon matSuffix>search</mat-icon>
          </mat-form-field>
          <mat-select [(ngModel)]="filtroAnno" (selectionChange)="applyFilters()" [placeholder]="'fattureElettroniche.anno' | t">
            <mat-option [value]="null">{{ 'fattureElettroniche.tutti' | t }}</mat-option>
            @for (a of anni; track a) { <mat-option [value]="a">{{ a }}</mat-option> }
          </mat-select>
          <mat-select [(ngModel)]="filtroStato" (selectionChange)="applyFilters()" [placeholder]="'fattureElettroniche.statoSdi' | t">
            <mat-option [value]="null">{{ 'fattureElettroniche.tuttiGliStati' | t }}</mat-option>
            @for (s of stati; track s.key) { <mat-option [value]="s.key">{{ s.label | t }}</mat-option> }
          </mat-select>
          @if (search || filtroAnno || filtroStato) {
            <button mat-icon-button type="button" [matTooltip]="'fattureElettroniche.rimuoviFiltri' | t" [attr.aria-label]="'fattureElettroniche.rimuoviFiltri' | t" (click)="resetFiltri()"><mat-icon>clear</mat-icon></button>
          }
        </div>

        @if (loading) {
          <app-loading-skeleton />
        } @else if (!filtered.length) {
          <app-empty-state [letturaKo]="caricamentoKo" compact icon="receipt_long"
            [title]="'fattureElettroniche.nessunaFattura' | t"
            [message]="'fattureElettroniche.empty.message' | t" />
        } @else {
          <table>
            <thead>
              <tr>
                <th class="c-num">{{ 'fattureElettroniche.col.numero' | t }}</th>
                <th class="c-data">{{ 'fattureElettroniche.col.data' | t }}</th>
                <th>{{ 'fattureElettroniche.col.cliente' | t }}</th>
                <th class="c-imp">{{ 'fattureElettroniche.col.importo' | t }}</th>
                <th class="c-invio hide-tablet">{{ 'fattureElettroniche.col.invioSdi' | t }}</th>
                <th class="c-stato">{{ 'fattureElettroniche.col.stato' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (f of filtered; track f.id) {
                <tr [class.riga-ko]="daSistemareStati.has(f.statoSdi)">
                  <td class="c-num"><b>{{ f.numero }}</b></td>
                  <td class="c-data">{{ f.dataEmissione | date:'dd/MM/yyyy' }}</td>
                  <td class="c-cli" [title]="f.clienteNome || ''">{{ f.clienteNome || '—' }}</td>
                  <td class="c-imp">{{ f.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                  <td class="c-invio hide-tablet">
                    @if (f.dataInvioSdi) {
                      <span [matTooltip]="f.idTrasmissioneSdi ? i18n.t('fattureElettroniche.idTrasmissione', { id: f.idTrasmissioneSdi }) : ''">{{ f.dataInvioSdi | date:'dd/MM/yyyy' }}</span>
                    } @else { <span class="muted">—</span> }
                  </td>
                  <td class="c-stato">
                    <div class="stato-wrap">
                    <span class="sdi-badge" [ngClass]="metaOf(f.statoSdi).cls">{{ metaOf(f.statoSdi).label | t }}</span>
                    <!-- Il motivo dello scarto è la cosa da leggere: resta in riga,
                         per esteso nel tooltip. -->
                    @if (f.motivo) { <span class="fe-motivo" [matTooltip]="f.motivo">{{ f.motivo }}</span> }
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </div>

      <p class="foot-note">
        <mat-icon>info_outline</mat-icon>
        {{ 'fattureElettroniche.footNote' | t }}
      </p>
    </div>
  `,
  styles: [`
    /* Avviso in una riga sola, come i chip di avviso della Dashboard. */
    .allarme {
      display: flex; align-items: center; gap: 10px; margin-bottom: 10px;
      padding: 6px 12px; border-radius: var(--radius-sm); font-size: 13px;
      background: var(--danger-soft); color: var(--danger-on);
      border: 1px solid color-mix(in srgb, var(--danger-on) 25%, transparent);
    }
    .allarme mat-icon { font-size: 18px; width: 18px; height: 18px; flex-shrink: 0; }
    .allarme-sub { flex: 1; min-width: 0; color: var(--text-secondary); font-size: 12px;
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .allarme button { flex-shrink: 0; }

    /* Conteggi/filtri per stato: piatti, con il punto del colore dello stato. */
    .kpi-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .kpi-chip {
      display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
      border: 1px solid var(--border-subtle); border-radius: var(--radius-sm);
      background: var(--bg-surface); cursor: pointer; font: inherit; font-size: 12px;
    }
    .kpi-chip::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .kpi-chip:hover { border-color: var(--border); }
    .kpi-chip.active { border-color: currentColor; background: var(--bg-subtle); }
    .kpi-n { font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums; }
    .kpi-l { color: var(--text-secondary); }

    /* Larghezze fisse: senza, la colonna Cliente non si accorcia e il nome
       lungo allarga la tabella invece di troncarsi. */
    table { table-layout: fixed; }
    th.c-num, td.c-num { width: 108px; }
    th.c-data, td.c-data { width: 96px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    th.c-imp, td.c-imp { width: 132px; text-align: right; white-space: nowrap;
                         font-weight: 600; font-variant-numeric: tabular-nums; }
    th.c-invio, td.c-invio { width: 104px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    th.c-stato, td.c-stato { width: 300px; }
    td.c-cli { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* Con le larghezze del PC su tablet la colonna Cliente spariva del tutto. */
    @media (max-width: 1023.98px) { th.c-stato, td.c-stato { width: 190px; } }
    .stato-wrap { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .fe-motivo { font-size: 12px; color: var(--danger-on); min-width: 0;
                 white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: help; }
    .muted { color: var(--text-tertiary); }
    /* Le fatture scartate o rifiutate NON risultano emesse: la barretta rossa
       a sinistra è lo stesso segno delle scadenze scadute. */
    tr.riga-ko td:first-child { box-shadow: inset 3px 0 0 0 var(--danger); }

    /* Stato: punto + testo. Il fondo pieno resta solo dove la fattura non è
       arrivata a destinazione, cioè dove c'è da fare qualcosa. */
    .sdi-badge { display: inline-flex; align-items: center; gap: 5px; font-size: 12px;
                 font-weight: 600; white-space: nowrap; }
    .sdi-badge::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .kpi-chip.sdi-grey,  .sdi-badge.sdi-grey  { color: var(--text-secondary); }
    .kpi-chip.sdi-blue,  .sdi-badge.sdi-blue  { color: var(--info-on); }
    .kpi-chip.sdi-green, .sdi-badge.sdi-green { color: var(--success-on); }
    .kpi-chip.sdi-amber, .sdi-badge.sdi-amber { color: var(--warning-on); }
    .kpi-chip.sdi-red,   .sdi-badge.sdi-red   { color: var(--danger-on); }
    .kpi-chip.sdi-teal,  .sdi-badge.sdi-teal  { color: var(--primary); }
    .sdi-badge.sdi-red, .sdi-badge.sdi-amber {
      padding: 1px 6px; border-radius: var(--radius-sm);
    }
    .sdi-badge.sdi-red::before, .sdi-badge.sdi-amber::before { display: none; }
    .sdi-badge.sdi-red { background: var(--danger-soft); }
    .sdi-badge.sdi-amber { background: var(--warning-soft); }

    .foot-note { display: flex; align-items: flex-start; gap: 8px; font-size: 12px;
                 color: var(--text-tertiary); margin-top: 12px; line-height: 1.5; }
    .foot-note mat-icon { font-size: 16px; width: 16px; height: 16px; flex-shrink: 0; }
  `]
})
export class FattureElettronicheComponent implements OnInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  i18n = inject(I18nService);
  readonly stati = STATI;
  loading = true;
  all: FatturaSdi[] = [];
  filtered: FatturaSdi[] = [];

  search = '';
  filtroAnno: number | null = null;
  filtroStato: string | null = null;
  anni: number[] = [];

  /** Documenti scartati o rifiutati: sono fatture che risultano NON emesse. */
  daSistemare: FatturaSdi[] = [];

  constructor(
    private ds: DataService,
    private snack: MatSnackBar,
    private router: Router,
    private http: HttpClient,
  ) {}

  /**
   * Importa i file di notifica che lo SdI restituisce dopo l'invio (ricevuta di
   * consegna, scarto, mancata consegna…). Arrivano dall'intermediario o via PEC;
   * qui si leggono in locale, senza account né API, e aggiornano lo stato del
   * documento a cui si riferiscono.
   */
  async importaNotifiche(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;

    let aggiornate = 0;
    const orfane: string[] = [];
    const errori: string[] = [];
    for (const file of files) {
      try {
        const xml = await file.text();
        const r: any = await firstValueFrom(
          this.http.post(`${environment.apiUrl}/sdi-esiti/importa`, { xml, nomeFile: file.name }),
        );
        if (r?.collegata) aggiornate++;
        else orfane.push(file.name);
      } catch (e: any) {
        errori.push(`${file.name}: ${e?.error?.error || e?.message || ''}`);
      }
    }

    // Le notifiche non abbinate vanno dette: lo stato del documento non è
    // cambiato, e credere il contrario è peggio che non averle importate.
    const parti: string[] = [this.i18n.t('fattureElettroniche.notificheLette', { n: aggiornate })];
    if (orfane.length) parti.push(this.i18n.t('fattureElettroniche.notificheOrfane', { n: orfane.length }));
    if (errori.length) parti.push(this.i18n.t('fattureElettroniche.notificheErrore', { n: errori.length }));
    this.snack.open(parti.join(' · '), '', { duration: orfane.length || errori.length ? 8000 : 4000 });
    this.load();
  }

  /** Canale PEC diretto: gli esiti si leggono dalla casella invece che dai file. */
  canalePec = false;
  controlloPec = false;

  /**
   * Legge dalla casella PEC le notifiche arrivate dallo SdI. `silenzioso` è il
   * controllo all'apertura della pagina: parla solo se qualcosa è cambiato.
   */
  controllaEsitiPec(silenzioso = false) {
    if (this.controlloPec) return;
    this.controlloPec = true;
    this.ds.controllaEsitiPec().subscribe({
      next: r => {
        this.controlloPec = false;
        const n = r?.aggiornati?.length ?? 0;
        if (n > 0) this.load();
        if (silenzioso && n === 0) return;
        const scartate = (r?.aggiornati ?? []).some((a: any) => this.daSistemareStati.has(a?.stato));
        this.snack.open(
          n > 0 ? this.i18n.t('fattureElettroniche.pecAggiornate', { n }) : this.i18n.t('fattureElettroniche.pecNessunEsito'),
          '', { duration: scartate ? 8000 : 4000, panelClass: scartate ? 'snack-error' : 'snack-ok' },
        );
      },
      error: e => {
        this.controlloPec = false;
        if (!silenzioso) {
          this.snack.open(this.i18n.t('fattureElettroniche.pecErrore', { msg: e?.error?.error || e?.message || '' }), '', { duration: 6000, panelClass: 'snack-error' });
        }
      },
    });
  }

  mostraSoloDaSistemare() {
    this.search = '';
    this.filtroAnno = null;
    this.filtroStato = null;
    this.filtered = [...this.daSistemare];
  }

  ngOnInit() {
    this.load();
    this.ds.getAzienda().subscribe({
      next: a => {
        this.canalePec = a?.sdiProvider === 'PEC';
        // All'apertura, se c'è qualcosa in attesa di esito, si guarda subito la
        // casella (il backend non la apre nemmeno se non c'è niente da cercare).
        if (this.canalePec) this.controllaEsitiPec(true);
      },
      error: () => { this.canalePec = false; },
    });
  }

  load() {
    this.loading = true;
    this.caricamentoKo = false;
    this.ds.getFatture().subscribe({
      next: (r: any[]) => {
        this.all = (r || []).map(f => ({
          id: f.id, numero: f.numero, dataEmissione: f.dataEmissione,
          clienteNome: f.clienteNome, totale: f.totale, stato: f.stato,
          statoSdi: f.statoSdi || '', dataInvioSdi: f.dataInvioSdi || '',
          idTrasmissioneSdi: f.idTrasmissioneSdi || '',
        }));
        const years = new Set<number>();
        for (const f of this.all) { const y = +(f.dataEmissione || '').slice(0, 4); if (y) years.add(y); }
        this.anni = [...years].sort((a, b) => b - a);
        this.applyFilters();
        this.loading = false;
        this.caricaEsiti();
      },
      error: () => { this.all = []; this.filtered = []; this.loading = false; this.caricamentoKo = true; },
    });
  }

  /** Motivi delle notifiche e elenco di ciò che va sistemato. */
  private caricaEsiti() {
    this.http.get<any>(`${environment.apiUrl}/sdi-esiti`).subscribe({
      next: (r) => {
        const perId = new Map<number, string>();
        for (const d of r?.documenti ?? []) {
          if (d.documentoTipo === 'FATTURA' && d.ultimaNotifica?.descrizione) {
            perId.set(d.id, d.ultimaNotifica.descrizione);
          }
        }
        for (const f of this.all) f.motivo = perId.get(f.id) || '';
        this.daSistemare = this.all.filter((f) =>
          ['SCARTATA', 'RIFIUTATA', 'MANCATA_CONSEGNA'].includes((f.statoSdi || '').toUpperCase()),
        );
      },
      error: () => { this.daSistemare = []; },
    });
  }

  metaOf(statoSdi: string): StatoMeta {
    const key = (statoSdi || '').toUpperCase() || 'NON_INVIATA';
    return STATI.find(s => s.key === key) || STATI[0];
  }

  get statiConteggio() {
    return STATI.map(s => ({
      ...s,
      count: this.all.filter(f => this.metaOf(f.statoSdi).key === s.key).length,
    }));
  }

  /**
   * Solo gli stati che esistono davvero nell'archivio (più quello filtrato, per
   * poterlo togliere): gli stati a zero erano quattro pillole vuote in cima
   * alla pagina.
   */
  get statiVisibili() {
    return this.statiConteggio.filter(s => s.count > 0 || this.filtroStato === s.key);
  }

  /** Stati in cui la fattura NON risulta emessa: la riga si segna in rosso. */
  readonly daSistemareStati = new Set(['SCARTATA', 'RIFIUTATA', 'MANCATA_CONSEGNA']);

  toggleStato(key: string) {
    this.filtroStato = this.filtroStato === key ? null : key;
    this.applyFilters();
  }

  applyFilters() {
    const q = this.search.trim().toLowerCase();
    this.filtered = this.all.filter(f => {
      if (this.filtroStato && this.metaOf(f.statoSdi).key !== this.filtroStato) return false;
      if (this.filtroAnno && +(f.dataEmissione || '').slice(0, 4) !== this.filtroAnno) return false;
      if (q && !(`${f.numero} ${f.clienteNome || ''}`.toLowerCase().includes(q))) return false;
      return true;
    });
  }

  resetFiltri() { this.search = ''; this.filtroAnno = null; this.filtroStato = null; this.applyFilters(); }
}
