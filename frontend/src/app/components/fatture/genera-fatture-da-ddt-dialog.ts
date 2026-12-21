import { inject, ChangeDetectionStrategy, Component, OnInit, OnDestroy, AfterViewInit, Inject, ChangeDetectorRef, ViewChild, ViewChildren, QueryList, ElementRef, HostListener, DestroyRef } from '@angular/core';
import { DraftService } from '../../services/draft.service';
import { environment } from '../../../environments/environment';
import { RIGHE_STYLES } from '../shared/righe-styles';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, FormControl, Validators } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialog, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatTabsModule } from '@angular/material/tabs';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { SelectionModel } from '@angular/cdk/collections';
import { DragDropModule, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { forkJoin, of, firstValueFrom } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { DataService } from '../../services/data.service';
import { PrintService } from '../../services/print.service';
import { ExcelService, ExcelColumn } from '../../services/excel.service';
import { ExportMenuComponent } from '../shared/export-menu';
import { Fattura, FatturaRiferimento, Cliente, Ddt, Prodotto, ProdottoVariante, RigaDocumento, TipoPagamento, UnitaMisura, Pagamento, NotaRapida, AliquotaIva, NotificheConfig, Agente } from '../../models';
import { findProdottoByCodice } from '../../utils/prodotto-match';
import { scrollFocusLastRiga } from '../../utils/scroll';
import { numeroUnivocoValidator, setNumeriEsistenti } from '../../utils/numero-univoco';
import { consumePrefill } from '../../utils/nav-prefill';
import { ViewStateService } from '../../services/view-state.service';
import { docRigaTotale, prezzoNettoDaInput, calcolaTotaliFiscali, round2, num, prezzoPerInput } from '../../utils/doc-calc';
import { ProdottoPickerComponent, ProdottoPick } from '../shared/prodotto-picker';
import { creaProdottoDaRiga } from '../../utils/crea-prodotto-da-riga';
import { AllegatiComponent } from '../shared/allegati/allegati';
import { DocInfoDialogComponent, DocInfoData } from '../shared/doc-info-dialog';
import { AvvisoInsolutiService } from '../../services/avviso-insoluti.service';
import { EmailDialogComponent } from '../shared/email-dialog';
import { CopiaRigheDialogComponent, CopiaRigheDialogData } from '../shared/copia-righe-dialog';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DocLockService } from '../../services/doc-lock.service';
import { CostiService } from '../../services/costi.service';
import { DocumentDirtyService } from '../../services/document-dirty.service';
import { TableKeyboardNavDirective } from '../shared/table-keyboard-nav.directive';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { selezionabili } from '../../utils/anagrafiche';
import { righeDaSalvare } from '../../utils/righe-documento';
import { gestitoAScorta, quantitaScaricate, avvisoScorta, AvvisoScorta } from '../../utils/scorta';
import { isoOggi } from '../../utils/data-locale';
import { fmtImporto } from '../../utils/format';
import { RigheSintesiComponent, RigheDocumenti } from '../shared/righe-sintesi';

interface DdtItem { ddt: any; checked: boolean; }
interface ClienteGroup { clienteId: number | null; clienteNome: string; items: DdtItem[]; tipoPagamentoId: number | null; }

@Component({
  selector: 'app-genera-fatture-da-ddt-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
            MatCheckboxModule, MatProgressSpinnerModule, MatSnackBarModule, MatSelectModule, TPipe, TnPipe],
  template: `
    <mat-dialog-content style="min-width:560px;max-width:700px">
      <div class="dialog-hero">
        <div class="dialog-hero-icon">
          <mat-icon>receipt_long</mat-icon>
        </div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ 'fatture.generaDdt.title' | t }}</span>
          <span class="dialog-hero-sub">{{ 'fatture.generaDdt.subtitle' | t }}</span>
        </div>
      </div>

      @if (loading) {
        <div style="text-align:center;padding:40px">
          <mat-spinner diameter="40" style="margin:0 auto"></mat-spinner>
        </div>
      } @else if (!groups.length) {
        <div style="text-align:center;padding:40px;color:var(--text-tertiary)">
          <mat-icon style="font-size:48px;width:48px;height:48px;display:block;margin:0 auto 12px">check_circle_outline</mat-icon>
          <p style="margin:0;font-size:14px">{{ 'fatture.generaDdt.nessunDdt' | t }}</p>
        </div>
      } @else {
        <div class="gd-groups">
          @for (g of groups; track g.clienteId) {
            <div class="gd-group">
              <div class="gd-group-header">
                <mat-checkbox
                  [checked]="isGroupAllChecked(g)"
                  [indeterminate]="isGroupIndeterminate(g)"
                  (change)="toggleGroup(g, $event.checked)">
                </mat-checkbox>
                <mat-icon style="color:var(--primary);font-size:18px;width:18px;height:18px">person</mat-icon>
                <span class="gd-cliente">{{ g.clienteNome }}</span>
                <mat-select [(ngModel)]="g.tipoPagamentoId" class="gd-pagamento-select"
                            [placeholder]="'fatture.generaDdt.tipoPagamentoPh' | t">
                  <mat-option [value]="null">{{ 'fatture.generaDdt.nonSpecificato' | t }}</mat-option>
                  @for (t of tipiPagamento; track t.id) {
                    <mat-option [value]="t.id">{{ t.nome }}</mat-option>
                  }
                </mat-select>
                <span class="gd-group-total">{{ groupSelectedTotal(g) | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
              </div>
              @for (item of g.items; track item.ddt.id) {
                <div class="gd-ddt-row" [class.gd-unchecked]="!item.checked">
                  <mat-checkbox [(ngModel)]="item.checked"></mat-checkbox>
                  <mat-icon style="font-size:15px;width:15px;height:15px;color:var(--text-tertiary)">local_shipping</mat-icon>
                  <span class="gd-ddt-num">{{ 'fatture.generaDdt.docTrasportoN' | t }}&nbsp;{{ item.ddt.numero }}</span>
                  <span class="gd-ddt-data">{{ item.ddt.dataEmissione | date:'dd/MM/yyyy' }}</span>
                  <span class="gd-ddt-tot">{{ item.ddt.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</span>
                </div>
              }
            </div>
          }
        </div>
        <div class="gd-summary">
          <mat-icon>info_outline</mat-icon>
          @if (selectedGroups.length) {
            {{ 'fatture.generaDdt.summary' | t:{ fatture: (selectedGroups.length | tn:'fatture.generaDdt.fattureCount'), ddt: (selectedCount | tn:'fatture.generaDdt.ddtCount') } }}
          } @else {
            {{ 'fatture.generaDdt.nessunSelezionato' | t }}
          }
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="generating">{{ 'fatture.generaDdt.annulla' | t }}</button>
      <button mat-flat-button (click)="generate()"
              [disabled]="!selectedCount || generating || loading">
        @if (generating) {
          <mat-spinner diameter="16" style="display:inline-block;vertical-align:middle;margin-right:6px"></mat-spinner>
        }
        {{ selectedGroups.length ? (selectedGroups.length | tn:'fatture.generaDdt.generaN') : ('fatture.generaDdt.genera' | t) }}
      </button>
    </mat-dialog-actions>`,
  styles: [`
    .gd-groups { display:flex; flex-direction:column; gap:8px; margin:16px 0 8px; }
    .gd-group { border:1px solid var(--border); border-radius:8px; overflow:hidden; }
    .gd-group-header { display:flex; align-items:center; gap:10px; padding:8px 14px; background:var(--bg-surface-2); font-weight:600; font-size:14px; }
    .gd-pagamento-select { font-size:12px; min-width:190px; max-width:220px; }
    .gd-cliente { flex:1; color:var(--text-primary); }
    .opt-due-righe .mdc-list-item__primary-text { display:flex; flex-direction:column; line-height:1.25; }
    .opt-titolo { font-size:14px; }
    .opt-sub { font-size:12px; color:var(--text-tertiary); }
    .gd-group-total { font-size:13px; color:var(--text-secondary); font-weight:700; }
    .gd-ddt-row { display:flex; align-items:center; gap:10px; padding:8px 14px 8px 28px; border-top:1px solid var(--border-subtle); font-size:13px; transition:background 0.15s; }
    .gd-ddt-row:hover { background:var(--bg-surface-2); }
    .gd-unchecked { opacity:0.5; }
    .gd-ddt-num { font-weight:500; color:var(--text-secondary); min-width:110px; }
    .gd-ddt-data { color:var(--text-tertiary); flex:1; }
    .gd-ddt-tot { font-weight:600; color:var(--text-primary); }
    .gd-summary { display:flex; align-items:center; gap:8px; padding:10px 14px; background:#f0f9ff; border-radius:8px; font-size:13px; color:#0369a1; margin-top:8px; }
    .gd-summary mat-icon { font-size:18px; width:18px; height:18px; }
  `]
})
export class GeneraFattureDaDdtDialogComponent implements OnInit {
  private i18n = inject(I18nService);
  groups: ClienteGroup[] = [];
  tipiPagamento: TipoPagamento[] = [];
  loading = true;
  generating = false;

  constructor(
    private ds: DataService,
    private snack: MatSnackBar,
    public dialogRef: MatDialogRef<GeneraFattureDaDdtDialogComponent>
  ) {}

  ngOnInit() {
    this.ds.getTipiPagamento().subscribe(t => {
      this.tipiPagamento = t.filter(x => x.attivo);
      if (!this.loading) this.applyDefaults();
    });
    this.ds.getDdtNonFatturati().subscribe({
      next: ddts => {
        const map = new Map<string, ClienteGroup>();
        for (const ddt of ddts) {
          const key = String(ddt.clienteId ?? 0);
          if (!map.has(key)) map.set(key, {
            clienteId: ddt.clienteId ?? null,
            clienteNome: (ddt as any).clienteNome ?? 'Senza cliente',
            items: [],
            tipoPagamentoId: (ddt as any).clienteTipoPagamentoId ?? null
          });
          map.get(key)!.items.push({ ddt, checked: true });
        }
        this.groups = [...map.values()];
        this.loading = false;
        if (this.tipiPagamento.length) this.applyDefaults();
      },
      error: () => { this.loading = false; }
    });
  }

  private applyDefaults() {
    for (const g of this.groups) {
      const preferred = g.tipoPagamentoId
        ? this.tipiPagamento.find(t => t.id === g.tipoPagamentoId)
        : null;
      // Se il cliente non ha preferenza o la preferenza è immediata (contanti/POS)
      // → cerchiamo "vista fattura": non immediato, giorni_scadenza = 0
      if (!preferred || preferred.immediato) {
        const vistaFattura = this.tipiPagamento.find(t => !t.immediato && t.giorniScadenza === 0);
        g.tipoPagamentoId = vistaFattura?.id ?? g.tipoPagamentoId;
      }
      // altrimenti manteniamo la preferenza del cliente (bonifico dilazionato, ecc.)
    }
  }

  isGroupAllChecked(g: ClienteGroup): boolean { return g.items.every(i => i.checked); }
  isGroupIndeterminate(g: ClienteGroup): boolean { const n = g.items.filter(i => i.checked).length; return n > 0 && n < g.items.length; }
  toggleGroup(g: ClienteGroup, checked: boolean) { g.items.forEach(i => i.checked = checked); }
  groupSelectedTotal(g: ClienteGroup): number { return g.items.filter(i => i.checked).reduce((s, i) => s + (i.ddt.totale ?? 0), 0); }
  get selectedGroups(): ClienteGroup[] { return this.groups.filter(g => g.items.some(i => i.checked)); }
  get selectedCount(): number { return this.groups.reduce((s, g) => s + g.items.filter(i => i.checked).length, 0); }

  generate() {
    const items = this.selectedGroups.map(g => ({
      clienteId: g.clienteId,
      ddtIds: g.items.filter(i => i.checked).map(i => i.ddt.id),
      tipoPagamentoId: g.tipoPagamentoId
    }));
    if (!items.length) return;
    this.generating = true;
    this.ds.generaFattureDaDdt(items).subscribe({
      next: result => { this.generating = false; this.dialogRef.close(result.fatture); },
      error: e => { this.generating = false; this.snack.open(e.error?.error || this.i18n.t('fatture.generaDdt.msg.erroreGenerazione'), '', { duration: 3500 }); }
    });
  }
}

