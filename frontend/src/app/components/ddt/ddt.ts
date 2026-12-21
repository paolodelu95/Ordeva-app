import { inject, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, AfterViewInit, OnDestroy, Inject, ViewChild, ViewChildren, QueryList, ElementRef, HostListener, DestroyRef } from '@angular/core';
import { DraftService } from '../../services/draft.service';
import { RIGHE_STYLES } from '../shared/righe-styles';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { MatTabsModule } from '@angular/material/tabs';
import { SelectionModel } from '@angular/cdk/collections';
import { DragDropModule, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { tap } from 'rxjs';
import { DataService } from '../../services/data.service';
import { PrintService } from '../../services/print.service';
import { ExcelService, ExcelColumn } from '../../services/excel.service';
import { ExportMenuComponent } from '../shared/export-menu';
import { ViewStateService } from '../../services/view-state.service';

import { Ddt, Fattura, Cliente, Fornitore, ClienteIndirizzo, Prodotto, RigaDocumento, UnitaMisura, NotaRapida, NotificheConfig } from '../../models';
import { consumePrefill } from '../../utils/nav-prefill';
import { findProdottoByCodice } from '../../utils/prodotto-match';
import { scrollFocusLastRiga } from '../../utils/scroll';
import { numeroUnivocoValidator, setNumeriEsistenti } from '../../utils/numero-univoco';
import { docRigaTotale, prezzoNettoDaInput, imponibileRighe, num, prezzoPerInput } from '../../utils/doc-calc';
import { ProdottoPickerComponent, ProdottoPick } from '../shared/prodotto-picker';
import { creaProdottoDaRiga } from '../../utils/crea-prodotto-da-riga';
import { FatturaDialogComponent } from '../fatture/fatture';
import { DocInfoDialogComponent, DocInfoData } from '../shared/doc-info-dialog';
import { AvvisoInsolutiService } from '../../services/avviso-insoluti.service';
import { EmailDialogComponent } from '../shared/email-dialog';
import { CopiaRigheDialogComponent, CopiaRigheDialogData } from '../shared/copia-righe-dialog';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { DocLockService } from '../../services/doc-lock.service';
import { DocumentDirtyService } from '../../services/document-dirty.service';
import { TableKeyboardNavDirective } from '../shared/table-keyboard-nav.directive';
import { I18nService } from '../../services/i18n.service';
import { PrezzoFormatService } from '../../services/prezzo-format.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { selezionabili } from '../../utils/anagrafiche';
import { righeDaSalvare } from '../../utils/righe-documento';
import { gestitoAScorta, quantitaScaricate, avvisoScorta, AvvisoScorta } from '../../utils/scorta';
import { isoOggi, isoOraLocale } from '../../utils/data-locale';
import { RigheSintesiComponent, RigheDocumenti } from '../shared/righe-sintesi';
import { DocumentViewState, isBulkError } from '../../utils/http-error';

import { DdtDialogComponent, salvaDdtConControlli } from './ddt-dialog';
export { DdtDialogComponent };

@Component({
  selector: 'app-ddt',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RigheSintesiComponent, CommonModule, FormsModule, MatTableModule, MatSortModule, MatButtonModule, MatIconModule,
            MatDialogModule, MatSnackBarModule, MatCheckboxModule, MatFormFieldModule, MatInputModule,
            MatSelectModule, MatPaginatorModule, MatMenuModule, EmptyStateComponent, TableKeyboardNavDirective, ExportMenuComponent, TPipe, TnPipe],
  templateUrl: './ddt.html',
  styleUrl: './ddt.scss'
})
export class DdtComponent implements OnInit, AfterViewInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  private cdr = inject(ChangeDetectorRef);
  i18n = inject(I18nService);
  private confirm = inject(ConfirmService);
  private allDdt: Ddt[] = [];
  dataSource = new MatTableDataSource<Ddt>();
  displayedColumns = ['select', 'numero', 'dataEmissione', 'clienteNome', 'totale', 'stato', 'fattura', 'azioni'];
  selection = new SelectionModel<Ddt>(true, []);

  readonly mesi = [1,2,3,4,5,6,7,8,9,10,11,12].map(v => ({ v, l: this.i18n.t('fatture.mese.' + v) }));
  // Filtri multipli: array vuoto = "tutti" (si possono scegliere più anni/mesi/clienti).
  filtroAnni: number[] = [];
  filtroMesi: number[] = [];
  filtroClienti: number[] = [];
  /** Prodotti dentro i documenti, mostrati sotto al cliente quando si filtra per cliente. */
  righeDoc = new RigheDocumenti(inject(DataService), 'ddt');
  filtroDaFatturare = false;

  get anni() { return [...new Set(this.allDdt.map(d => +d.dataEmissione.substring(0, 4)))].sort().reverse(); }
  get daFatturareCount() { return this.allDdt.filter(d => !d.fatturaId && d.stato !== 'ANNULLATO').length; }
  get clientiList() {
    const map = new Map<number, string>();
    this.allDdt.forEach(d => { if (d.clienteId) map.set(d.clienteId, d.clienteNome ?? ''); });
    return [...map.entries()].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  }
  get ddt() { return this.dataSource.data; }
  /** Somma dei soli documenti selezionati (per la barra totali in fondo alla lista). */
  get totaleSelezione(): number { return this.selection.selected.reduce((s, x) => s + (Number(x.totale) || 0), 0); }

  @ViewChild(MatSort) sort!: MatSort;
  @ViewChild(MatPaginator) paginator!: MatPaginator;

  notificheConfig: NotificheConfig = {};

  constructor(private ds: DataService, private dialog: MatDialog, private snack: MatSnackBar, private printSvc: PrintService, public excel: ExcelService, private viewState: ViewStateService) {}

  @HostListener('window:keydown', ['$event'])
  onWindowKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N')) {
      if (this.dialog.openDialogs.length) return;
      e.preventDefault();
      this.open();
    }
  }

  get totaleLista(): number { return this.dataSource.data.reduce((s, r) => s + (Number(r.totale) || 0), 0); }

  readonly exportCols: ExcelColumn<Ddt>[] = [
    { header: this.i18n.t('ddt.col.numero'),           field: 'numero',        width: 14 },
    { header: this.i18n.t('ddt.col.data'),             field: 'dataEmissione', width: 14 },
    { header: this.i18n.t('ddt.col.clienteFornitore'), field: 'clienteNome',   width: 30 },
    { header: this.i18n.t('ddt.col.importo'),          field: 'totale',        width: 14 },
    { header: this.i18n.t('ddt.col.stato'),            field: 'stato',         width: 14 },
  ];
  /** Righe da esportare: le selezionate se ce ne sono, altrimenti tutta la lista. */
  get exportRows(): Ddt[] { return this.selection.hasValue() ? this.selection.selected : this.dataSource.data; }

  ngOnInit() {
    // Ripristino filtri/ordinamento salvati (prima del prefill, che può sovrascrivere).
    const vs = this.viewState.read<DocumentViewState>('ddt');
    if (vs) {
      if (Array.isArray(vs.filtroAnni)) this.filtroAnni = vs.filtroAnni;
      if (Array.isArray(vs.filtroMesi)) this.filtroMesi = vs.filtroMesi;
      if (Array.isArray(vs.filtroClienti)) this.filtroClienti = vs.filtroClienti;
      if (typeof vs.filtroDaFatturare === 'boolean') this.filtroDaFatturare = vs.filtroDaFatturare;
    }
    this.load();
    this.ds.getAzienda().subscribe(a => {
      this.notificheConfig = a.notificheConfig ?? { avvisoInsolutiDdt: true, avvisoInsolutiFattura: true };
      // Serve a sapere se i DDT escono con o senza prezzi, e quindi quale
      // alternativa proporre nel menu di stampa.
      this.ddtConPrezzi = a.templateConfig?.ddtPrezzi !== false;
      this.cdr.markForCheck();
    });
    const bozza = consumePrefill('nuovaBozza');
    if (bozza) setTimeout(() => this.open(bozza as Ddt), 0);
    // Apertura di un DDT preciso da un'altra schermata (es. Conto vendita).
    this.daAprire = consumePrefill<number>('apriDdt');
  }

  ngAfterViewInit() {
    this.dataSource.sort = this.sort;
    const vs = this.viewState.read<DocumentViewState>('ddt');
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
      [data.numero, data.clienteNome, data.controparteNome, data.fornitoreNome, data.stato].some(v => v?.toLowerCase().includes(filter));
  }

  load() {
    this.caricamentoKo = false;
    this.ds.getDdt().pipe(tap({ error: () => { this.caricamentoKo = true; this.cdr.markForCheck(); } })).subscribe(d => {
      this.allDdt = d; this.righeDoc.invalida(); this.applyFilters(); this.selection.clear();
      this.cdr.markForCheck();
      const da = this.daAprire ? d.find(x => x.id === this.daAprire) : undefined;
      this.daAprire = null;
      if (da) this.open(da);
    });
    this.ds.getClienti().subscribe(cs => {
      this.prezziClienti = new Map(cs.filter(c => c.id != null && c.ddtPrezzi != null).map(c => [c.id!, c.ddtPrezzi!]));
      this.cdr.markForCheck();
    });
  }

  applyFilters() {
    let data = this.allDdt;
    if (this.filtroAnni.length) data = data.filter(d => this.filtroAnni.includes(+d.dataEmissione.substring(0, 4)));
    if (this.filtroMesi.length) data = data.filter(d => this.filtroMesi.includes(+d.dataEmissione.substring(5, 7)));
    if (this.filtroClienti.length) data = data.filter(d => d.clienteId != null && this.filtroClienti.includes(d.clienteId));
    if (this.filtroDaFatturare) data = data.filter(d => !d.fatturaId && d.stato !== 'ANNULLATO');
    this.dataSource.data = data;
    if (this.paginator) this.dataSource.paginator = this.paginator;
    this.righeDoc.aggiorna(this.filtroClienti);
    this.saveViewState();
  }

  /** Persiste filtri e ordinamento correnti per la sezione 'ddt'. */
  saveViewState(): void {
    this.viewState.write('ddt', {
      filtroAnni: this.filtroAnni,
      filtroMesi: this.filtroMesi,
      filtroClienti: this.filtroClienti,
      filtroDaFatturare: this.filtroDaFatturare,
      sortActive: this.sort?.active ?? null,
      sortDir: this.sort?.direction ?? null,
    });
  }

  resetFiltri() {
    this.filtroAnni = []; this.filtroMesi = []; this.filtroClienti = []; this.filtroDaFatturare = false;
    this.dataSource.filter = ''; this.applyFilters();
    this.saveViewState();
  }

  print() {
    const t = (k: string) => this.i18n.t(k);
    const rows = this.selection.hasValue() ? this.selection.selected : this.dataSource.data;
    const d = (s: string) => { const p = (s||'').substring(0,10).split('-'); return p.length===3?`${p[2]}/${p[1]}/${p[0]}`:'—'; };
    const e = (n: number|undefined) => new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR', useGrouping: true}).format(n??0);
    const body = rows.map(r=>`<tr><td>${r.numero}</td><td>${d(r.dataEmissione)}</td><td>${r.clienteNome||'—'}</td><td class="r">${e(r.totale)}</td><td>${r.stato}</td><td>${r.fatturaNumero||'—'}</td></tr>`).join('');
    const html = `<!DOCTYPE html><html><head><title>${t('ddt.title')}</title><style>body{font-family:Arial,sans-serif;font-size:12px;margin:20px}h1{font-size:16px;margin:0 0 12px}table{width:100%;border-collapse:collapse}th{background:#f8fafc;padding:8px;text-align:left;border-bottom:2px solid #ddd;font-size:11px}td{padding:6px 8px;border-bottom:1px solid #f0f0f0}.r{text-align:right;font-weight:600}</style></head><body><h1>${t('ddt.title')}</h1><table><thead><tr><th>${t('ddt.col.numero')}</th><th>${t('ddt.col.data')}</th><th>${t('ddt.filtri.cliente')}</th><th class="r">${t('ddt.col.importo')}</th><th>${t('ddt.col.stato')}</th><th>${t('ddt.col.fattura')}</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
    const w = window.open('','_blank'); if(w){w.document.write(html);w.document.close();w.print();}
  }

  applyFilter(event: Event) {
    this.dataSource.filter = (event.target as HTMLInputElement).value.trim().toLowerCase();
  }

  isAllSelected() { return this.dataSource.data.length > 0 && this.selection.selected.length === this.dataSource.data.length; }
  toggleAll() { this.isAllSelected() ? this.selection.clear() : this.dataSource.data.forEach(r => this.selection.select(r)); }

  setStato(d: Ddt, stato: string) {
    this.ds.setDdtStato(d.id!, stato).subscribe({ next: () => this.load(), error: e => this.snack.open(e.message, '', { duration: 3000 }) });
  }
  bulkSetStato(stato: string) {
    const ids = this.selection.selected.map(d => d.id!);
    if (!ids.length) return;
    forkJoin(ids.map(id => this.ds.setDdtStato(id, stato))).subscribe({
      next: () => { this.selection.clear(); this.load(); },
      error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('ddt.msg.erroreStato'), '', { duration: 3000 })
    });
  }

  async bulkElimina() {
    const sel = this.selection.selected;
    if (!sel.length) return;
    const n = sel.length;
    if (!await this.confirm.delete(this.i18n.tn('ddt.msg.confermaEliminaBulk', n))) return;
    forkJoin(sel.map(d => this.ds.getDdtById(d.id!).pipe(catchError(() => of(null))))).subscribe(fulls => {
      const backups = fulls.filter(Boolean);
      forkJoin(sel.map(d => this.ds.deleteDdt(d.id!).pipe(catchError(err => of({ __error: err }))))).subscribe(results => {
        const errori = results.filter(isBulkError).length;
        this.selection.clear();
        this.load();
        const msg = errori ? this.i18n.t('ddt.msg.eliminatiParziali', { ok: n - errori, errori }) : this.i18n.tn('ddt.msg.eliminatiBulk', n);
        const ref = this.snack.open(msg, this.i18n.t('prodotti.msg.annullaAzione'), { duration: 6000, panelClass: 'snack-ok' });
        ref.onAction().subscribe(() => {
          forkJoin(backups.filter((x): x is Ddt => !!x).map(full => { const { id: _id, ...p } = full; return this.ds.createDdt(p).pipe(catchError(() => of(null))); }))
            .subscribe(() => { this.load(); this.snack.open(this.i18n.t('ddt.msg.ripristinatiBulk'), '', { duration: 2000, panelClass: 'snack-ok' }); });
        });
      });
    });
  }

  /**
   * `conPrezzi` non passato = si segue la scelta del cliente (o, se non ne ha,
   * l'impostazione dell'azienda); passato = si stampa per questa volta nel modo
   * opposto, senza cambiare nessuna delle due.
   */
  printDoc(d: Ddt, conPrezzi?: boolean) { this.printSvc.printDdt(d.id!, conPrezzi); }

  /** DDT da aprire appena la lista è caricata (arrivando da un'altra schermata). */
  private daAprire: number | null = null;

  /** Impostazione dell'azienda, per i clienti senza una scelta loro. */
  ddtConPrezzi = true;
  /** Scelta sui prezzi in stampa dei clienti che ne hanno una (id → con prezzi). */
  private prezziClienti = new Map<number, boolean>();
  /** Come esce di solito il DDT: decide quale voce alternativa mostrare nel menu. */
  prezziPredefiniti(d: Ddt): boolean {
    return (d.clienteId != null ? this.prezziClienti.get(d.clienteId) : undefined) ?? this.ddtConPrezzi;
  }

  inviaEmail(d: Ddt) {
    forkJoin({ az: this.ds.getAzienda(), clienti: this.ds.getClienti() }).subscribe(({ az, clienti }) => {
      const cliente = clienti.find(c => c.id === d.clienteId);
      const ref = this.dialog.open(EmailDialogComponent, {
        width: '560px', maxWidth: '95vw',
        data: {
          title: this.i18n.t('ddt.msg.inviaTitolo', { numero: d.numero }),
          subtitle: cliente?.ragioneSociale ? this.i18n.t('preventivi.msg.aCliente', { nome: cliente.ragioneSociale }) : undefined,
          destinatario: cliente?.email || '',
          telefono: cliente?.cellulare || cliente?.telefono || '',
          testo: az?.emailCorpoDocumento || '',
          tipo: 'ddt',
          vars: {
            cliente: cliente?.ragioneSociale || d.clienteNome || '',
            numero: d.numero || '',
            data: d.dataEmissione || '',
            totale: d.totale != null ? new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }).format(d.totale) : '',
            azienda: az?.ragioneSociale || '',
          },
        },
      });
      ref.afterClosed().subscribe(result => {
        if (!result) return;
        this.ds.sendDdtEmail(d.id!, result.destinatario, result.testo || undefined).subscribe({
          next: () => this.snack.open(this.i18n.t('preventivi.msg.emailInviata'), '', { duration: 2000 }),
          error: e => this.snack.open(this.i18n.t('preventivi.msg.erroreEmail', { msg: e.error?.error || e.message }), '', { duration: 4000 })
        });
      });
    });
  }

  generaFattura(ddt: Ddt) {
    forkJoin({ full: this.ds.getDdtById(ddt.id!), num: this.ds.getNextNumero('fatture') }).subscribe({
      next: ({ full, num }) => {
        if (!full) { this.snack.open(this.i18n.t('ddt.msg.documentoNonDisponibile'), 'OK', { duration: 3000, panelClass: 'snack-error' }); return; }
        const pre: Fattura = {
          numero: String(num.numero),
          dataEmissione: isoOggi(),
          clienteId: ddt.clienteId, ddtIds: [ddt.id!],
          stato: 'EMESSA', righe: full.righe,
        } as Fattura;
        this.dialog.open(FatturaDialogComponent, { data: pre, width: '90vw', maxWidth: '1400px', maxHeight: '95vh' })
          .afterClosed().subscribe(result => {
            if (!result) return;
            this.ds.createFattura(result).subscribe({
              next: () => { this.load(); this.snack.open(this.i18n.t('ddt.msg.fatturaCreata'), '', { duration: 2000, panelClass: 'snack-ok' }); },
              error: e => this.snack.open(e.message || this.i18n.t('ddt.msg.erroreCreazioneFattura'), 'OK', { duration: 4000, panelClass: 'snack-error' })
            });
          });
      },
      error: e => this.snack.open(this.i18n.t('ddt.msg.erroreCaricamento', { msg: e.message || '' }), 'OK', { duration: 4000, panelClass: 'snack-error' })
    });
  }

  apriImpostazioniFattura(fatturaId: number) {
    this.ds.getFatturaById(fatturaId).subscribe(f => this.dialog.open(FatturaDialogComponent, {
      data: f, width: '90vw', maxWidth: '1400px', maxHeight: '95vh'
    }).afterClosed().subscribe(result => {
      if (!result) return;
      this.ds.updateFattura(result).subscribe({ next: () => this.snack.open(this.i18n.t('ddt.msg.salvato'), '', { duration: 2000 }) });
    }));
  }

  open(d?: Ddt) {
    const numeriEsistenti = this.allDdt.filter(x => x.id !== d?.id).map(x => x.numero);
    const ref = this.dialog.open(DdtDialogComponent, {
      data: {
        ...(d ?? {}), numeriEsistenti,
        // Contesto per i controlli di "Salva e stampa" dentro il dialog stesso
        // (stessi controlli del salvataggio da lista, vedi salvaDdtConControlli).
        _notificheConfig: this.notificheConfig,
      },
      width: '90vw', maxWidth: '1400px', maxHeight: '95vh'
    });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      salvaDdtConControlli({
        result,
        notificheConfig: this.notificheConfig,
        ds: this.ds, dialog: this.dialog, i18n: this.i18n, snack: this.snack,
        onSalvato: () => { this.load(); this.snack.open(this.i18n.t('ddt.msg.salvato'), '', { duration: 2000 }); },
      });
    });
  }

  info(d: Ddt) {
    this.ds.getDdtPrint(d.id!).subscribe(doc => {
      const righe: RigaDocumento[] = doc.righe ?? [];
      const imponibile = righe.reduce((s, r) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100), 0);
      const ivaT = righe.reduce((s, r) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100) * r.iva / 100, 0);
      const extra: { label: string; value: string }[] = [];
      if (doc.causaleTrasporto) extra.push({ label: this.i18n.t('ddt.dialog.causale'), value: doc.causaleTrasporto });
      if (doc.porto) extra.push({ label: this.i18n.t('ddt.dialog.porto'), value: doc.porto });
      if (doc.fatturaNumero) extra.push({ label: this.i18n.t('ddt.col.fattura'), value: doc.fatturaNumero });
      this.dialog.open(DocInfoDialogComponent, {
        data: {
          tipo: 'DDT', sottotitolo: this.i18n.t('ddt.info.sottotitolo'),
          numero: doc.numero, data: doc.dataEmissione, stato: doc.stato,
          controparteLabel: this.i18n.t('ddt.info.destinatarioLabel'),
          controparte: doc.cliente?.ragioneSociale || d.clienteNome || '—',
          controparteInfo: [
            [doc.cliente?.via, [doc.cliente?.cap, doc.cliente?.citta].filter(Boolean).join(' ')].filter(Boolean).join(', '),
            doc.cliente?.pIva ? `P.IVA: ${doc.cliente.pIva}` : '',
          ].filter(Boolean) as string[],
          totale: imponibile + ivaT, imponibile, righe, extraFields: extra, note: doc.note,
        } as DocInfoData,
        width: '720px', maxWidth: '98vw', maxHeight: '92vh',
      });
    });
  }

  /** Id dei DDT in corso di duplicazione: evita un doppio clic rapido sul kebab →
   *  "Duplica" (il menu si chiude subito, quindi non basta disabilitare il
   *  bottone) che creerebbe due copie dello stesso documento. */
  private duplicating = new Set<number>();

  duplicate(d: Ddt) {
    if (!d.id || this.duplicating.has(d.id)) return;
    this.duplicating.add(d.id);
    const fine = () => this.duplicating.delete(d.id!);
    forkJoin({ full: this.ds.getDdtById(d.id!), num: this.ds.getNextNumero('ddt') }).subscribe({
      next: ({ full, num }) => {
        const { id: _id, ...pre } = full;
        pre.numero = String(num.numero);
        pre.dataEmissione = isoOggi();
        pre.stato = 'EMESSO';
        this.ds.createDdt(pre).subscribe({
          next: () => { fine(); this.load(); this.snack.open(this.i18n.t('ddt.msg.duplicato', { numero: pre.numero }), '', { duration: 2500, panelClass: 'snack-ok' }); },
          error: e => { fine(); this.snack.open(e.message || this.i18n.t('preventivi.msg.erroreDuplicazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }); }
        });
      },
      error: e => { fine(); this.snack.open(this.i18n.t('preventivi.msg.erroreGenerico', { msg: e.message || '' }), 'OK', { duration: 4000 }); }
    });
  }

  async delete(d: Ddt) {
    if (!await this.confirm.delete(this.i18n.t('ddt.msg.confermaElimina', { numero: d.numero }))) return;
    this.ds.getDdtById(d.id!).subscribe(full => {
      this.ds.deleteDdt(d.id!).subscribe({
        next: () => {
          this.load();
          const ref = this.snack.open(this.i18n.t('ddt.msg.eliminato', { numero: d.numero }), this.i18n.t('prodotti.msg.annullaAzione'), { duration: 6000, panelClass: 'snack-ok' });
          ref.onAction().subscribe(() => {
            const { id: _id, ...payload } = full;
            this.ds.createDdt(payload).subscribe({
              next: () => { this.load(); this.snack.open(this.i18n.t('ddt.msg.ripristinato'), '', { duration: 2000, panelClass: 'snack-ok' }); },
              error: e => this.snack.open(this.i18n.t('preventivi.msg.erroreRipristino', { msg: e.message || '' }), 'OK', { duration: 4000, panelClass: 'snack-error' })
            });
          });
        },
        error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }),
      });
    });
  }
}
