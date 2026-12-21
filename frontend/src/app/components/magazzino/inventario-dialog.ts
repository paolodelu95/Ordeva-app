import { Component, OnInit, AfterViewInit, ViewChild, ElementRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { ConfirmService } from '../shared/confirm-dialog';
import { InventarioFoglioRiga, InventarioEsito } from '../../models';
import { TPipe } from '../../pipes/t.pipe';
import { isoOggi } from '../../utils/data-locale';

interface RigaConta extends InventarioFoglioRiga {
  key: string;
  contato: number | null;
}

@Component({
  selector: 'app-inventario-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatSelectModule, MatTooltipModule,
    MatProgressSpinnerModule, MatSnackBarModule, TPipe,
  ],
  template: `
    <mat-dialog-content class="inv-content">
      <div class="dialog-hero">
        <div class="dialog-hero-icon"><mat-icon>fact_check</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ 'inventario.title' | t }}</span>
          <span class="dialog-hero-sub">{{ 'inventario.sub' | t }}</span>
        </div>
        <button mat-stroked-button type="button" (click)="esportaCsv()" [disabled]="!righe.length"
                [matTooltip]="'inventario.esportaCsvTooltip' | t">
          <mat-icon>download</mat-icon> CSV
        </button>
      </div>
      @if (loading) {
        <div class="inv-loading"><mat-spinner diameter="32"></mat-spinner></div>
      } @else {
        <!-- KPI strip live -->
        <div class="inv-kpi-strip">
          <div class="inv-kpi">
            <span class="inv-kpi-lbl">{{ 'inventario.kpi.contati' | t }}</span>
            <span class="inv-kpi-val">{{ numContati }} <small>/ {{ righe.length }}</small></span>
          </div>
          <div class="inv-kpi">
            <span class="inv-kpi-lbl">{{ 'inventario.kpi.differenze' | t }}</span>
            <span class="inv-kpi-val" [class.is-warn]="numDifferenze > 0">{{ numDifferenze }}</span>
          </div>
          <div class="inv-kpi" [class.is-pos]="deltaPezziTot > 0" [class.is-neg]="deltaPezziTot < 0">
            <span class="inv-kpi-lbl">{{ 'inventario.kpi.deltaPezzi' | t }}</span>
            <span class="inv-kpi-val">{{ deltaPezziTot > 0 ? '+' : '' }}{{ deltaPezziTot | number:'1.0-3':'it' }}</span>
          </div>
          <div class="inv-kpi" [class.is-pos]="deltaValoreTot > 0" [class.is-neg]="deltaValoreTot < 0">
            <span class="inv-kpi-lbl">{{ 'inventario.kpi.deltaValore' | t }}</span>
            <span class="inv-kpi-val">{{ deltaValoreTot > 0 ? '+' : '' }}{{ deltaValoreTot | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
          </div>
        </div>

        <!-- Barra scanner + filtri -->
        <div class="inv-toolbar">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="inv-scan-field">
            <mat-icon matPrefix>qr_code_scanner</mat-icon>
            <mat-label>{{ 'inventario.scannerLabel' | t }}</mat-label>
            <input #scanInput matInput [(ngModel)]="scanCode"
                   (keyup.enter)="onScanEnter()"
                   [placeholder]="'inventario.scannerPh' | t">
            <button mat-icon-button matSuffix type="button"
                    [disabled]="!scanCode.trim()"
                    [matTooltip]="'inventario.scannerAdd' | t" [attr.aria-label]="'inventario.scannerAdd' | t"
                    (click)="onScanEnter()">
              <mat-icon>add_circle_outline</mat-icon>
            </button>
          </mat-form-field>

          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="inv-filter-cat">
            <mat-label>{{ 'inventario.categoria' | t }}</mat-label>
            <mat-select [(ngModel)]="filtroCategoria">
              <mat-option value="">{{ 'inventario.tutteCategorie' | t }}</mat-option>
              @for (cat of categorie; track cat) {
                <mat-option [value]="cat">{{ cat }}</mat-option>
              }
            </mat-select>
          </mat-form-field>

          <div class="inv-pills">
            <button type="button" class="inv-pill" [class.active]="filtroVista === 'tutti'" (click)="filtroVista = 'tutti'">
              {{ 'inventario.vista.tutti' | t }}
            </button>
            <button type="button" class="inv-pill" [class.active]="filtroVista === 'contati'" (click)="filtroVista = 'contati'">
              {{ 'inventario.vista.contati' | t }} ({{ numContati }})
            </button>
            <button type="button" class="inv-pill" [class.active]="filtroVista === 'differenze'" (click)="filtroVista = 'differenze'">
              {{ 'inventario.vista.differenze' | t }} ({{ numDifferenze }})
            </button>
          </div>
        </div>

        <!-- Tabella foglio conta -->
        <div class="inv-table-wrap">
          <table class="inv-table">
            <thead>
              <tr>
                <th>{{ 'inventario.col.articolo' | t }}</th>
                <th>{{ 'inventario.col.categoria' | t }}</th>
                <th class="num">{{ 'inventario.col.teorico' | t }}</th>
                <th class="center">{{ 'inventario.col.contato' | t }}</th>
                <th class="num">{{ 'inventario.col.deltaPz' | t }}</th>
                <th class="num">{{ 'inventario.col.deltaVal' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (r of righeFiltrate; track r.key) {
                <tr [class.is-flash]="r.key === lastScanKey"
                    [class.is-diff]="hasDiff(r)"
                    [class.is-counted]="r.contato !== null">
                  <td>
                    <div class="inv-art-code">
                      <strong>{{ r.codice }}</strong>
                      @if (r.taglia || r.colore) {
                        <span class="inv-var-chip">{{ varianteLabel(r) }}</span>
                      }
                      @if (r.barcode) {
                        <span class="inv-bc">{{ r.barcode }}</span>
                      }
                    </div>
                    @if (r.descrizione) {
                      <div class="inv-art-desc">{{ r.descrizione }}</div>
                    }
                  </td>
                  <td><span class="inv-cat">{{ r.categoria || '—' }}</span></td>
                  <td class="num">
                    <strong>{{ r.giacenza | number:'1.0-3':'it' }}</strong>
                    <small class="inv-um">{{ r.unitaMisura }}</small>
                  </td>
                  <td class="center">
                    <div class="inv-qty-ctrl">
                      <button mat-icon-button type="button"
                              [matTooltip]="'inventario.diminuisci' | t" [attr.aria-label]="'inventario.diminuisci' | t"
                              (click)="adjust(r, -1)">
                        <mat-icon>remove</mat-icon>
                      </button>
                      <input type="number" min="0" step="1" class="inv-qty-input"
                             [ngModel]="r.contato"
                             (ngModelChange)="setContato(r, $event)"
                             [placeholder]="'—'">
                      <button mat-icon-button type="button"
                              [matTooltip]="'inventario.aumenta' | t" [attr.aria-label]="'inventario.aumenta' | t"
                              (click)="adjust(r, 1)">
                        <mat-icon>add</mat-icon>
                      </button>
                      <button mat-icon-button type="button"
                              [matTooltip]="'inventario.confermaTeorico' | t" [attr.aria-label]="'inventario.confermaTeorico' | t"
                              (click)="r.contato = r.giacenza">
                        <mat-icon>done</mat-icon>
                      </button>
                    </div>
                  </td>
                  <td class="num">
                    @if (r.contato !== null) {
                      <span class="inv-delta" [class.is-pos]="deltaPz(r) > 0" [class.is-neg]="deltaPz(r) < 0">
                        {{ deltaPz(r) > 0 ? '+' : '' }}{{ deltaPz(r) | number:'1.0-3':'it' }}
                      </span>
                    } @else {
                      <span class="inv-muted">—</span>
                    }
                  </td>
                  <td class="num">
                    @if (r.contato !== null) {
                      <span class="inv-delta" [class.is-pos]="deltaVal(r) > 0" [class.is-neg]="deltaVal(r) < 0">
                        {{ deltaVal(r) > 0 ? '+' : '' }}{{ deltaVal(r) | currency:'EUR':'symbol':'1.2-2':'it' }}
                      </span>
                    } @else {
                      <span class="inv-muted">—</span>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="6" class="inv-empty">{{ 'inventario.nessunArticolo' | t }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <!-- Parametri sessione -->
        <div class="inv-meta-row">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" style="width:160px">
            <mat-label>{{ 'inventario.data' | t }}</mat-label>
            <input matInput type="date" [(ngModel)]="dataInventario">
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" style="flex:1">
            <mat-label>{{ 'inventario.noteSessione' | t }}</mat-label>
            <input matInput [(ngModel)]="noteSessione" [placeholder]="'inventario.noteSessionePh' | t">
          </mat-form-field>
        </div>
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="precompilaTeorico()" [disabled]="!righe.length || saving">
        <mat-icon>playlist_add_check</mat-icon> {{ 'inventario.copiaTeorici' | t }}
      </button>
      <span style="flex:1"></span>
      <button mat-button mat-dialog-close [disabled]="saving">{{ 'comune.annulla' | t }}</button>
      <button mat-flat-button color="primary" type="button"
              [disabled]="numDifferenze === 0 || saving"
              (click)="applica()">
        <mat-icon>check_circle</mat-icon>
        {{ 'inventario.applicaBtn' | t:{ n: numDifferenze } }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .inv-content { min-width: 720px; max-width: 1020px; display: flex; flex-direction: column; gap: 12px; }
    .inv-loading { display: flex; justify-content: center; padding: 48px; }
    .inv-kpi-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
    .inv-kpi {
      padding: 10px 12px; border-radius: var(--radius-md);
      background: var(--bg-subtle); border: 1px solid var(--border-subtle);
      display: flex; flex-direction: column; gap: 2px;
    }
    .inv-kpi.is-pos { background: var(--success-soft); border-color: color-mix(in srgb, var(--success) 35%, var(--border)); }
    .inv-kpi.is-neg { background: var(--danger-soft); border-color: color-mix(in srgb, var(--danger) 35%, var(--border)); }
    .inv-kpi-lbl { font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--text-tertiary); }
    .inv-kpi-val { font-size: 18px; font-weight: 700; color: var(--text-primary); }
    .inv-kpi-val small { font-size: 13px; font-weight: 500; color: var(--text-tertiary); }
    .inv-kpi-val.is-warn { color: var(--warning-on); }
    .inv-kpi.is-pos .inv-kpi-val { color: var(--success-on); }
    .inv-kpi.is-neg .inv-kpi-val { color: var(--danger-on); }
    .inv-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .inv-scan-field { flex: 1.4; min-width: 240px; }
    .inv-filter-cat { width: 170px; }
    .inv-pills { display: flex; gap: 6px; flex-wrap: wrap; }
    .inv-pill {
      padding: 6px 11px; border-radius: 99px; border: 1px solid var(--border);
      background: var(--bg-surface); color: var(--text-secondary);
      font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .inv-pill.active { background: var(--primary); border-color: var(--primary); color: var(--primary-on); }
    .inv-table-wrap {
      max-height: 46vh; overflow-y: auto; border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md); background: var(--bg-surface);
    }
    .inv-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .inv-table th {
      position: sticky; top: 0; z-index: 1; background: var(--bg-subtle);
      text-align: left; padding: 8px 10px; font-size: 11px; font-weight: 700;
      text-transform: uppercase; color: var(--text-tertiary);
      border-bottom: 1px solid var(--border);
    }
    .inv-table td { padding: 7px 10px; border-bottom: 1px solid var(--border-subtle); color: var(--text-primary); }
    .inv-table th.num, .inv-table td.num { text-align: right; }
    .inv-table th.center, .inv-table td.center { text-align: center; }
    .inv-table tr.is-diff { background: color-mix(in srgb, var(--warning-soft) 45%, var(--bg-surface)); }
    .inv-table tr.is-flash { background: var(--success-soft) !important; transition: background .4s ease; }
    .inv-art-code { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .inv-art-desc { font-size: 12px; color: var(--text-secondary); margin-top: 1px; }
    .inv-var-chip {
      padding: 1px 6px; border-radius: 99px; font-size: 10px; font-weight: 700;
      background: var(--info-soft); color: var(--info-on);
    }
    .inv-bc { font-family: var(--font-mono, monospace); font-size: 11px; color: var(--text-tertiary); }
    .inv-cat { font-size: 12px; color: var(--text-secondary); }
    .inv-um { margin-left: 3px; color: var(--text-tertiary); }
    .inv-qty-ctrl { display: inline-flex; align-items: center; gap: 2px; }
    .inv-qty-input {
      width: 68px; text-align: center; padding: 5px 6px; border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong); background: var(--bg-surface);
      color: var(--text-primary); font-size: 13px; font-weight: 600;
    }
    .inv-delta { font-weight: 700; color: var(--text-secondary); }
    .inv-delta.is-pos { color: var(--success-on); }
    .inv-delta.is-neg { color: var(--danger-on); }
    .inv-muted { color: var(--text-tertiary); }
    .inv-empty { text-align: center; padding: 32px; color: var(--text-tertiary); }
    .inv-meta-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding-top: 4px; }
  `],
})
export class InventarioDialogComponent implements OnInit, AfterViewInit {
  i18n = inject(I18nService);
  private ds = inject(DataService);
  private snack = inject(MatSnackBar);
  private confirm = inject(ConfirmService);

  @ViewChild('scanInput') scanInputRef?: ElementRef<HTMLInputElement>;

  loading = true;
  saving = false;
  righe: RigaConta[] = [];
  scanCode = '';
  filtroCategoria = '';
  filtroVista: 'tutti' | 'contati' | 'differenze' = 'tutti';
  lastScanKey = '';
  dataInventario = isoOggi();
  noteSessione = '';

  constructor(public dialogRef: MatDialogRef<InventarioDialogComponent, InventarioEsito | null>) {}

  ngOnInit() {
    this.ds.getInventarioFoglio().subscribe({
      next: list => {
        this.righe = list.map(r => ({
          ...r,
          key: `${r.prodottoId}-${r.varianteId ?? 0}`,
          contato: null,
        }));
        this.loading = false;
        setTimeout(() => this.scanInputRef?.nativeElement.focus(), 80);
      },
      error: () => {
        this.loading = false;
        this.snack.open(this.i18n.t('inventario.msg.erroreCaricamento'), '', { duration: 3000 });
      },
    });
  }

  ngAfterViewInit() {
    setTimeout(() => this.scanInputRef?.nativeElement.focus(), 120);
  }

  get categorie(): string[] {
    const s = new Set<string>();
    for (const r of this.righe) if (r.categoria) s.add(r.categoria);
    return [...s].sort((a, b) => a.localeCompare(b));
  }

  get righeFiltrate(): RigaConta[] {
    const q = this.scanCode.trim().toLowerCase();
    return this.righe.filter(r => {
      if (this.filtroCategoria && r.categoria !== this.filtroCategoria) return false;
      if (this.filtroVista === 'contati' && r.contato === null) return false;
      if (this.filtroVista === 'differenze' && !this.hasDiff(r)) return false;
      if (q) {
        const hay = `${r.codice} ${r.descrizione} ${r.barcode} ${r.taglia} ${r.colore}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  get numContati(): number {
    return this.righe.filter(r => r.contato !== null).length;
  }

  get numDifferenze(): number {
    return this.righe.filter(r => this.hasDiff(r)).length;
  }

  get deltaPezziTot(): number {
    return Math.round(this.righe.reduce((s, r) => s + (r.contato !== null ? this.deltaPz(r) : 0), 0) * 1000) / 1000;
  }

  get deltaValoreTot(): number {
    return Math.round(this.righe.reduce((s, r) => s + (r.contato !== null ? this.deltaVal(r) : 0), 0) * 100) / 100;
  }

  varianteLabel(r: RigaConta): string {
    return [r.taglia, r.colore].filter(Boolean).join(' / ');
  }

  deltaPz(r: RigaConta): number {
    if (r.contato === null) return 0;
    return Math.round((r.contato - r.giacenza) * 1000) / 1000;
  }

  deltaVal(r: RigaConta): number {
    return Math.round(this.deltaPz(r) * (r.prezzoAcquisto || 0) * 100) / 100;
  }

  hasDiff(r: RigaConta): boolean {
    return r.contato !== null && Math.abs(this.deltaPz(r)) > 1e-6;
  }

  setContato(r: RigaConta, val: any) {
    if (val === '' || val === null || val === undefined) {
      r.contato = null;
      return;
    }
    const n = Number(val);
    r.contato = Number.isFinite(n) && n >= 0 ? n : 0;
  }

  adjust(r: RigaConta, step: number) {
    const base = r.contato !== null ? r.contato : r.giacenza;
    r.contato = Math.max(0, Math.round((base + step) * 1000) / 1000);
  }

  onScanEnter() {
    const raw = this.scanCode.trim();
    if (!raw) return;
    const low = raw.toLowerCase();
    const match =
      this.righe.find(r => r.barcode && r.barcode.toLowerCase() === low) ||
      this.righe.find(r => r.codice.toLowerCase() === low) ||
      this.righe.find(r => r.codice.toLowerCase().includes(low) || r.descrizione.toLowerCase().includes(low));
    if (!match) {
      this.snack.open(this.i18n.t('inventario.msg.codiceNonTrovato', { code: raw }), '', { duration: 2500 });
      this.scanCode = '';
      return;
    }
    match.contato = match.contato === null ? 1 : Math.round((match.contato + 1) * 1000) / 1000;
    this.lastScanKey = match.key;
    this.scanCode = '';
    setTimeout(() => {
      if (this.lastScanKey === match.key) this.lastScanKey = '';
    }, 900);
    this.scanInputRef?.nativeElement.focus();
  }

  precompilaTeorico() {
    for (const r of this.righe) {
      if (r.contato === null) r.contato = r.giacenza;
    }
  }

  esportaCsv() {
    const header = ['Codice', 'Descrizione', 'Variante', 'Categoria', 'Barcode', 'Teorico', 'Contato', 'Delta Pz', 'Delta Valore EUR'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      header.map(esc).join(';'),
      ...this.righe.map(r => [
        r.codice,
        r.descrizione,
        [r.taglia, r.colore].filter(Boolean).join(' / '),
        r.categoria,
        r.barcode,
        r.giacenza,
        r.contato ?? '',
        r.contato !== null ? this.deltaPz(r) : '',
        r.contato !== null ? this.deltaVal(r).toFixed(2) : '',
      ].map(esc).join(';')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inventario-${this.dataInventario}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async applica() {
    const daRettificare = this.righe.filter(r => this.hasDiff(r));
    if (!daRettificare.length || this.saving) return;
    const valFmt = this.deltaValoreTot.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true });
    const ok = await this.confirm.ask({
      title: this.i18n.t('inventario.conferma.title'),
      message: this.i18n.t('inventario.conferma.message', {
        n: daRettificare.length,
        pezzi: (this.deltaPezziTot > 0 ? '+' : '') + this.deltaPezziTot,
        valore: valFmt,
      }),
      confirmText: this.i18n.t('inventario.conferma.ok'),
    });
    if (!ok) return;

    this.saving = true;
    this.ds.applicaInventarioSessione({
      data: this.dataInventario,
      note: this.noteSessione.trim(),
      righe: daRettificare.map(r => ({
        prodottoId: r.prodottoId,
        varianteId: r.varianteId,
        contato: r.contato!,
      })),
    }).subscribe({
      next: esito => {
        this.saving = false;
        this.dialogRef.close(esito);
      },
      error: err => {
        this.saving = false;
        this.snack.open(err?.error?.error || this.i18n.t('inventario.msg.erroreSalvataggio'), 'OK', { duration: 4000 });
      },
    });
  }
}
