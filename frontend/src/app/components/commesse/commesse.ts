import { Component, OnInit, AfterViewInit, ViewChild, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatMenuModule } from '@angular/material/menu';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatTabsModule } from '@angular/material/tabs';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { Cliente, Commessa, CommessaCosto, CommessaDettaglio, CommessaStato } from '../../models';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
import { TPipe } from '../../pipes/t.pipe';
import { isoOggi } from '../../utils/data-locale';
import { ChiusuraProtettaService } from '../../services/chiusura-protetta.service';

const STATI_COMMESSA: CommessaStato[] = ['APERTA', 'IN_CORSO', 'SOSPESA', 'CONCLUSA', 'ANNULLATA'];

// ── Dialog Crea / Modifica Commessa ──────────────────────────────────────────
@Component({
  selector: 'app-commessa-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatSelectModule, TPipe,
  ],
  template: `
    <mat-dialog-content style="min-width:440px;max-width:600px">
      <div class="dialog-hero">
        <div class="dialog-hero-icon"><mat-icon>work_outline</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ (form.id ? 'commesse.dialog.editTitle' : 'commesse.dialog.newTitle') | t }}</span>
          <span class="dialog-hero-sub">{{ 'commesse.dialog.sub' | t }}</span>
        </div>
      </div>

      <mat-form-field class="campo-principale" style="width:100%;margin-top:8px" appearance="outline">
        <mat-label>{{ 'commesse.field.nome' | t }}</mat-label>
        <input matInput [(ngModel)]="form.nome" required cdkFocusInitial [placeholder]="'commesse.field.nomePh' | t">
      </mat-form-field>

      <div class="form-row">
        <mat-form-field style="flex:1" appearance="outline">
          <mat-label>{{ 'commesse.field.codice' | t }}</mat-label>
          <input matInput [(ngModel)]="form.codice" [placeholder]="'commesse.field.codicePh' | t">
          <mat-hint>{{ 'commesse.field.codiceHint' | t }}</mat-hint>
        </mat-form-field>
        <mat-form-field style="flex:1" appearance="outline">
          <mat-label>{{ 'commesse.field.stato' | t }}</mat-label>
          <mat-select [(ngModel)]="form.stato">
            @for (st of stati; track st) {
              <mat-option [value]="st">{{ ('commesse.stato.' + st.toLowerCase()) | t }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>

      <div class="form-row">
        <mat-form-field style="flex:1.6" appearance="outline">
          <mat-label>{{ 'commesse.field.cliente' | t }}</mat-label>
          <mat-select [(ngModel)]="form.clienteId">
            <mat-option [value]="null">{{ 'commesse.field.nessunCliente' | t }}</mat-option>
            @for (c of data.clienti; track c.id) {
              <mat-option [value]="c.id">{{ c.ragioneSociale }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field style="flex:1" appearance="outline">
          <mat-label>{{ 'commesse.field.budget' | t }}</mat-label>
          <input matInput type="number" min="0" step="100" [(ngModel)]="form.budget">
          <span matTextSuffix>€</span>
        </mat-form-field>
      </div>

      <div class="form-row">
        <mat-form-field style="flex:1" appearance="outline">
          <mat-label>{{ 'commesse.field.dataInizio' | t }}</mat-label>
          <input matInput type="date" [(ngModel)]="form.dataInizio">
        </mat-form-field>
        <mat-form-field style="flex:1" appearance="outline">
          <mat-label>{{ 'commesse.field.dataFinePrevista' | t }}</mat-label>
          <input matInput type="date" [(ngModel)]="form.dataFinePrevista">
        </mat-form-field>
      </div>

      <mat-form-field style="width:100%" appearance="outline">
        <mat-label>{{ 'commesse.field.note' | t }}</mat-label>
        <textarea matInput rows="3" [(ngModel)]="form.note"></textarea>
      </mat-form-field>
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'comune.annulla' | t }}</button>
      <button mat-flat-button color="primary" [disabled]="!form.nome.trim()" (click)="save()">
        <mat-icon>save</mat-icon> {{ 'comune.salva' | t }}
      </button>
    </mat-dialog-actions>
  `,
})
export class CommessaDialogComponent {
  readonly stati = STATI_COMMESSA;
  form: {
    id?: number;
    codice: string;
    nome: string;
    clienteId: number | null;
    stato: CommessaStato;
    dataInizio: string;
    dataFinePrevista: string;
    budget: number;
    note: string;
  };

  constructor(
    public dialogRef: MatDialogRef<CommessaDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: { commessa?: Commessa; clienti: Cliente[] },
  ) {
    const c = data.commessa;
    this.form = {
      id: c?.id,
      codice: c?.codice || '',
      nome: c?.nome || '',
      clienteId: c?.clienteId ?? null,
      stato: c?.stato || 'IN_CORSO',
      dataInizio: c?.dataInizio || isoOggi(),
      dataFinePrevista: c?.dataFinePrevista || '',
      budget: c?.budget ?? 0,
      note: c?.note || '',
    };
  }

  save() {
    if (!this.form.nome.trim()) return;
    this.dialogRef.close({ ...this.form, nome: this.form.nome.trim(), codice: this.form.codice.trim() });
  }
}

// ── Dialog Dettaglio & Marginalità Commessa ──────────────────────────────────
@Component({
  selector: 'app-commessa-dettaglio-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatSelectModule, MatTabsModule, MatTooltipModule, TPipe,
  ],
  template: `
    <mat-dialog-content style="min-width:640px;max-width:860px">
      <div class="dialog-hero">
        <div class="dialog-hero-icon"><mat-icon>analytics</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ detail?.codice }} · {{ detail?.nome }}</span>
          <span class="dialog-hero-sub">
            {{ detail?.clienteNome || ('commesse.field.nessunCliente' | t) }}
            @if (detail?.stato) { · {{ ('commesse.stato.' + detail!.stato.toLowerCase()) | t }} }
          </span>
        </div>
      </div>
      @if (detail) {
        <div class="cm-kpi-strip">
          <div class="cm-kpi">
            <span class="cm-kpi-lbl">{{ 'commesse.kpi.ricavi' | t }}</span>
            <span class="cm-kpi-val is-pos">{{ detail.ricavi | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
          </div>
          <div class="cm-kpi">
            <span class="cm-kpi-lbl">{{ 'commesse.kpi.costiAcquisti' | t }}</span>
            <span class="cm-kpi-val">{{ detail.costiAcquisti | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
          </div>
          <div class="cm-kpi">
            <span class="cm-kpi-lbl">{{ 'commesse.kpi.costiDiretti' | t }}</span>
            <span class="cm-kpi-val">{{ detail.costiDiretti | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
          </div>
          <div class="cm-kpi" [class.is-profit]="(detail.margine ?? 0) >= 0" [class.is-loss]="(detail.margine ?? 0) < 0">
            <span class="cm-kpi-lbl">{{ 'commesse.kpi.margine' | t }}</span>
            <span class="cm-kpi-val">
              {{ detail.margine | currency:'EUR':'symbol':'1.2-2':'it' }}
              <small>({{ detail.marginePerc | number:'1.0-1':'it' }}%)</small>
            </span>
          </div>
        </div>

        @if ((detail.budget ?? 0) > 0) {
          <div class="cm-budget-bar">
            <div class="cm-budget-head">
              <span>{{ 'commesse.field.budget' | t }}: <strong>{{ detail.budget | currency:'EUR':'symbol':'1.2-2':'it' }}</strong></span>
              <span>{{ 'commesse.detail.costiSuBudget' | t }}: <strong>{{ budgetPerc | number:'1.0-0':'it' }}%</strong></span>
            </div>
            <div class="cm-budget-track">
              <div class="cm-budget-fill" [class.is-over]="budgetPerc > 100" [style.width.%]="Math.min(100, budgetPerc)"></div>
            </div>
          </div>
        }

        <mat-tab-group animationDuration="0ms">
          <mat-tab [label]="i18n.t('commesse.detail.tabCosti') + ' (' + detail.costi.length + ')'">
            <div class="cm-add-costo">
              <mat-form-field style="width:130px" appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'commesse.costo.data' | t }}</mat-label>
                <input matInput type="date" [(ngModel)]="nuovoCosto.data">
              </mat-form-field>
              <mat-form-field style="width:120px" appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'commesse.costo.tipo' | t }}</mat-label>
                <mat-select [(ngModel)]="nuovoCosto.tipo">
                  <mat-option value="ORE">{{ 'commesse.costo.tipoOre' | t }}</mat-option>
                  <mat-option value="SPESA">{{ 'commesse.costo.tipoSpesa' | t }}</mat-option>
                  <mat-option value="MATERIALE">{{ 'commesse.costo.tipoMateriale' | t }}</mat-option>
                  <mat-option value="ALTRO">{{ 'commesse.costo.tipoAltro' | t }}</mat-option>
                </mat-select>
              </mat-form-field>
              <mat-form-field style="flex:1.6;min-width:160px" appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'commesse.costo.descrizione' | t }}</mat-label>
                <input matInput [(ngModel)]="nuovoCosto.descrizione" [placeholder]="'commesse.costo.descrizionePh' | t">
              </mat-form-field>
              <mat-form-field style="width:76px" appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'commesse.costo.qta' | t }}</mat-label>
                <input matInput type="number" min="0.25" step="0.5" [(ngModel)]="nuovoCosto.quantita">
              </mat-form-field>
              <mat-form-field style="width:96px" appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'commesse.costo.costoUnit' | t }}</mat-label>
                <input matInput type="number" min="0" step="1" [(ngModel)]="nuovoCosto.costoUnitario">
                <span matTextSuffix>€</span>
              </mat-form-field>
              <button mat-flat-button color="primary" type="button"
                      [disabled]="!nuovoCosto.descrizione.trim() || savingCosto"
                      (click)="aggiungiCosto()">
                <mat-icon>add</mat-icon> {{ 'commesse.costo.aggiungi' | t }}
              </button>
            </div>

            @if (detail.costi.length) {
              <table class="cm-sub-table">
                <thead>
                  <tr>
                    <th>{{ 'commesse.costo.data' | t }}</th>
                    <th>{{ 'commesse.costo.tipo' | t }}</th>
                    <th>{{ 'commesse.costo.descrizione' | t }}</th>
                    <th class="num">{{ 'commesse.costo.qta' | t }}</th>
                    <th class="num">{{ 'commesse.costo.costoUnit' | t }}</th>
                    <th class="num">{{ 'commesse.costo.totale' | t }}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (c of detail.costi; track c.id) {
                    <tr>
                      <td>{{ c.data | date:'dd/MM/yyyy' }}</td>
                      <td><span class="cm-type-pill">{{ c.tipo }}</span></td>
                      <td>{{ c.descrizione }}</td>
                      <td class="num">{{ c.quantita | number:'1.0-2':'it' }}</td>
                      <td class="num">{{ c.costoUnitario | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                      <td class="num"><strong>{{ c.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</strong></td>
                      <td class="num">
                        <button mat-icon-button type="button" color="warn"
                                [matTooltip]="'comune.elimina' | t" [attr.aria-label]="'comune.elimina' | t"
                                (click)="eliminaCosto(c)">
                          <mat-icon>delete_outline</mat-icon>
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="cm-empty-sub">{{ 'commesse.detail.noCosti' | t }}</p>
            }
          </mat-tab>

          <mat-tab [label]="i18n.t('commesse.detail.tabDocumenti') + ' (' + detail.documenti.length + ')'">
            @if (detail.documenti.length) {
              <table class="cm-sub-table">
                <thead>
                  <tr>
                    <th>{{ 'commesse.doc.tipo' | t }}</th>
                    <th>{{ 'commesse.doc.numero' | t }}</th>
                    <th>{{ 'commesse.doc.data' | t }}</th>
                    <th>{{ 'commesse.doc.stato' | t }}</th>
                    <th class="num">{{ 'commesse.doc.imponibile' | t }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (d of detail.documenti; track d.tipo + '-' + d.id) {
                    <tr class="clickable-row" (click)="vaiADocumento(d.tipo)">
                      <td><span class="cm-doc-pill" [class]="'is-' + d.tipo.toLowerCase()">{{ d.tipo }}</span></td>
                      <td><strong>{{ d.numero }}</strong></td>
                      <td>{{ d.data ? (d.data | date:'dd/MM/yyyy') : '—' }}</td>
                      <td>{{ d.stato }}</td>
                      <td class="num"><strong>{{ d.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</strong></td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="cm-empty-sub">{{ 'commesse.detail.noDocumenti' | t }}</p>
            }
          </mat-tab>
        </mat-tab-group>
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-flat-button color="primary" [mat-dialog-close]="changed">{{ 'comune.chiudi' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .cm-kpi-strip {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px;
    }
    .cm-kpi {
      padding: 10px 12px; border-radius: var(--radius-md);
      background: var(--bg-subtle); border: 1px solid var(--border-subtle);
      display: flex; flex-direction: column; gap: 2px;
    }
    .cm-kpi.is-profit { background: var(--success-soft); border-color: color-mix(in srgb, var(--success) 35%, var(--border)); }
    .cm-kpi.is-loss { background: var(--danger-soft); border-color: color-mix(in srgb, var(--danger) 35%, var(--border)); }
    .cm-kpi-lbl { font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--text-tertiary); }
    .cm-kpi-val { font-size: 16px; font-weight: 700; color: var(--text-primary); }
    .cm-kpi-val.is-pos { color: var(--primary); }
    .cm-kpi.is-profit .cm-kpi-val { color: var(--success-on); }
    .cm-kpi.is-loss .cm-kpi-val { color: var(--danger-on); }
    .cm-kpi-val small { font-size: 12px; font-weight: 600; opacity: .85; }
    .cm-budget-bar { margin-bottom: 14px; }
    .cm-budget-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
    .cm-budget-track { height: 7px; border-radius: 99px; background: var(--bg-subtle); border: 1px solid var(--border-subtle); overflow: hidden; }
    .cm-budget-fill { height: 100%; background: var(--primary); border-radius: 99px; transition: width .2s ease; }
    .cm-budget-fill.is-over { background: var(--danger); }
    .cm-add-costo {
      display: flex; gap: 8px; flex-wrap: wrap; align-items: center;
      padding: 12px 0; border-bottom: 1px solid var(--border-subtle);
    }
    .cm-sub-table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
    .cm-sub-table th {
      text-align: left; padding: 7px 8px; font-size: 11px; text-transform: uppercase;
      color: var(--text-tertiary); border-bottom: 1px solid var(--border-subtle);
    }
    .cm-sub-table td { padding: 7px 8px; border-bottom: 1px solid var(--border-subtle); color: var(--text-primary); }
    .cm-sub-table th.num, .cm-sub-table td.num { text-align: right; }
    .cm-type-pill, .cm-doc-pill {
      display: inline-block; padding: 2px 7px; border-radius: 99px;
      font-size: 10px; font-weight: 700; background: var(--bg-subtle); color: var(--text-secondary);
    }
    .cm-doc-pill.is-fattura { background: var(--success-soft); color: var(--success-on); }
    .cm-doc-pill.is-acquisto { background: var(--danger-soft); color: var(--danger-on); }
    .cm-doc-pill.is-ddt, .cm-doc-pill.is-ordine { background: var(--info-soft); color: var(--info-on); }
    .clickable-row { cursor: pointer; }
    .clickable-row:hover { background: var(--bg-subtle); }
    .cm-empty-sub { padding: 24px 8px; text-align: center; color: var(--text-tertiary); font-size: 13px; }
  `],
})
export class CommessaDettaglioDialogComponent implements OnInit {
  private chiusura = inject(ChiusuraProtettaService);
  readonly Math = Math;
  i18n = inject(I18nService);
  private ds = inject(DataService);
  private snack = inject(MatSnackBar);
  private router = inject(Router);

  detail: CommessaDettaglio | null = null;
  changed = false;
  savingCosto = false;
  nuovoCosto = {
    data: isoOggi(),
    tipo: 'ORE' as 'ORE' | 'SPESA' | 'MATERIALE' | 'ALTRO',
    descrizione: '',
    quantita: 1,
    costoUnitario: 0,
  };

  get budgetPerc(): number {
    if (!this.detail || !(this.detail.budget && this.detail.budget > 0)) return 0;
    return ((this.detail.costiTotali ?? 0) / this.detail.budget) * 100;
  }

  constructor(
    public dialogRef: MatDialogRef<CommessaDettaglioDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: { id: number },
  ) {}

  ngOnInit() { this.reload(); }

  reload() {
    this.ds.getCommessa(this.data.id).subscribe({
      next: d => { this.detail = d; },
      error: () => this.snack.open(this.i18n.t('commesse.msg.erroreCaricamento'), '', { duration: 3000 }),
    });
  }

  aggiungiCosto() {
    if (!this.nuovoCosto.descrizione.trim() || this.savingCosto) return;
    this.savingCosto = true;
    this.ds.addCommessaCosto(this.data.id, {
      data: this.nuovoCosto.data,
      tipo: this.nuovoCosto.tipo,
      descrizione: this.nuovoCosto.descrizione.trim(),
      quantita: Number(this.nuovoCosto.quantita) || 1,
      costoUnitario: Number(this.nuovoCosto.costoUnitario) || 0,
    }).subscribe({
      next: () => {
        this.savingCosto = false;
        this.changed = true;
        this.nuovoCosto.descrizione = '';
        this.nuovoCosto.quantita = 1;
        this.nuovoCosto.costoUnitario = 0;
        this.chiusura.salvato(this.dialogRef);
        this.reload();
      },
      error: err => {
        this.savingCosto = false;
        this.snack.open(err?.error?.error || this.i18n.t('commesse.msg.erroreSalvataggio'), '', { duration: 3000 });
      },
    });
  }

  eliminaCosto(c: CommessaCosto) {
    if (!c.id) return;
    this.ds.deleteCommessaCosto(this.data.id, c.id).subscribe({
      next: () => { this.changed = true; this.reload(); },
      error: () => this.snack.open(this.i18n.t('commesse.msg.erroreEliminazione'), '', { duration: 3000 }),
    });
  }

  vaiADocumento(tipo: string) {
    const map: Record<string, string> = {
      PREVENTIVO: '/preventivi',
      ORDINE: '/ordini',
      DDT: '/ddt',
      FATTURA: '/fatture',
      ACQUISTO: '/acquisti',
    };
    const route = map[tipo];
    if (!route) return;
    this.dialogRef.close(this.changed);
    this.router.navigate([route]);
  }
}

// ── Pagina Commesse / Progetti ───────────────────────────────────────────────
@Component({
  selector: 'app-commesse',
  standalone: true,
  imports: [
    MatMenuModule, MatButtonToggleModule,
    CommonModule, FormsModule,
    MatTableModule, MatSortModule, MatPaginatorModule,
    MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatSelectModule, MatTooltipModule, MatSnackBarModule, MatDialogModule,
    EmptyStateComponent, TPipe,
  ],
  templateUrl: './commesse.html',
  styleUrl: './commesse.scss',
})
export class CommesseComponent implements OnInit, AfterViewInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  i18n = inject(I18nService);
  private confirm = inject(ConfirmService);

  commesse: Commessa[] = [];
  clienti: Cliente[] = [];
  dataSource = new MatTableDataSource<Commessa>();
  displayedColumns = ['codice', 'cliente', 'stato', 'ricavi', 'costi', 'margine', 'documenti', 'azioni'];

  filtroTesto = '';
  filtroStato: '' | CommessaStato = '';

  @ViewChild(MatSort) sort!: MatSort;
  @ViewChild(MatPaginator) paginator!: MatPaginator;

  get numAttive(): number {
    return this.commesse.filter(c => c.stato === 'APERTA' || c.stato === 'IN_CORSO').length;
  }
  get totRicavi(): number {
    return this.commesse.reduce((s, c) => s + (c.ricavi || 0), 0);
  }
  get totCosti(): number {
    return this.commesse.reduce((s, c) => s + (c.costiTotali || 0), 0);
  }
  get totMargine(): number {
    return this.totRicavi - this.totCosti;
  }
  get totMarginePerc(): number {
    return this.totRicavi > 0.005 ? (this.totMargine / this.totRicavi) * 100 : 0;
  }

  constructor(
    private ds: DataService,
    private dialog: MatDialog,
    private snack: MatSnackBar,
  ) {}

  ngOnInit() {
    this.load();
    this.ds.getClienti().subscribe({
      next: list => { this.clienti = list; },
      error: () => {},
    });
  }

  ngAfterViewInit() {
    this.dataSource.sort = this.sort;
    this.dataSource.paginator = this.paginator;
    this.dataSource.sortingDataAccessor = (item, prop) => {
      switch (prop) {
        case 'cliente':   return (item.clienteNome || '').toLowerCase();
        case 'ricavi':    return item.ricavi ?? 0;
        case 'costi':     return item.costiTotali ?? 0;
        case 'margine':   return item.margine ?? 0;
        case 'documenti': return item.numDocumenti ?? 0;
        default:          return (item as any)[prop] ?? '';
      }
    };
  }

  load() {
    this.caricamentoKo = false;
    this.ds.getCommesse().subscribe({
      next: list => {
        this.commesse = list;
        this.applyFilters();
      },
      error: () => {
        this.caricamentoKo = true;
        this.commesse = [];
        this.applyFilters();
      },
    });
  }

  applyFilters() {
    const q = this.filtroTesto.trim().toLowerCase();
    this.dataSource.data = this.commesse.filter(c => {
      if (this.filtroStato && c.stato !== this.filtroStato) return false;
      if (q) {
        const hay = `${c.codice} ${c.nome} ${c.clienteNome || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (this.paginator) this.paginator.firstPage();
  }

  setFiltroStato(st: '' | CommessaStato) {
    this.filtroStato = st;
    this.applyFilters();
  }

  openDialog(commessa?: Commessa) {
    const ref = this.dialog.open(CommessaDialogComponent, {
      width: '560px',
      maxWidth: '96vw',
      data: { commessa, clienti: this.clienti },
    });
    ref.afterClosed().subscribe(res => {
      if (!res) return;
      const done = () => {
        this.snack.open(this.i18n.t(res.id ? 'commesse.msg.aggiornata' : 'commesse.msg.creata'), '', { duration: 2500 });
        this.load();
      };
      const fail = (err: any) => this.snack.open(err?.error?.error || this.i18n.t('commesse.msg.erroreSalvataggio'), '', { duration: 3500 });
      if (res.id) {
        this.ds.updateCommessa(res.id, res).subscribe({ next: done, error: fail });
      } else {
        this.ds.createCommessa(res).subscribe({ next: done, error: fail });
      }
    });
  }

  openDettaglio(c: Commessa) {
    if (!c.id) return;
    const ref = this.dialog.open(CommessaDettaglioDialogComponent, {
      width: '820px',
      maxWidth: '96vw',
      data: { id: c.id },
    });
    ref.afterClosed().subscribe(changed => {
      if (changed) this.load();
    });
  }

  async deleteCommessa(c: Commessa) {
    if (!c.id) return;
    if (!await this.confirm.ask(this.i18n.t('commesse.msg.confermaElimina', { nome: c.nome }))) return;
    this.ds.deleteCommessa(c.id).subscribe({
      next: () => {
        this.snack.open(this.i18n.t('commesse.msg.eliminata'), '', { duration: 2500 });
        this.load();
      },
      error: () => this.snack.open(this.i18n.t('commesse.msg.erroreEliminazione'), '', { duration: 3000 }),
    });
  }
}
