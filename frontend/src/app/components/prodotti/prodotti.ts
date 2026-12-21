import { inject, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, AfterViewInit, Inject, ViewChild, HostListener } from '@angular/core';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { SelectionModel } from '@angular/cdk/collections';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { FieldHelpComponent } from '../shared/field-help';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators, AbstractControl } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialogModule, MatDialog, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { EtichetteDialogComponent } from './etichette-dialog';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { DataService } from '../../services/data.service';
import { ExcelService, ExcelColumn } from '../../services/excel.service';
import { ExportMenuComponent } from '../shared/export-menu';
import { Prodotto, CategoriaProdotto, UnitaMisura, AliquotaIva, Fornitore, ProdottoFornitore, CodiceAlias } from '../../models';
import { consumePrefill } from '../../utils/nav-prefill';
import { ImportMappingDialogComponent, FieldDef, MappingResult } from '../shared/import-mapping-dialog';
import { ColumnPickerComponent, ColDef } from '../shared/column-picker';
import { InfoDialogComponent, InfoDialogData } from '../shared/info-dialog';
import { QuickAddProdottoDialogComponent } from './quick-add-prodotto-dialog';
import { ImportListinoDialogComponent } from './import-listino-dialog';
import { InventarioDialogComponent } from '../magazzino/inventario-dialog';
import { BarcodeScannerDialogComponent } from '../shared/barcode-scanner-dialog';
import { TableKeyboardNavDirective } from '../shared/table-keyboard-nav.directive';
import { unitaFrazionabile, stepPerUnita, arrotondaPerUnita } from '../../utils/unita';
import { I18nService } from '../../services/i18n.service';
import { PrezzoFormatService } from '../../services/prezzo-format.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { selezionabili } from '../../utils/anagrafiche';
import { httpErrorMessage, isBulkError } from '../../utils/http-error';

import { ProdottoDialogComponent, RettificaGiacenzaDialogComponent } from './prodotto-dialog';
export { ProdottoDialogComponent, RettificaGiacenzaDialogComponent };

function buildProdottiFields(i18n: I18nService): FieldDef[] { return [
  // Il codice identifica l'articolo (prima lo faceva il nome): senza, la riga si salta.
  { key: 'codice', label: i18n.t('prodotti.field.codice'), required: true, aliases: [
    'Codice', 'codice', 'Codice Articolo', 'Cod. Articolo', 'SKU', 'Cod.',
    'Item Code', 'Codice Prodotto', 'Art.', 'Articolo', 'Riferimento',
  ]},
  { key: 'categoria', label: i18n.t('prodotti.field.categoria'), aliases: [
    'Categoria', 'categoria', 'Categoria Merceologica', 'Category', 'Gruppo',
    'Tipo', 'Famiglia', 'Linea',
  ]},
  // Qui finiscono anche le intestazioni "nome prodotto" dei file vecchi: il testo
  // per esteso dell'articolo ora lo porta la descrizione.
  { key: 'descrizione', label: i18n.t('prodotti.field.descrizione'), aliases: [
    'Descrizione', 'descrizione', 'Descrizione Estesa', 'Note', 'Description',
    'Note Prodotto', 'Annotazioni', 'Descrizione Articolo', 'Descrizione Breve',
    'Nome', 'nome', 'Prodotto', 'Denominazione', 'Name', 'Product Name', 'Item Name',
  ]},
  { key: 'codiceFornitore', label: i18n.t('prodotti.field.codiceFornitore'), aliases: [
    'Codice Fornitore', 'codiceFornitore', 'Cod. Fornitore', 'Supplier Code',
    'Codice Interno Fornitore', 'Ref. Fornitore',
  ]},
  { key: 'barcode', label: i18n.t('prodotti.field.barcode'), aliases: [
    'Barcode', 'barcode', 'EAN', 'EAN13', 'Codice a Barre', 'UPC', 'GTIN',
    'Cod. Barre', 'EAN-13',
  ]},
  { key: 'prezzo', label: i18n.t('prodotti.field.prezzo'), type: 'number', aliases: [
    'Prezzo vendita', 'Prezzo', 'prezzo', 'Prezzo di Vendita', 'Prezzo Vendita',
    'Selling Price', 'Price', 'Listino', 'Prezzo al pubblico', 'Prezzo Cliente',
  ]},
  { key: 'prezzoAcquisto', label: i18n.t('prodotti.field.prezzoAcquisto'), type: 'number', aliases: [
    'Prezzo acquisto', 'prezzoAcquisto', 'Prezzo di Acquisto', 'Costo',
    'Purchase Price', 'Cost', 'Costo Acquisto', 'Prezzo Fornitore',
  ]},
  { key: 'iva', label: i18n.t('prodotti.field.iva'), type: 'number', defaultValue: 22, aliases: [
    'IVA', 'iva', 'Aliquota IVA', 'VAT Rate', 'IVA %', 'IVA%', 'Aliquota',
  ]},
  { key: 'quantita', label: i18n.t('prodotti.field.quantita'), type: 'integer', defaultValue: 0, aliases: [
    'Quantità', 'quantita', 'Qty', 'Quantity', 'Giacenza', 'Stock',
    'Disponibile', 'Qtà', 'Qta', 'Scorta',
  ]},
  { key: 'sogliaMinima', label: i18n.t('prodotti.field.sogliaMinima'), type: 'integer', defaultValue: 0, aliases: [
    'Soglia Minima', 'sogliaMinima', 'Riordino', 'Min Stock', 'Minimo',
    'Stock Minimo', 'Soglia di Riordino', 'Scorta Minima',
  ]},
  { key: 'unitaMisura', label: i18n.t('prodotti.field.unitaMisura'), defaultValue: 'pz', aliases: [
    'Unità Misura', 'unitaMisura', 'U.M.', 'UM', 'UdM', 'Unit',
    'Unit of Measure', 'Unita di Misura', 'Unità di misura',
  ]},
]; }

// ── Dialog ──────────────────────────────────────────────────────────────────
@Component({
  selector: 'app-prodotti',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, MatTableModule, MatButtonModule, MatIconModule,
            MatDialogModule, MatSnackBarModule, MatFormFieldModule, MatInputModule,
            MatSortModule, MatSelectModule, MatPaginatorModule, MatTooltipModule, MatMenuModule,
            MatCheckboxModule, MatButtonToggleModule, ColumnPickerComponent, EmptyStateComponent,
            LoadingSkeletonComponent, TableKeyboardNavDirective, ExportMenuComponent, TPipe, TnPipe],
  templateUrl: './prodotti.html',
  styleUrl: './prodotti.scss'
})
export class ProdottiComponent implements OnInit, AfterViewInit {
  private confirm = inject(ConfirmService);
  private cdr = inject(ChangeDetectorRef);
  i18n = inject(I18nService);
  prezzoFmt = inject(PrezzoFormatService);
  private allProdotti: Prodotto[] = [];
  loading = true;
  /** Ultima lettura fallita: distingue "non caricato" da "vuoto". */
  caricamentoKo = false;
  dataSource = new MatTableDataSource<Prodotto>([]);
  displayedColumns: string[] = ['select', 'codice', 'descrizione', 'categoria', 'prezzo', 'margine', 'quantita', 'sogliaMinima'];
  /** Selezione multipla per la cancellazione in blocco (es. annullare un import). */
  selection = new SelectionModel<Prodotto>(true, []);
  busyBulk = false;

  readonly allCols: ColDef[] = [
    { key: 'codice', label: this.i18n.t('prodotti.col.codice') },
    { key: 'descrizione', label: this.i18n.t('prodotti.field.descrizione') },
    { key: 'categoria', label: this.i18n.t('prodotti.col.categoria') },
    { key: 'codiceFornitore', label: this.i18n.t('prodotti.col.codiceFornitore'), defaultVisible: false },
    { key: 'barcode', label: this.i18n.t('prodotti.col.barcode'), defaultVisible: false },
    { key: 'prezzo', label: this.i18n.t('prodotti.col.prezzoNetto') },
    { key: 'prezzoAcquisto', label: this.i18n.t('prodotti.field.prezzoAcquisto'), defaultVisible: false },
    { key: 'margine', label: this.i18n.t('prodotti.col.margine') + ' %' },
    { key: 'quantita', label: this.i18n.t('prodotti.col.quantita') },
    { key: 'sogliaMinima', label: this.i18n.t('prodotti.col.sogliaMinima') },
    { key: 'iva', label: this.i18n.t('prodotti.col.iva'), defaultVisible: false },
    { key: 'unitaMisura', label: this.i18n.t('prodotti.col.unitaMisura'), defaultVisible: false },
    { key: 'id', label: this.i18n.t('prodotti.col.id'), defaultVisible: false },
  ];

  filtroCategoria: string | null = null;
  filtroSottoSoglia = false;
  filtroMargineBasso = false;
  /** Vista prezzi nella lista: netto (come salvati) o ivato (con IVA del prodotto). */
  prezzoVista: 'netto' | 'ivato' = (localStorage.getItem('prodotti-prezzi-vista') as 'netto' | 'ivato') ?? 'netto';
  setPrezzoVista(v: 'netto' | 'ivato') { this.prezzoVista = v; localStorage.setItem('prodotti-prezzi-vista', v); }
  /** Prezzo da mostrare in lista secondo la vista scelta (l'ivato usa l'IVA del prodotto). */
  prezzoVisualizzato(p: Prodotto, field: 'prezzo' | 'prezzoAcquisto'): number | null {
    const net = p[field];
    if (net == null) return null;
    return this.prezzoVista === 'ivato' ? +net * (1 + (p.iva ?? 0) / 100) : +net;
  }
  marginePerc(p: Prodotto | null | undefined): number | null {
    const v = +(p?.prezzo ?? 0), a = +(p?.prezzoAcquisto ?? 0);
    if (!v || !a) return null;
    return Math.round(((v - a) / v) * 1000) / 10;
  }
  get categorieList() { return [...new Set(this.allProdotti.map(p => p.categoria).filter(Boolean))].sort() as string[]; }
  // "Sotto soglia" = SOLO i prodotti con una soglia minima configurata (> 0) e
  // sotto di essa. Senza soglia (0/vuota) niente avviso, nemmeno a 0: così gli
  // articoli su ordinazione non generano notifiche perenni.
  isSottoSoglia(p: Prodotto): boolean {
    const q = p.quantita ?? 0;
    const soglia = p.sogliaMinima ?? 0;
    return soglia > 0 && q < soglia;
  }
  get sottoSogliaCount() {
    return this.allProdotti.filter(p => this.isSottoSoglia(p)).length;
  }
  get prodotti() { return this.dataSource.data; }

  @ViewChild(MatSort) sort!: MatSort;
  @ViewChild(MatPaginator) paginator!: MatPaginator;

  constructor(private ds: DataService, private dialog: MatDialog, private snack: MatSnackBar, public excel: ExcelService) {}

  @HostListener('window:keydown', ['$event'])
  onWindowKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N')) {
      if (this.dialog.openDialogs.length) return;
      e.preventDefault();
      this.open();
    }
  }

  private pendingOpenId: number | null = null;

  ngOnInit() {
    this.pendingOpenId = consumePrefill<number>('openId');
    this.load();
    const pf = consumePrefill('prefill');
    if (pf) setTimeout(() => this.open(pf as Prodotto), 0);
  }

  private openPending(list: Prodotto[]) {
    if (this.pendingOpenId == null) return;
    const it = list.find(x => x.id === this.pendingOpenId);
    this.pendingOpenId = null;
    if (it) setTimeout(() => this.open(it), 0);
  }

  ngAfterViewInit() {
    this.dataSource.sort = this.sort;
    this.dataSource.paginator = this.paginator;
    this.dataSource.sortingDataAccessor = (item, col) => {
      switch (col) {
        case 'id': return item.id ?? 0;
        case 'prezzo': return item.prezzo ?? 0;
        case 'quantita': return item.quantita ?? 0;
        case 'sogliaMinima': return item.sogliaMinima ?? 0;
        case 'iva': return item.iva ?? 0;
        default: return String((item as unknown as Record<string, unknown>)[col] ?? '');
      }
    };
    this.dataSource.filterPredicate = (item, filter) => {
      const s = filter.toLowerCase();
      return (item.codice ?? '').toLowerCase().includes(s)
          || (item.barcode ?? '').toLowerCase().includes(s)
          || (item.categoria ?? '').toLowerCase().includes(s)
          || (item.descrizione ?? '').toLowerCase().includes(s);
    };
  }

  load() {
    this.loading = true;
    this.caricamentoKo = false;
    this.cdr.markForCheck();
    this.ds.getProdotti().subscribe({
      next: p => { this.allProdotti = p; this.applyFilters(); this.selection.clear(); this.openPending(p); this.loading = false; this.cdr.markForCheck(); },
      // Una lettura fallita NON è un elenco vuoto (vedi app-empty-state error).
      error: () => { this.loading = false; this.caricamentoKo = true; this.cdr.markForCheck(); },
    });
  }

  applyFilters() {
    let data = this.allProdotti;
    if (this.filtroCategoria) data = data.filter(p => p.categoria === this.filtroCategoria);
    if (this.filtroSottoSoglia) data = data.filter(p => this.isSottoSoglia(p));
    if (this.filtroMargineBasso) data = data.filter(p => { const m = this.marginePerc(p); return m !== null && m < 15; });
    this.dataSource.data = data;
    if (this.paginator) this.dataSource.paginator = this.paginator;
  }

  resetFiltri() { this.filtroCategoria = null; this.filtroSottoSoglia = false; this.filtroMargineBasso = false; this.dataSource.filter = ''; this.applyFilters(); }

  onColsChange(cols: string[]) { this.displayedColumns = ['select', ...cols, 'azioni']; }

  // ── Selezione multipla + cancellazione in blocco ─────────────────────────────
  isAllSelected(): boolean {
    return this.dataSource.data.length > 0 && this.selection.selected.length === this.dataSource.data.length;
  }
  toggleAll() {
    this.isAllSelected() ? this.selection.clear() : this.dataSource.data.forEach(r => this.selection.select(r));
  }

  /**
   * Etichette adesive dei prodotti selezionati, con codice a barre: sono quelle
   * che poi lo scanner legge in inventario e alla cassa.
   */
  stampaEtichette() {
    const scelti = this.selection.selected;
    if (!scelti.length) return;
    this.dialog
      .open(EtichetteDialogComponent, { data: scelti, width: '460px', autoFocus: false })
      .afterClosed()
      .subscribe((n?: number) => {
        if (n) this.snack.open(this.i18n.tn('etichette.generate', n), '', { duration: 3000 });
      });
  }

  async bulkDelete() {
    const sel = this.selection.selected;
    if (!sel.length || this.busyBulk) return;
    const n = sel.length;
    if (!await this.confirm.delete(this.i18n.tn('prodotti.msg.bulkDeleteConfirm', n))) return;
    this.busyBulk = true;
    this.cdr.markForCheck();
    const backups = sel.map(p => ({ ...p }));   // righe già complete: ricreabili così com'è
    forkJoin(sel.map(p =>
      this.ds.deleteProdotto(p.id!).pipe(catchError(err => of({ __error: err })))
    )).subscribe(results => {
      this.busyBulk = false;
      this.cdr.markForCheck();
      const errori = results.filter(isBulkError).length;
      this.selection.clear();
      this.load();
      if (errori) {
        this.snack.open(
          `${this.i18n.tn('prodotti.msg.bulkDeleted', n - errori)}, ${this.i18n.tn('prodotti.msg.bulkFailed', errori)}`,
          'OK', { duration: 6000, panelClass: 'snack-error' });
      } else {
        const ref = this.snack.open(this.i18n.tn('prodotti.msg.bulkDeleted', n), this.i18n.t('prodotti.msg.annullaAzione'), { duration: 6000, panelClass: 'snack-ok' });
        ref.onAction().subscribe(() => {
          forkJoin(backups.map(full => { const { id: _id, ...p } = full; return this.ds.createProdotto(p).pipe(catchError(() => of(null))); }))
            .subscribe(() => { this.load(); this.snack.open(this.i18n.t('prodotti.msg.prodottiRipristinati'), '', { duration: 2000, panelClass: 'snack-ok' }); });
        });
      }
    });
  }

  print() {
    const t = (k: string) => this.i18n.t(k);
    const rows = this.dataSource.data;
    const e = (n: number|undefined) => new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR', useGrouping: true}).format(n??0);
    const body = rows.map(p=>`<tr><td>${p.codice}</td><td>${p.descrizione||'—'}</td><td>${p.categoria||'—'}</td><td>${p.barcode||'—'}</td><td class="r">${e(p.prezzo)}</td><td class="r">${p.quantita??0}</td><td class="r">${p.sogliaMinima??0}</td><td class="r">${p.iva??0}%</td></tr>`).join('');
    const html = `<!DOCTYPE html><html><head><title>${t('prodotti.entityLabel')}</title><style>body{font-family:Arial,sans-serif;font-size:12px;margin:20px}h1{font-size:16px;margin:0 0 12px}table{width:100%;border-collapse:collapse}th{background:#f8fafc;padding:8px;text-align:left;border-bottom:2px solid #ddd;font-size:11px}td{padding:6px 8px;border-bottom:1px solid #f0f0f0}.r{text-align:right}</style></head><body><h1>${t('prodotti.entityLabel')}</h1><table><thead><tr><th>${t('prodotti.field.codice')}</th><th>${t('prodotti.field.descrizione')}</th><th>${t('prodotti.field.categoria')}</th><th>${t('prodotti.field.barcode')}</th><th class="r">${t('prodotti.col.prezzoNetto')}</th><th class="r">${t('prodotti.col.quantita')}</th><th class="r">${t('prodotti.col.sogliaMinima')}</th><th class="r">${t('prodotti.col.iva')}</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
    const w = window.open('','_blank'); if(w){w.document.write(html);w.document.close();w.print();}
  }

  applyFilter(event: Event) {
    this.dataSource.filter = (event.target as HTMLInputElement).value.trim();
  }

  open(p?: Prodotto) {
    const ref = this.dialog.open(ProdottoDialogComponent, { data: p ?? null, width: '95vw', maxWidth: '900px' });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      if (result.__refreshOnly) { this.load(); return; }
      const op = result.id ? this.ds.updateProdotto(result) : this.ds.createProdotto(result);
      op.subscribe({ next: () => { this.load(); this.snack.open(this.i18n.t('prodotti.msg.salvato'), '', { duration: 2000 }); },
                     error: e => this.snack.open(e.error?.error || e.message, '', { duration: 5000, panelClass: 'snack-error' }) });
    });
  }

  /**
   * Codice per la copia: la radice del sorgente (senza un eventuale `-N` finale)
   * col primo suffisso libero a partire da 2. Un "-2" è meno strano di un
   * "(copia)" se poi resta lì: sembra comunque un codice, non un promemoria.
   */
  private codiceCopia(codice: string | undefined): string {
    const radice = (codice ?? '').trim().replace(/-\d+$/, '') || 'ART';
    const usati = new Set(this.allProdotti.map(p => (p.codice ?? '').trim().toLowerCase()));
    let n = 2;
    while (usati.has(`${radice}-${n}`.toLowerCase())) n++;
    return `${radice}-${n}`;
  }

  /** Duplica un prodotto: apre la scheda precompilata col primo codice libero (e fornitori/varianti/immagine copiati). */
  duplica(p: Prodotto) {
    forkJoin({
      fornitori: this.ds.getProdottoFornitori(p.id!),
      dettaglio: this.ds.getProdotto(p.id!),
    }).subscribe(({ fornitori, dettaglio }) => {
      const clone: Prodotto = {
        ...p,
        id: undefined,
        codice: this.codiceCopia(p.codice),
        barcode: '',
        quantita: 0,
        fornitori,
        immagine: dettaglio.immagine || '',
        varianti: (p.varianti ?? []).map(v => ({ taglia: v.taglia, colore: v.colore, quantita: 0, barcode: '' })),
      };
      const ref = this.dialog.open(ProdottoDialogComponent, { data: clone, width: '95vw', maxWidth: '900px' });
      ref.afterClosed().subscribe(result => {
        if (!result) return;
        this.ds.createProdotto(result).subscribe({
          next: () => { this.load(); this.snack.open(this.i18n.t('prodotti.msg.prodottoDuplicato'), '', { duration: 2000 }); },
          error: e => this.snack.open(e.error?.error || e.message, '', { duration: 3000 }),
        });
      });
    });
  }

  openImportListino() {
    this.dialog.open(ImportListinoDialogComponent, { width: '600px', maxWidth: '96vw' })
      .afterClosed().subscribe(() => this.load());
  }

  quickAdd() {
    const ref = this.dialog.open(QuickAddProdottoDialogComponent, {
      width: '95vw', maxWidth: '640px', autoFocus: false,
    });
    ref.afterClosed().subscribe((count: number) => {
      if (count && count > 0) {
        this.load();
        this.snack.open(this.i18n.tn('prodotti.msg.quickAddResult', count), '', { duration: 2500 });
      }
    });
  }

  info(p: Prodotto) {
    const t = (k: string, params?: Record<string, string | number>) => this.i18n.t(k, params);
    const fmt = (n: number | undefined) => n != null ? new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }).format(n) : undefined;
    const data: InfoDialogData = {
      title: p.codice,
      subtitle: p.descrizione || p.categoria || undefined,
      sections: [
        {
          title: t('prodotti.info.identificazione'),
          rows: [
            { label: t('prodotti.info.codice'),         value: p.codice,          mono: true },
            { label: t('prodotti.info.barcode'),        value: p.barcode,         mono: true },
            { label: t('prodotti.info.codFornitore'),   value: p.codiceFornitore, mono: true },
            { label: t('prodotti.info.descrizione'),    value: p.descrizione },
          ],
        },
        {
          title: t('prodotti.info.prezzi'),
          rows: [
            { label: t('prodotti.info.prezzoVendita'),  value: fmt(p.prezzo) },
            { label: t('prodotti.info.prezzoAcquisto'), value: fmt(p.prezzoAcquisto) },
            { label: t('prodotti.info.iva'),            value: p.iva != null ? `${p.iva}%` : undefined },
          ],
        },
        {
          title: t('prodotti.info.magazzino'),
          rows: [
            { label: t('prodotti.info.quantita'),       value: p.quantita != null ? String(p.quantita) + (p.unitaMisura ? ' ' + p.unitaMisura : '') : undefined },
            { label: t('prodotti.info.sogliaMinima'),   value: p.sogliaMinima != null ? String(p.sogliaMinima) : undefined },
            { label: t('prodotti.info.unitaMisura'),    value: p.unitaMisura },
            { label: t('prodotti.info.conVarianti'),    value: p.haVarianti ? t('prodotti.info.si') : undefined },
          ],
        },
        {
          title: t('prodotti.info.logistica'),
          rows: [
            { label: t('prodotti.info.pesoUnitario'),   value: p.peso != null ? `${p.peso} kg` : undefined },
            { label: t('prodotti.info.dimensioni'),     value: p.dimensioni || undefined },
            { label: t('prodotti.info.immagine'),       value: p.haImmagine ? t('prodotti.info.si') : undefined },
          ],
        },
      ],
    };
    if (p.haVarianti && p.varianti?.length) {
      data.sections.push({
        title: t('prodotti.info.varianti'),
        rows: p.varianti.map(v => ({
          label: [v.taglia, v.colore].filter(x => !!x).join(' / ') || `#${v.id}`,
          value: t('prodotti.info.qtaLabel', { q: v.quantita }) + (v.barcode ? ' · ' + v.barcode : ''),
        })),
      });
    }
    this.dialog.open(InfoDialogComponent, { data, width: '520px', maxWidth: '95vw' });
  }

  readonly exportCols: ExcelColumn<Prodotto>[] = [
    { header: this.i18n.t('prodotti.field.codice'),          field: 'codice',          width: 18 },
    { header: this.i18n.t('prodotti.field.descrizione'),     field: 'descrizione',     width: 32 },
    { header: this.i18n.t('prodotti.field.categoria'),       field: 'categoria',       width: 18 },
    { header: this.i18n.t('prodotti.field.codiceFornitore'), field: 'codiceFornitore', width: 16 },
    { header: this.i18n.t('prodotti.field.barcode'),         field: 'barcode',         width: 16 },
    { header: this.i18n.t('prodotti.field.prezzo'),          field: 'prezzo',          width: 12 },
    { header: this.i18n.t('prodotti.field.prezzoAcquisto'),  field: 'prezzoAcquisto',  width: 14 },
    { header: this.i18n.t('prodotti.field.iva'),             field: 'iva',             width: 8  },
    { header: this.i18n.t('prodotti.field.quantita'),        field: 'quantita',        width: 10 },
    { header: this.i18n.t('prodotti.field.sogliaMinima'),    field: 'sogliaMinima',    width: 12 },
    { header: this.i18n.t('prodotti.field.unitaMisura'),     field: 'unitaMisura',     width: 12 },
  ];

  importExcel(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    (event.target as HTMLInputElement).value = '';
    this.excel.readFile(file).then(rows => {
      if (!rows.length) { this.snack.open(this.i18n.t('prodotti.msg.fileVuoto'), '', { duration: 3000 }); return; }
      this.dialog.open(ImportMappingDialogComponent, {
        data: { rows, fields: buildProdottiFields(this.i18n), entityType: 'prodotti', entityLabel: this.i18n.t('prodotti.entityLabel'),
                priceVatFields: [
                  { key: 'prezzo', label: this.i18n.t('prodotti.field.prezzoVenditaLabel') },
                  { key: 'prezzoAcquisto', label: this.i18n.t('prodotti.field.prezzoAcquistoLabel') },
                ] },
        disableClose: true,
      }).afterClosed().subscribe((result: MappingResult | null) => {
        if (!result) return;
        const toNum = (s: unknown) => parseFloat(String(s ?? '').replace(',', '.') || '0') || 0;
        const toInt = (s: unknown) => parseInt(String(s ?? '').replace(',', '.') || '0', 10) || 0;
        const v = (key: string, row: Record<string, unknown>) => row[result.mapping[key]] ?? '';
        // L'utente indica per ogni prezzo se nel file è IVA inclusa: in tal caso
        // lo converto in netto (lo storage tiene sempre il netto) usando l'aliquota
        // della riga. Vendita e acquisto sono indipendenti.
        const venditaIvato  = !!result.priceVat?.['prezzo'];
        const acquistoIvato = !!result.priceVat?.['prezzoAcquisto'];
        // Sei decimali, non due: 65,00 ivato al 22% fa 53,278689 netti, e
        // arrotondarlo qui si porta dietro l'errore su ogni riga del documento
        // in cui il prodotto finirà (vedi prezzoNettoDaInput in doc-calc.ts).
        const aNetto = (lordo: number, ivaPerc: number, ivato: boolean) =>
          ivato && ivaPerc > 0 ? +(lordo / (1 + ivaPerc / 100)).toFixed(6) : lordo;
        const records = rows.map(r => {
          const iva = toNum(v('iva', r)) || 22;
          const prezzo = toNum(v('prezzo', r));
          const prezzoAcquisto = toNum(v('prezzoAcquisto', r));
          return {
            codice:          String(v('codice', r)).trim(),
            categoria:       String(v('categoria', r)).trim(),
            descrizione:     String(v('descrizione', r)).trim(),
            codiceFornitore: String(v('codiceFornitore', r)).trim(),
            barcode:         String(v('barcode', r)).trim(),
            prezzo:          aNetto(prezzo, iva, venditaIvato),
            prezzoAcquisto:  prezzoAcquisto ? aNetto(prezzoAcquisto, iva, acquistoIvato) : null,
            iva,
            quantita:        toInt(v('quantita', r)),
            sogliaMinima:    toInt(v('sogliaMinima', r)),
            unitaMisura:     String(v('unitaMisura', r)).trim() || 'pz',
          };
        }).filter(p => p.codice.length > 0);
        if (!records.length) {
          this.snack.open(this.i18n.t('prodotti.msg.nessunProdottoValido'), '', { duration: 5000 });
          return;
        }
        this.ds.importProdotti(records, result.sovrascriviPrezzi ?? false).subscribe({
          next: (res: { created: number; updated: number; skipped: number }) => {
            this.load();
            this.snack.open(this.i18n.t('prodotti.msg.importResult', { created: res.created, updated: res.updated, skipped: res.skipped }), '', { duration: 5000 });
          },
          error: (err: unknown) => {
            this.snack.open(this.i18n.t('prodotti.msg.erroreImport', { msg: httpErrorMessage(err, this.i18n.t('prodotti.msg.erroreSconosciuto')) }), '', { duration: 6000 });
          }
        });
      });
    }).catch(() => {
      this.snack.open(this.i18n.t('prodotti.msg.fileNonLeggibile'), '', { duration: 3000 });
    });
  }

  openInventarioGuidato() {
    this.dialog.open(InventarioDialogComponent, {
      maxWidth: '1040px', width: '96vw', autoFocus: false,
    }).afterClosed().subscribe(esito => {
      if (!esito) return;
      const valFmt = (esito.deltaValore ?? 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true });
      this.snack.open(
        this.i18n.t('inventario.msg.applicato', {
          n: esito.rettificati,
          pezzi: (esito.deltaPezzi > 0 ? '+' : '') + esito.deltaPezzi,
          valore: valFmt,
        }),
        'OK', { duration: 4500, panelClass: 'snack-ok' },
      );
      this.load();
    });
  }

  openRettifica(p: Prodotto) {
    this.dialog.open(RettificaGiacenzaDialogComponent, { data: { prodotto: p }, width: '420px' })
      .afterClosed().subscribe(res => {
        if (!res) return;
        this.ds.rettificaGiacenza(p.id!, res.quantita, res.note).subscribe({
          next: () => { this.load(); this.snack.open(this.i18n.t('prodotti.msg.giacenzaAggiornata'), '', { duration: 2000 }); },
          error: e => this.snack.open(e.error?.error || this.i18n.t('prodotti.msg.erroreRettifica'), '', { duration: 3000 })
        });
      });
  }

  async delete(p: Prodotto) {
    if (!await this.confirm.delete(this.i18n.t('prodotti.msg.confirmDelete', { nome: p.codice }))) return;
    this.ds.deleteProdotto(p.id!).subscribe({
      next: () => { this.load(); this.snack.open(this.i18n.t('prodotti.msg.eliminato'), '', { duration: 2000 }); },
      error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }),
    });
  }
}
