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
import { DocumentViewState, isBulkError } from '../../utils/http-error';

import { GeneraFattureDaDdtDialogComponent } from './genera-fatture-da-ddt-dialog';
import { FatturaDialogComponent, salvaFatturaConControlli } from './fattura-dialog';
import { PAGINA_DOCUMENTO } from '../shared/dialog-documento';
export { GeneraFattureDaDdtDialogComponent, FatturaDialogComponent };

@Component({
  selector: 'app-fatture',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RigheSintesiComponent, CommonModule, FormsModule, MatTableModule, MatSortModule, MatButtonModule, MatIconModule,
            MatDialogModule, MatSnackBarModule, MatCheckboxModule, MatFormFieldModule, MatInputModule,
            MatSelectModule, MatPaginatorModule, MatMenuModule, MatDividerModule, EmptyStateComponent,
            LoadingSkeletonComponent, TableKeyboardNavDirective, ExportMenuComponent, TPipe, TnPipe],
  templateUrl: './fatture.html',
  styleUrl: './fatture.scss'
})
export class FattureComponent implements OnInit, AfterViewInit {
  private confirm = inject(ConfirmService);
  private viewState = inject(ViewStateService);
  private cdr = inject(ChangeDetectorRef);
  i18n = inject(I18nService);
  private allFatture: Fattura[] = [];
  loading = true;
  /** Ultima lettura fallita: distingue "non caricato" da "vuoto". */
  caricamentoKo = false;
  dataSource = new MatTableDataSource<Fattura>();
  displayedColumns = ['select', 'numero', 'dataEmissione', 'clienteNome', 'totale', 'stato', 'azioni'];
  selection = new SelectionModel<Fattura>(true, []);

  readonly mesi = [1,2,3,4,5,6,7,8,9,10,11,12].map(v => ({ v, l: this.i18n.t('fatture.mese.' + v) }));
  // Filtri multipli: ogni select tiene una lista di valori (array vuoto = "tutti").
  // Così si possono vedere insieme più clienti, più anni, più stati, ecc.
  filtroAnni: number[] = [];
  filtroMesi: number[] = [];
  filtroClienti: number[] = [];
  /** Prodotti dentro i documenti, mostrati sotto al cliente quando si filtra per cliente. */
  righeDoc = new RigheDocumenti(inject(DataService), 'fatture');
  filtroStati: string[] = [];
  filtroDaPagare = false;
  busy = false;

  get anni() { return [...new Set(this.allFatture.map(f => +f.dataEmissione.substring(0, 4)))].sort().reverse(); }

  /** Dettaglio dello storno parziale: quanto è stato stornato e su quale totale. */
  tooltipStornoParziale(f: Fattura): string {
    const eur = (n: number) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }).format(n);
    return this.i18n.t('fatture.badge.stornataParzialeTooltip', {
      importo: eur(f.stornato ?? 0), totale: eur(f.totale ?? 0),
    });
  }
  get daPagareCount() { return this.allFatture.filter(f => f.stato === 'EMESSA').length; }
  get clientiList() {
    const map = new Map<number, string>();
    this.allFatture.forEach(f => { if (f.clienteId) map.set(f.clienteId, f.clienteNome ?? ''); });
    return [...map.entries()].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  }

  @ViewChild(MatSort) sort!: MatSort;
  @ViewChild(MatPaginator) paginator!: MatPaginator;

  notificheConfig: NotificheConfig = {};

  constructor(private ds: DataService, private dialog: MatDialog, private snack: MatSnackBar, private printSvc: PrintService, public excel: ExcelService) {}

  @HostListener('window:keydown', ['$event'])
  onWindowKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N')) {
      if (this.dialog.openDialogs.length) return;
      e.preventDefault();
      this.open();
    }
  }

  ngOnInit() {
    // Ripristino filtri/ordinamento dalla sessione precedente (prima del prefill,
    // così un'eventuale apertura "filtrata da cliente" prevale sullo stato salvato).
    const vs = this.viewState.read<DocumentViewState>('fatture');
    if (vs) {
      if (Array.isArray(vs.filtroAnni)) this.filtroAnni = vs.filtroAnni;
      if (Array.isArray(vs.filtroMesi)) this.filtroMesi = vs.filtroMesi;
      if (Array.isArray(vs.filtroClienti)) this.filtroClienti = vs.filtroClienti;
      if (Array.isArray(vs.filtroStati)) this.filtroStati = vs.filtroStati;
      if (typeof vs.filtroDaPagare === 'boolean') this.filtroDaPagare = vs.filtroDaPagare;
    }
    // Apertura da scheda cliente ("Fatture" nel kebab): filtra subito su quel cliente.
    const fc = consumePrefill<number>('filtroCliente');
    if (fc) { this.filtroAnni = []; this.filtroMesi = []; this.filtroStati = []; this.filtroDaPagare = false; this.filtroClienti = [fc]; }
    this.load();
    this.ds.getAzienda().subscribe(a => {
      this.notificheConfig = a.notificheConfig ?? { avvisoInsolutiDdt: true, avvisoInsolutiFattura: true };
      this.cdr.markForCheck();
    });
    const bozza = consumePrefill('nuovaBozza');
    if (bozza) setTimeout(() => this.open(bozza as Fattura), 0);
    if (consumePrefill<boolean>('generaDaDdt')) setTimeout(() => this.openGeneraDaDdt(), 0);
  }

  ngAfterViewInit() {
    this.dataSource.sort = this.sort;
    const vs = this.viewState.read<DocumentViewState>('fatture');
    if (vs?.sortActive && this.sort) {
      this.sort.active = vs.sortActive;
      this.sort.direction = vs.sortDir ?? '';
      this.dataSource.sort = this.sort;
    }
    this.dataSource.paginator = this.paginator;
    this.dataSource.sortingDataAccessor = (item, prop) => {
      switch (prop) {
        case 'numero': {
          const n = item.numero || '';
          const slash = n.match(/^(\d+)\/(\d+)$/);
          if (slash) return parseInt(slash[1], 10) * 100000 + parseInt(slash[2], 10);
          const plain = n.match(/(\d+)/);
          return plain ? parseInt(plain[1], 10) : 0;
        }
        case 'totale': return item.totale ?? 0;
        case 'dataEmissione': return item.dataEmissione ?? '';
        default: return String((item as unknown as Record<string, unknown>)[prop] ?? '');
      }
    };
    this.dataSource.filterPredicate = (data, filter) =>
      [data.numero, data.clienteNome, data.stato].some(v => v?.toLowerCase().includes(filter));
  }

  load() {
    this.loading = true;
    this.caricamentoKo = false;
    this.cdr.markForCheck();
    this.ds.getFatture().subscribe({
      next: f => {
        this.allFatture = f;
        this.righeDoc.invalida(); this.applyFilters();
        this.selection.clear();
        this.loading = false;
        this.cdr.markForCheck();
      },
      // Una lettura fallita NON è un elenco vuoto: senza questo flag la tabella
      // mostrava "Ancora nessuna fattura — crea la tua prima fattura".
      error: () => { this.loading = false; this.caricamentoKo = true; this.cdr.markForCheck(); },
    });
  }

  applyFilters() {
    let data = this.allFatture;
    if (this.filtroAnni.length) data = data.filter(f => this.filtroAnni.includes(+f.dataEmissione.substring(0, 4)));
    if (this.filtroMesi.length) data = data.filter(f => this.filtroMesi.includes(+f.dataEmissione.substring(5, 7)));
    if (this.filtroClienti.length) data = data.filter(f => f.clienteId != null && this.filtroClienti.includes(f.clienteId));
    if (this.filtroStati.length) data = data.filter(f => this.filtroStati.includes(f.stato));
    if (this.filtroDaPagare) data = data.filter(f => f.stato === 'EMESSA');
    this.dataSource.data = data;
    if (this.paginator) this.dataSource.paginator = this.paginator;
    this.righeDoc.aggiorna(this.filtroClienti);
    this.saveViewState();
  }

  /** Persiste filtri e ordinamento correnti per ritrovarli alla riapertura. */
  saveViewState(): void {
    this.viewState.write('fatture', {
      filtroAnni: this.filtroAnni,
      filtroMesi: this.filtroMesi,
      filtroClienti: this.filtroClienti,
      filtroStati: this.filtroStati,
      filtroDaPagare: this.filtroDaPagare,
      sortActive: this.sort?.active ?? null,
      sortDir: this.sort?.direction ?? null,
    });
  }

  resetFiltri() {
    this.filtroAnni = []; this.filtroMesi = []; this.filtroClienti = []; this.filtroStati = []; this.filtroDaPagare = false;
    this.dataSource.filter = '';
    this.applyFilters();
    this.saveViewState();
  }

  applyFilter(event: Event) {
    this.dataSource.filter = (event.target as HTMLInputElement).value.trim().toLowerCase();
  }

  print() {
    const t = (k: string) => this.i18n.t(k);
    const rows = this.selection.hasValue() ? this.selection.selected : this.dataSource.data;
    const d = (s: string) => { const p = (s||'').substring(0,10).split('-'); return p.length===3?`${p[2]}/${p[1]}/${p[0]}`:'—'; };
    const e = (n: number|undefined) => new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR', useGrouping: true}).format(n??0);
    const body = rows.map(f=>`<tr><td>${f.numero}</td><td>${d(f.dataEmissione)}</td><td>${f.clienteNome||'—'}</td><td class="r">${e(f.totale)}</td><td>${f.stato}</td></tr>`).join('');
    const html = `<!DOCTYPE html><html><head><title>${t('nav.fatture')}</title><style>body{font-family:Arial,sans-serif;font-size:12px;margin:20px}h1{font-size:16px;margin:0 0 12px}table{width:100%;border-collapse:collapse}th{background:#f8fafc;padding:8px;text-align:left;border-bottom:2px solid #ddd;font-size:11px}td{padding:6px 8px;border-bottom:1px solid #f0f0f0}.r{text-align:right;font-weight:600}</style></head><body><h1>${t('nav.fatture')}</h1><table><thead><tr><th>${t('fatture.col.numero')}</th><th>${t('fatture.col.data')}</th><th>${t('fatture.col.cliente')}</th><th class="r">${t('fatture.col.importo')}</th><th>${t('fatture.col.stato')}</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
    const w = window.open('','_blank'); if(w){w.document.write(html);w.document.close();w.print();}
  }

  readonly exportCols: ExcelColumn<Fattura>[] = [
    { header: this.i18n.t('fatture.col.numero'),     field: 'numero',        width: 16 },
    { header: this.i18n.t('fatture.col.data'),       field: 'dataEmissione', width: 14 },
    { header: this.i18n.t('fatture.col.cliente'),    field: 'clienteNome',   width: 30 },
    { header: this.i18n.t('fatture.col.imponibile'), field: 'imponibile',    width: 14 },
    { header: this.i18n.t('fatture.col.importo'),    field: 'totale',        width: 14 },
    { header: this.i18n.t('fatture.col.stato'),      field: 'stato',         width: 14 },
  ];
  /** Righe da esportare: le selezionate se ce ne sono, altrimenti tutta la lista. */
  get exportRows(): Fattura[] { return this.selection.hasValue() ? this.selection.selected : this.dataSource.data; }

  get totaleLista(): number {
    return this.dataSource.data.reduce((s, r) => s + (Number(r.totale) || 0), 0);
  }

  get fatture() { return this.dataSource.data; }
  /** Somma dei soli documenti selezionati (per la barra totali in fondo alla lista). */
  get totaleSelezione(): number { return this.selection.selected.reduce((s, x) => s + (Number(x.totale) || 0), 0); }
  hasActiveFilters() { return !!(this.filtroAnni.length || this.filtroMesi.length || this.filtroClienti.length || this.filtroStati.length || this.filtroDaPagare || this.dataSource.filter); }
  isAllSelected() { return this.allFatture.length > 0 && this.selection.selected.length === this.dataSource.data.length; }
  toggleAll() { this.isAllSelected() ? this.selection.clear() : this.dataSource.data.forEach(r => this.selection.select(r)); }

  setStato(f: Fattura, stato: string) {
    this.busy = true;
    this.cdr.markForCheck();
    this.ds.setFatturaStato(f.id!, stato).subscribe({
      next: () => { this.busy = false; this.cdr.markForCheck(); this.load(); },
      error: e => { this.busy = false; this.cdr.markForCheck(); this.snack.open(e.message || this.i18n.t('fatture.msg.erroreAggiornamentoStato'), 'OK', { duration: 4000, panelClass: 'snack-error' }); }
    });
  }
  bulkSetStato(stato: string) {
    const selezionate = this.selection.selected;
    if (!selezionate.length || this.busy) return;
    this.busy = true;
    this.cdr.markForCheck();
    forkJoin(selezionate.map(f =>
      this.ds.setFatturaStato(f.id!, stato).pipe(catchError(err => of({ __error: err, fattura: f })))
    )).subscribe(results => {
      this.busy = false;
      this.cdr.markForCheck();
      const errori = results.filter(isBulkError);
      if (errori.length) {
        this.snack.open(this.i18n.tn('fatture.msg.nonAggiornate', errori.length), 'OK', { duration: 5000, panelClass: 'snack-error' });
      } else {
        this.snack.open(this.i18n.tn('fatture.msg.aggiornate', selezionate.length), '', { duration: 2500, panelClass: 'snack-ok' });
      }
      this.selection.clear();
      this.load();
    });
  }

  async bulkElimina() {
    const sel = this.selection.selected;
    if (!sel.length || this.busy) return;
    const n = sel.length;
    if (!await this.confirm.delete(this.i18n.tn('fatture.msg.confirmBulkDelete', n))) return;
    this.busy = true;
    this.cdr.markForCheck();
    // Cattura i documenti completi PRIMA di eliminarli, così "ANNULLA" può ricrearli.
    forkJoin(sel.map(f => this.ds.getFatturaById(f.id!).pipe(catchError(() => of(null))))).subscribe(fulls => {
      const backups = fulls.filter(Boolean);
      forkJoin(sel.map(f => this.ds.deleteFattura(f.id!).pipe(catchError(err => of({ __error: err }))))).subscribe(results => {
        this.busy = false;
        this.cdr.markForCheck();
        const errori = results.filter(isBulkError).length;
        this.selection.clear();
        this.load();
        const msg = errori
          ? `${this.i18n.tn('fatture.msg.eliminate', n - errori)}, ${this.i18n.tn('fatture.msg.nonEliminabili', errori)}`
          : this.i18n.tn('fatture.msg.eliminate', n);
        const ref = this.snack.open(msg, this.i18n.t('prodotti.msg.annullaAzione'), { duration: 6000, panelClass: 'snack-ok' });
        ref.onAction().subscribe(() => {
          forkJoin(backups.filter((x): x is Fattura => !!x).map(full => { const { id: _id, ...p } = full; return this.ds.createFattura(p).pipe(catchError(() => of(null))); }))
            .subscribe(() => { this.load(); this.snack.open(this.i18n.t('fatture.msg.fattureRipristinate'), '', { duration: 2000, panelClass: 'snack-ok' }); });
        });
      });
    });
  }

  openGeneraDaDdt() {
    const ref = this.dialog.open(GeneraFattureDaDdtDialogComponent, {
      width: '700px', maxWidth: '98vw', maxHeight: '92vh'
    });
    ref.afterClosed().subscribe((result: unknown[] | undefined) => {
      if (!result?.length) return;
      this.load();
      this.snack.open(this.i18n.tn('fatture.msg.fattureGenerate', result.length), '', { duration: 3000 });
    });
  }

  open(f?: Fattura) {
    const numeriEsistenti = this.allFatture.filter(x => x.id !== f?.id).map(x => x.numero);
    const ref = this.dialog.open(FatturaDialogComponent, {
      data: {
        ...(f ?? {}), numeriEsistenti,
        // Contesto per i controlli di "Salva e stampa" dentro il dialog stesso
        // (stessi controlli del salvataggio da lista, vedi salvaFatturaConControlli).
        _fattureEsistenti: this.dataSource.data,
        _notificheConfig: this.notificheConfig,
      }, ...PAGINA_DOCUMENTO,
    });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      salvaFatturaConControlli({
        result,
        esistenti: this.dataSource.data,
        notificheConfig: this.notificheConfig,
        ds: this.ds, dialog: this.dialog, confirm: this.confirm, i18n: this.i18n, snack: this.snack,
        onSalvato: () => { this.load(); this.snack.open(this.i18n.t('fatture.msg.salvato'), '', { duration: 2000 }); },
      });
    });
  }

  printDoc(f: Fattura) { this.printSvc.printFattura(f.id!); }

  /**
   * Scarica l'XML. Se in Impostazioni → SDI la copia di cortesia è accesa
   * (di serie lo è), il PDF viene composto adesso e infilato nel file: così è
   * sempre quello aggiornato, e non c'è una copia da tenere allineata.
   */
  async downloadXml(f: Fattura) {
    const scarica = (contenuto: Blob | string) => {
      const blob = typeof contenuto === 'string' ? null : contenuto;
      const a = document.createElement('a');
      a.href = blob ? URL.createObjectURL(blob) : (contenuto as string);
      a.download = `FatturaPA_${f.numero}.xml`;
      a.click();
      if (blob) setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    const pdf = await this.pdfPerSdi(f);
    if (!pdf) { scarica(`${environment.apiUrl}/fattura-xml/${f.id}`); return; }
    this.ds.fatturaXmlConPdf(f.id!, pdf.nome, pdf.base64).subscribe({
      next: blob => scarica(blob),
      error: e => this.snack.open(e.error?.error || this.i18n.t('fatture.msg.erroreSdi', { msg: e.message }), '', { duration: 5000, panelClass: 'snack-error' }),
    });
  }

  /**
   * Il PDF da allegare, o null se l'impostazione è spenta o la stampa fallisce:
   * in quel caso la fattura parte comunque, senza copia di cortesia — meglio una
   * fattura senza PDF che una fattura non inviata.
   */
  private async pdfPerSdi(f: Fattura): Promise<{ nome: string; base64: string } | null> {
    try {
      const az = await firstValueFrom(this.ds.getAzienda());
      if (az?.allegaPdfSdi === false) return null;
      const file = await this.printSvc.fileFattura(f.id!);
      const base64 = await new Promise<string>((ok, ko) => {
        const lettore = new FileReader();
        lettore.onload = () => ok(String(lettore.result).split(',')[1] ?? '');
        lettore.onerror = () => ko(lettore.error);
        lettore.readAsDataURL(file);
      });
      return { nome: file.name, base64 };
    } catch {
      return null;
    }
  }

  inviaEmail(f: Fattura) {
    forkJoin({ az: this.ds.getAzienda(), clienti: this.ds.getClienti() }).subscribe(({ az, clienti }) => {
      const cliente = clienti.find(c => c.id === f.clienteId);
      const ref = this.dialog.open(EmailDialogComponent, {
        width: '560px', maxWidth: '95vw',
        data: {
          title: this.i18n.t('fatture.msg.inviaEmailTitle', { numero: f.numero! }),
          subtitle: cliente?.ragioneSociale ? this.i18n.t('fatture.msg.inviaEmailA', { nome: cliente.ragioneSociale }) : undefined,
          destinatario: cliente?.email || '',
          telefono: cliente?.cellulare || cliente?.telefono || '',
          testo: az?.emailCorpoDocumento || '',
          tipo: 'fattura',
          vars: {
            cliente: cliente?.ragioneSociale || f.clienteNome || '',
            numero: f.numero || '',
            data: f.dataEmissione || '',
            totale: f.totale != null ? new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }).format(f.totale) : '',
            azienda: az?.ragioneSociale || '',
          },
        },
      });
      ref.afterClosed().subscribe(result => {
        if (!result) return;
        this.ds.sendFatturaEmail(f.id!, result.destinatario, result.testo || undefined).subscribe({
          next: () => this.snack.open(this.i18n.t('fatture.msg.emailInviata'), '', { duration: 2000 }),
          error: e => this.snack.open(this.i18n.t('fatture.msg.erroreEmail', { msg: e.error?.error || e.message }), '', { duration: 4000 })
        });
      });
    });
  }


  inviaSdi(f: Fattura) {
    this.ds.validateFatturaXml(f.id!).subscribe({
      next: async v => {
        if (!v.ok) {
          await this.confirm.alert({
            title: this.i18n.t('fatture.msg.fatturaNonInviabileTitle'),
            message: this.i18n.t('fatture.msg.fatturaNonInviabileMsg') + '\n\n' +
                     v.errors.map(e => '• ' + e).join('\n') +
                     (v.warnings.length ? '\n\n' + this.i18n.t('fatture.msg.avvisiLabel') + '\n' + v.warnings.map(w => '• ' + w).join('\n') : ''),
          });
          return;
        }
        const prefix = v.warnings.length
          ? `${this.i18n.t('fatture.msg.avvisiLabel')}\n${v.warnings.map(w => '• ' + w).join('\n')}\n\n`
          : '';
        if (!await this.confirm.ask(`${prefix}${this.i18n.t('fatture.msg.confermaInvioSdi', { numero: f.numero! })}`)) return;
        const pdf = await this.pdfPerSdi(f);
        this.ds.inviaFatturaSdi(f.id!, pdf ?? undefined).subscribe({
          next: r => { this.load(); this.snack.open(this.i18n.t(r.canale === 'PEC' ? 'fatture.msg.inviataSdiPec' : 'fatture.msg.inviataSdi', { id: r.idTrasmissione }), '', { duration: r.canale === 'PEC' ? 7000 : 4000, panelClass: 'snack-ok' }); },
          error: e => {
            const msg = e.error?.error || e.message || '';
            if (msg.includes('SDI non configurata')) {
              // Nessun intermediario configurato (Impostazioni → SDI): non è un
              // errore da far scomparire in un toast, è il fallback previsto —
              // scaricare l'XML e caricarlo a mano resta sempre possibile.
              const ref = this.snack.open(
                this.i18n.t('fatture.msg.sdiNonConfigurato'),
                this.i18n.t('fatture.msg.scaricaXmlBtn'), { duration: 9000, panelClass: 'snack-error' }
              );
              ref.onAction().subscribe(() => this.downloadXml(f));
            } else {
              this.snack.open(this.i18n.t('fatture.msg.erroreSdi', { msg }), '', { duration: 5000, panelClass: 'snack-error' });
            }
          }
        });
      },
      error: () => this.snack.open(this.i18n.t('fatture.msg.erroreControlloFattura'), 'OK',
                                   { duration: 5000, panelClass: 'snack-error' })
    });
  }

  info(f: Fattura) {
    this.ds.getFatturaPrint(f.id!).subscribe(doc => {
      const righe: RigaDocumento[] = doc.righe ?? [];
      const imponibile = righe.reduce((s, r) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100), 0);
      const ivaT = righe.reduce((s, r) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100) * r.iva / 100, 0);
      const extra: { label: string; value: string }[] = [];
      if (doc.tipoPagamentoNome) extra.push({ label: this.i18n.t('fatture.info.pagamento'), value: doc.tipoPagamentoNome });
      if (doc.statoSdi) extra.push({ label: this.i18n.t('fatture.info.sdi'), value: doc.statoSdi });
      this.dialog.open(DocInfoDialogComponent, {
        data: {
          tipo: 'FATTURA', numero: doc.numero, data: doc.dataEmissione, stato: doc.stato,
          controparteLabel: this.i18n.t('fatture.info.cliente'),
          controparte: doc.cliente?.ragioneSociale || f.clienteNome || '—',
          controparteInfo: [
            [doc.cliente?.via, [doc.cliente?.cap, doc.cliente?.citta].filter(Boolean).join(' ')].filter(Boolean).join(', '),
            doc.cliente?.pIva ? `P.IVA: ${doc.cliente.pIva}` : '',
            doc.cliente?.email ?? '',
          ].filter(Boolean) as string[],
          totale: imponibile + ivaT,
          imponibile,
          righe,
          extraFields: extra,
          note: doc.note,
        } as DocInfoData,
        width: '720px', maxWidth: '98vw', maxHeight: '92vh',
      });
    });
  }

  /** Id delle fatture in corso di duplicazione: evita un doppio clic rapido sul
   *  kebab → "Duplica" (il menu si chiude subito, quindi non basta disabilitare
   *  il bottone) che creerebbe due copie della stessa fattura. */
  private duplicating = new Set<number>();

  duplicate(f: Fattura) {
    if (!f.id || this.duplicating.has(f.id)) return;
    this.duplicating.add(f.id);
    const fine = () => this.duplicating.delete(f.id!);
    forkJoin({ full: this.ds.getFatturaById(f.id!), num: this.ds.getNextNumero('fatture') }).subscribe({
      next: ({ full, num }) => {
        const { id: _id, ...pre } = full;
        pre.numero = String(num.numero);
        pre.dataEmissione = isoOggi();
        pre.stato = 'EMESSA';
        pre.ddtIds = [];
        this.ds.createFattura(pre).subscribe({
          next: () => { fine(); this.load(); this.snack.open(this.i18n.t('fatture.msg.fatturaDuplicata', { numero: pre.numero! }), '', { duration: 2500, panelClass: 'snack-ok' }); },
          error: e => { fine(); this.snack.open(e.message || this.i18n.t('fatture.msg.erroreDuplicazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }); }
        });
      },
      error: e => { fine(); this.snack.open(this.i18n.t('fatture.msg.errore', { msg: e.message || '' }), 'OK', { duration: 4000 }); }
    });
  }

  async delete(f: Fattura) {
    if (!await this.confirm.delete(this.i18n.t('fatture.msg.confirmDelete', { numero: f.numero! }))) return;
    this.ds.getFatturaById(f.id!).subscribe(full => {
      this.ds.deleteFattura(f.id!).subscribe({
        next: () => {
          this.load();
          const ref = this.snack.open(this.i18n.t('fatture.msg.fatturaEliminata', { numero: f.numero! }), this.i18n.t('prodotti.msg.annullaAzione'), { duration: 6000, panelClass: 'snack-ok' });
          ref.onAction().subscribe(() => {
            const { id: _id, ...payload } = full;
            this.ds.createFattura(payload).subscribe({
              next: () => { this.load(); this.snack.open(this.i18n.t('fatture.msg.fatturaRipristinata'), '', { duration: 2000, panelClass: 'snack-ok' }); },
              error: e => this.snack.open(this.i18n.t('fatture.msg.ripristinoFallito', { msg: e.message || '' }), 'OK', { duration: 4000, panelClass: 'snack-error' })
            });
          });
        },
        error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }),
      });
    });
  }
}
