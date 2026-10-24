import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { ViewStateService } from '../../services/view-state.service';
import { ExcelColumn } from '../../services/excel.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { ExportMenuComponent } from '../shared/export-menu';
import { VoceContoVendita } from '../../models';

/** Un blocco della pagina: un cliente (con i suoi prodotti) o un prodotto (con i suoi clienti). */
interface Gruppo {
  chiave: string;
  titolo: string;
  sottotitolo: string;
  voci: VoceContoVendita[];
  fuori: number;
  valore: number;
  primaData: string;
}

/**
 * Conto vendita: tutta la merce che è dai clienti in conto vendita (o conto
 * visione) e non è ancora stata fatturata né è rientrata, in un posto solo.
 * Si guarda per cliente ("cosa ha Rossi?") o per prodotto ("dove sono i vasi?").
 * I numeri li calcola il server (GET /api/ddt/conto-vendita): qui si filtra,
 * si raggruppa e si apre il DDT d'origine.
 */
@Component({
  selector: 'app-conto-vendita',
  standalone: true,
  imports: [CommonModule, FormsModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule,
    MatInputModule, MatTooltipModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent, ExportMenuComponent],
  template: `
    <div class="page">
      <div class="page-header">
        <div class="page-heading">
          <h1 class="page-title">{{ 'contoVendita.title' | t }}</h1>
          <p class="page-sub">{{ 'contoVendita.subtitle' | t }}</p>
        </div>
        <div class="header-actions">
          <app-export-menu [data]="filtrate" [columns]="exportCols" filename="conto-vendita" [title]="'contoVendita.title' | t"></app-export-menu>
          <button mat-stroked-button type="button" (click)="load()"><mat-icon>refresh</mat-icon> {{ 'contoVendita.aggiorna' | t }}</button>
        </div>
      </div>

      @if (loading) {
        <app-loading-skeleton />
      } @else if (errore) {
        <div class="card"><app-empty-state error icon="cloud_off" [title]="'comune.erroreCaricamento.titolo' | t" [message]="'comune.erroreCaricamento.messaggio' | t" /></div>
      } @else if (!voci.length) {
        <div class="card">
          <app-empty-state icon="inventory" [title]="'contoVendita.vuoto.title' | t" [message]="'contoVendita.vuoto.msg' | t" />
        </div>
      } @else {
        <div class="kpi-grid kpi-3col">
          <div class="kpi-card">
            <div class="kpi-accent is-info"></div>
            <div class="kpi-label">{{ 'contoVendita.kpi.clienti' | t }}</div>
            <div class="kpi-value">{{ numClienti }}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-accent is-attesa"></div>
            <div class="kpi-label">{{ 'contoVendita.kpi.pezzi' | t }}</div>
            <div class="kpi-value">{{ fmtQ(totFuori) }}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-accent is-attesa"></div>
            <div class="kpi-label">{{ 'contoVendita.kpi.valore' | t }}</div>
            <div class="kpi-value euro">{{ totValore | currency:'EUR':'symbol':'1.2-2':'it' }}</div>
          </div>
        </div>

        <div class="card">
          <div class="filter-bar">
            <mat-form-field class="search-field" appearance="outline">
              <mat-label>{{ 'contoVendita.cerca' | t }}</mat-label>
              <input matInput [(ngModel)]="cerca" (ngModelChange)="salvaVista()">
              <mat-icon matSuffix>search</mat-icon>
            </mat-form-field>
            <mat-button-toggle-group [(ngModel)]="vista" (ngModelChange)="salvaVista()" hideSingleSelectionIndicator>
              <mat-button-toggle value="cliente"><mat-icon>people</mat-icon> {{ 'contoVendita.perCliente' | t }}</mat-button-toggle>
              <mat-button-toggle value="prodotto"><mat-icon>inventory_2</mat-icon> {{ 'contoVendita.perProdotto' | t }}</mat-button-toggle>
            </mat-button-toggle-group>
          </div>

          @for (g of gruppi; track g.chiave) {
            <section class="cv-gruppo">
              <header class="cv-head">
                <div>
                  <div class="cv-titolo">{{ g.titolo }}</div>
                  <div class="cv-sub">{{ g.sottotitolo }} · {{ 'contoVendita.dal' | t }} {{ g.primaData | date:'dd/MM/yyyy' }}</div>
                </div>
                <div class="cv-tot">
                  <span>{{ 'contoVendita.col.fuori' | t }} <b>{{ fmtQ(g.fuori) }}</b></span>
                  <span>{{ g.valore | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
                </div>
              </header>
              <table class="cv-table">
                <thead><tr>
                  <th>{{ (vista === 'cliente' ? 'contoVendita.col.prodotto' : 'contoVendita.col.cliente') | t }}</th>
                  <th class="r">{{ 'contoVendita.col.uscita' | t }}</th>
                  <th class="r">{{ 'contoVendita.col.fatturata' | t }}</th>
                  <th class="r">{{ 'contoVendita.col.rientrata' | t }}</th>
                  <th class="r">{{ 'contoVendita.col.fuori' | t }}</th>
                  <th class="r">{{ 'contoVendita.col.valore' | t }}</th>
                  <th>{{ 'contoVendita.col.ddt' | t }}</th>
                </tr></thead>
                <tbody>
                  @for (v of g.voci; track $index) {
                    <tr>
                      <td>
                        @if (vista === 'cliente') {
                          @if (v.codice) { <code>{{ v.codice }}</code> }
                          {{ v.descrizione }}@if (v.variante) { <span class="cv-muted"> · {{ v.variante }}</span> }
                        } @else {
                          {{ v.clienteNome }}
                        }
                      </td>
                      <td class="r">{{ fmtQ(v.uscita) }}</td>
                      <td class="r cv-muted">{{ v.fatturata ? fmtQ(v.fatturata) : '—' }}</td>
                      <td class="r cv-muted">{{ v.rientrata ? fmtQ(v.rientrata) : '—' }}</td>
                      <td class="r cv-fuori">{{ fmtQ(v.fuori) }}@if (v.unitaMisura) { <span class="cv-muted"> {{ v.unitaMisura }}</span> }</td>
                      <td class="r">{{ v.valore | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                      <td class="cv-ddt">
                        @for (d of v.ddt; track d.id) {
                          <button type="button" class="cv-chip" (click)="apriDdt(d.id)"
                                  [matTooltip]="('contoVendita.apriDdt' | t) + ' ' + (d.dataEmissione | date:'dd/MM/yyyy')">
                            {{ d.numero }}
                          </button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </section>
          } @empty {
            <app-empty-state compact icon="search_off" [title]="'contoVendita.nessunRisultato' | t" />
          }
          <p class="cv-nota">{{ 'contoVendita.nota' | t }}</p>
        </div>
      }
    </div>
  `,
  styles: [`
    .cv-gruppo { margin-top: 18px; border: 1px solid var(--border-subtle); border-radius: var(--radius-md); overflow: hidden; }
    .cv-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap;
               padding: 10px 14px; background: var(--bg-surface-2); }
    .cv-titolo { font-weight: 600; font-size: 14px; }
    .cv-sub { font-size: 12px; color: var(--text-tertiary); }
    .cv-tot { display: flex; gap: 18px; font-size: 13px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    .cv-tot b { color: var(--text-primary); }
    .cv-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .cv-table th { text-align: left; font-weight: 500; font-size: 12px; color: var(--text-tertiary); padding: 8px 14px; border-bottom: 1px solid var(--border-subtle); }
    .cv-table td { padding: 7px 14px; border-bottom: 1px solid var(--border-subtle); vertical-align: middle; }
    .cv-table tr:last-child td { border-bottom: none; }
    .cv-table .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .cv-table code { font-size: 12px; margin-right: 6px; }
    .cv-muted { color: var(--text-tertiary); }
    .cv-fuori { font-weight: 600; }
    .cv-ddt { white-space: nowrap; }
    .cv-chip { border: 1px solid var(--border); background: var(--bg-surface); color: var(--primary); border-radius: 99px;
               padding: 1px 8px; margin: 1px 4px 1px 0; font-size: 12px; cursor: pointer; }
    .cv-chip:hover { background: var(--primary-soft); }
    .cv-nota { margin: 16px 2px 0; font-size: 12px; color: var(--text-tertiary); max-width: 760px; }
    mat-button-toggle-group mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: middle; margin-right: 4px; }
  `],
})
export class ContoVenditaComponent implements OnInit {
  private ds = inject(DataService);
  private router = inject(Router);
  private viewState = inject(ViewStateService);
  private i18n = inject(I18nService);

  voci: VoceContoVendita[] = [];
  loading = true;
  errore = false;
  cerca = '';
  vista: 'cliente' | 'prodotto' = 'cliente';

  readonly exportCols: ExcelColumn<VoceContoVendita>[] = [
    { header: this.i18n.t('contoVendita.col.cliente'),   field: 'clienteNome', width: 30 },
    { header: this.i18n.t('contoVendita.col.codice'),    field: 'codice',      width: 14 },
    { header: this.i18n.t('contoVendita.col.prodotto'),  field: 'descrizione', width: 36 },
    { header: this.i18n.t('contoVendita.col.variante'),  field: 'variante',    width: 14 },
    { header: this.i18n.t('contoVendita.col.uscita'),    field: 'uscita',      width: 10 },
    { header: this.i18n.t('contoVendita.col.fatturata'), field: 'fatturata',   width: 10 },
    { header: this.i18n.t('contoVendita.col.rientrata'), field: 'rientrata',   width: 10 },
    { header: this.i18n.t('contoVendita.col.fuori'),     field: 'fuori',       width: 10 },
    { header: this.i18n.t('contoVendita.col.valore'),    field: 'valore',      width: 14 },
  ];

  ngOnInit() {
    const vs = this.viewState.read<any>('conto-vendita');
    if (vs?.vista === 'cliente' || vs?.vista === 'prodotto') this.vista = vs.vista;
    this.load();
  }

  load() {
    this.loading = true;
    this.errore = false;
    this.ds.getContoVendita().subscribe({
      next: v => { this.voci = v; this.loading = false; },
      error: () => { this.errore = true; this.loading = false; },
    });
  }

  salvaVista() { this.viewState.write('conto-vendita', { vista: this.vista }); }

  /** Voci che passano la ricerca (cliente, codice, descrizione, variante, numero DDT). */
  get filtrate(): VoceContoVendita[] {
    const q = this.cerca.trim().toLowerCase();
    if (!q) return this.voci;
    return this.voci.filter(v =>
      [v.clienteNome, v.codice, v.descrizione, v.variante, ...v.ddt.map(d => d.numero)]
        .some(x => (x ?? '').toLowerCase().includes(q)));
  }

  get gruppi(): Gruppo[] {
    const perCliente = this.vista === 'cliente';
    const mappa = new Map<string, VoceContoVendita[]>();
    for (const v of this.filtrate) {
      const k = perCliente
        ? `c${v.clienteId}`
        : (v.prodottoId != null ? `p${v.prodottoId}-${v.variante}` : `d${v.descrizione.trim().toLowerCase()}`);
      if (!mappa.has(k)) mappa.set(k, []);
      mappa.get(k)!.push(v);
    }
    const gruppi: Gruppo[] = [...mappa.entries()].map(([chiave, voci]) => {
      const v0 = voci[0];
      const titolo = perCliente
        ? v0.clienteNome
        : [v0.codice, v0.descrizione].filter(Boolean).join(' — ') + (v0.variante ? ` · ${v0.variante}` : '');
      const sottotitolo = perCliente
        ? this.i18n.t('contoVendita.nProdotti', { n: voci.length })
        : this.i18n.t('contoVendita.nClienti', { n: voci.length });
      return {
        chiave, titolo, sottotitolo,
        voci: perCliente ? voci : [...voci].sort((a, b) => b.fuori - a.fuori),
        fuori: voci.reduce((s, v) => s + v.fuori, 0),
        valore: voci.reduce((s, v) => s + v.valore, 0),
        primaData: voci.map(v => v.primaData).sort()[0] ?? '',
      };
    });
    // Per cliente in ordine alfabetico; per prodotto prima quelli con più merce fuori.
    return perCliente
      ? gruppi.sort((a, b) => a.titolo.localeCompare(b.titolo))
      : gruppi.sort((a, b) => b.fuori - a.fuori);
  }

  get numClienti(): number { return new Set(this.voci.map(v => v.clienteId)).size; }
  get totFuori(): number { return this.voci.reduce((s, v) => s + v.fuori, 0); }
  get totValore(): number { return this.voci.reduce((s, v) => s + v.valore, 0); }

  fmtQ(n: number): string { return new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3 }).format(n); }

  apriDdt(id: number) { this.router.navigate(['/ddt'], { state: { apriDdt: id } }); }
}
