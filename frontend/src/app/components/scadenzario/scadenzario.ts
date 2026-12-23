import { consumePrefill } from '../../utils/nav-prefill';
import { inject, Component, OnInit, AfterViewInit, ViewChild } from '@angular/core';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { SelectionModel } from '@angular/cdk/collections';
import { Observable, forkJoin } from 'rxjs';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { EmailDialogComponent } from '../shared/email-dialog';
import { Fascia, GruppoFascia, Lato, delLato, filtraScadenze, perFasce, sommaScadenze } from '../../utils/scadenze';
import { SaldoDialogComponent, ScadenzarioItem } from './saldo-dialog';


@Component({
  selector: 'app-scadenzario',
  standalone: true,
  imports: [
    CommonModule, FormsModule,
    MatTableModule, MatSortModule, MatPaginatorModule,
    MatButtonModule, MatIconModule,
    MatSelectModule, MatFormFieldModule, MatInputModule,
    MatTooltipModule, MatSnackBarModule, MatCheckboxModule, MatDialogModule,
    EmptyStateComponent, TPipe, TnPipe,
  ],
  templateUrl: './scadenzario.html',
  styleUrl: './scadenzario.scss',
})
export class ScadenzarioComponent implements OnInit, AfterViewInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  /** Lo stato arriva grezzo dal backend ("EMESSA"): va reso come nelle liste
   *  documento, dove lo stesso chip mostra "Emessa". */
  /**
   * Etichetta dello stato. `t()` restituisce la CHIAVE quando la traduzione
   * manca: senza ripiego a schermo compariva "fatture.stato.aperto" — succede
   * davvero, perché le scadenze manuali arrivano con stato APERTO
   * (routes/scadenzario.rs) e quella chiave non esisteva.
   */
  labelStato(item: { tipo?: string; stato?: string }): string {
    if (!item?.stato) return '';
    const modulo = item.tipo === 'acquisto' ? 'acquisti' : 'fatture';
    const chiave = `${modulo}.stato.${item.stato.toLowerCase()}`;
    const etichetta = this.i18n.t(chiave);
    if (etichetta !== chiave) return etichetta;
    const s = item.stato.toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  i18n = inject(I18nService);
  private confirm = inject(ConfirmService);
  private allItems: ScadenzarioItem[] = [];
  dataSource = new MatTableDataSource<ScadenzarioItem>();
  readonly displayedColumns = ['select', 'controparte', 'numero', 'dataScadenza', 'giorni', 'totale', 'azioni'];
  selection = new SelectionModel<ScadenzarioItem>(true, []);

  @ViewChild(MatSort) sort!: MatSort;
  @ViewChild(MatPaginator) paginator!: MatPaginator;

  // Cosa si sta guardando: incassi o pagamenti, e quale fascia di tempo.
  lato: Lato = 'ENTRATA';
  fascia: Fascia | null = null;
  testo = '';
  filtroMese = '';
  aziendaNome = '';

  readonly mesiOptions: { value: string; label: string }[] = this.buildMesiOptions();

  /** I due totali in alto, con la parte già scaduta. */
  lati: { lato: Lato; titolo: string; totale: number; scaduto: number }[] = [];
  /** Le fasce del lato scelto: importo e quante. */
  fasce: GruppoFascia[] = [];

  get selectedTotal() { return this.selection.selected.reduce((s, i) => s + (i.totale ?? 0), 0); }

  isAllSelected() { return this.dataSource.data.length > 0 && this.selection.selected.length === this.dataSource.data.length; }
  isIndeterminate() { return this.selection.hasValue() && !this.isAllSelected(); }
  toggleAll() { this.isAllSelected() ? this.selection.clear() : this.dataSource.data.forEach(r => this.selection.select(r)); }

  constructor(
    private ds: DataService,
    private dialog: MatDialog,
    private snack: MatSnackBar
  ) {}

  ngOnInit() {
    // Dalla dashboard ("Fatture scadute"): apre già sulle voci scadute.
    if (consumePrefill<string>('vista') === 'scaduti') this.fascia = 'scadute';
    if (consumePrefill<string>('lato') === 'USCITA') this.lato = 'USCITA';
    this.load();
    this.ds.getAzienda().subscribe({
      next: a => { this.aziendaNome = a?.ragioneSociale || ''; },
      error: () => {},
    });
  }

  ngAfterViewInit() {
    this.dataSource.sort = this.sort;
    this.dataSource.paginator = this.paginator;
    this.dataSource.sortingDataAccessor = (item, prop) => {
      switch (prop) {
        case 'totale':       return item.totale ?? 0;
        case 'dataScadenza': return item.dataScadenza ?? '';
        case 'giorni':       return item.giorniMancanti ?? 99999;
        default:             return (item as any)[prop] ?? '';
      }
    };
  }

  load() {
    this.caricamentoKo = false;
    this.ds.getScadenzarioFull(this.filtroMese || undefined).subscribe({
      next: items => {
        this.allItems = items as ScadenzarioItem[];
        this.selection.clear();
        this.applyVista();
      },
      error: () => { this.caricamentoKo = true; this.allItems = []; this.applyVista(); },
    });
  }

  applyVista() {
    this.lati = (['ENTRATA', 'USCITA'] as const).map(lato => {
      const sue = delLato(this.allItems, lato);
      return {
        lato,
        titolo: lato === 'ENTRATA' ? 'scadenzario.kpi.daIncassare' : 'scadenzario.kpi.daPagare',
        totale: sommaScadenze(sue),
        scaduto: sommaScadenze(sue.filter(s => s.scaduto)),
      };
    });
    const righe = delLato(this.allItems, this.lato);
    this.fasce = perFasce(righe);
    this.dataSource.data = filtraScadenze(righe, this.fascia, this.testo);
    // Le righe che non si vedono più non restano selezionate di nascosto.
    const visibili = new Set(this.dataSource.data);
    this.selection.deselect(...this.selection.selected.filter(r => !visibili.has(r)));
    this.paginator?.firstPage();
  }

  onMeseChange() { this.load(); }
  scegliLato(lato: Lato) { this.lato = lato; this.fascia = null; this.applyVista(); }
  scegliFascia(f: Fascia | null) { this.fascia = f; this.applyVista(); }
  cerca(testo: string) { this.testo = testo; this.applyVista(); }

  /** "da 12 giorni", "oggi", "tra 5 giorni". */
  quando(item: ScadenzarioItem): string {
    if (item.giorniMancanti === null) return '';
    const n = Math.abs(item.giorniMancanti);
    if (!n) return this.i18n.t('scadenzario.quando.oggi');
    return this.i18n.tn(item.scaduto ? 'scadenzario.quando.da' : 'scadenzario.quando.tra', n);
  }

  inviaSollecito(item: ScadenzarioItem) {
    if (item.tipo !== 'fattura') return;
    const residuoFmt = item.totale.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true });
    const ref = this.dialog.open(EmailDialogComponent, {
      width: '520px',
      maxWidth: '96vw',
      data: {
        title: this.i18n.t('scadenzario.azioni.sollecitoTitle', { numero: item.numero || '' }),
        subtitle: item.controparte || '',
        destinatario: item.email || '',
        telefono: item.telefono || '',
        testo: '',
        tipo: 'sollecito',
        vars: {
          cliente: item.controparte || 'Cliente',
          numero: item.numero || '',
          data: item.dataEmissione || '',
          totale: residuoFmt,
          residuo: residuoFmt,
          scadenza: item.dataScadenza || '',
          azienda: this.aziendaNome,
        },
      },
    });
    ref.afterClosed().subscribe(res => {
      if (!res) return;
      this.ds.sendSollecito('fattura', item.id, res.destinatario, res.testo).subscribe({
        next: () => this.snack.open(this.i18n.t('scadenzario.msg.sollecitoInviato'), '', { duration: 3000 }),
        error: err => this.snack.open(err?.error?.error || this.i18n.t('scadenzario.msg.erroreSollecito'), '', { duration: 4000 }),
      });
    });
  }

  async registra(items: ScadenzarioItem[]) {
    if (!items.length) return;
    const documenti = items.filter(i => i.tipo !== 'manuale');
    const manuali = items.filter(i => i.tipo === 'manuale');
    if (!documenti.length) {
      if (await this.confermaManuali(manuali)) this.salva(manuali.map(i => this.ds.saldaPagamento(i.id)), items.length);
      return;
    }
    this.dialog.open(SaldoDialogComponent, { data: { items }, width: '620px', maxWidth: '96vw' })
      .afterClosed().subscribe(scelta => {
        if (!scelta) return;
        this.salva([
          ...documenti.map(i => this.ds.createPagamento({
            dataPagamento: scelta.dataPagamento,
            importo: i.totale,
            tipo: i.direzione,
            tipoPagamentoId: scelta.tipoPagamentoId || null,
            conto: scelta.conto,
            fatturaId: i.tipo === 'fattura' ? i.id : null,
            acquistoId: i.tipo === 'acquisto' ? i.id : null,
          })),
          ...manuali.map(i => this.ds.saldaPagamento(i.id)),
        ], items.length);
      });
  }

  private confermaManuali(items: ScadenzarioItem[]): Promise<boolean> {
    return this.confirm.ask(this.i18n.t('scadenzario.msg.confermaManuale', {
      nome: items.map(i => i.controparte || this.i18n.t('scadenzario.manuale.badge')).join(', '),
      importo: sommaScadenze(items).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }),
    }));
  }

  private salva(chiamate: Observable<unknown>[], n: number) {
    forkJoin(chiamate).subscribe({
      next: () => { this.snack.open(this.i18n.tn('scadenzario.msg.pagamentiRegistrati', n), '', { duration: 2500 }); this.load(); },
      // Qualcuna può essere passata: si rilegge, così l'elenco dice il vero.
      error: () => { this.snack.open(this.i18n.t('scadenzario.msg.erroreSaldoMultiplo'), '', { duration: 4000, panelClass: 'snack-error' }); this.load(); },
    });
  }

  private buildMesiOptions(): { value: string; label: string }[] {
    const today = new Date();
    const options: { value: string; label: string }[] = [];
    for (let delta = -5; delta <= 6; delta++) {
      const d = new Date(today.getFullYear(), today.getMonth() + delta, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const value = `${y}-${String(m + 1).padStart(2, '0')}`;
      options.push({ value, label: `${this.i18n.t('common.meseFull.' + (m + 1))} ${y}` });
    }
    return options;
  }
}
