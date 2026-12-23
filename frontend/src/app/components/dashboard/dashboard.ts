import { inject, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, AfterViewInit, ViewChild, ElementRef, OnDestroy } from '@angular/core';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { ConfirmService } from '../shared/confirm-dialog';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { MatTableModule } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { DragDropModule, CdkDragDrop } from '@angular/cdk/drag-drop';
import { FormsModule } from '@angular/forms';
import { forkJoin, Observable, of, Subscription } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Chart, registerables } from 'chart.js';
import { DataService } from '../../services/data.service';
import { UpdateService } from '../../services/update.service';
import { environment } from '../../../environments/environment';
import { Prodotto, Ddt, Fattura, Acquisto, BackupConfig, BackupHealth,
         StatsVenditeMensili, StatsTopProdotto, StatsKpiAnno } from '../../models';
import { lsGet, lsSet } from '../../utils/safe-storage';
import { getSdiSeenIds } from '../../utils/sdi-letture';
import { I18nService } from '../../services/i18n.service';
import { NotificationService } from '../../services/notifications.service';
import { coloreToken, coloriGrafici } from '../../utils/colore-token';
import { TPipe } from '../../pipes/t.pipe';
import { isoOggi } from '../../utils/data-locale';
import { fmtEuro, localeForLang } from '../../utils/format';
import { coseDaSistemare, Scadenza, VoceDaSistemare } from '../../utils/da-sistemare';
import { DashboardWidget, spostaWidget, WIDGET_PREDEFINITI, widgetDaPreferenze, ZonaDashboard } from '../../utils/dashboard-widgets';
import { DaSistemareComponent } from './da-sistemare';
import { SoldiComponent } from './soldi';

Chart.register(...registerables);

const CHIAVE_WIDGET = 'dashboard-widgets-v4';
const CHIAVE_WIDGET_V3 = 'dashboard-widgets-v3'; // disposizione di prima, convertita alla prima apertura

interface DashboardTodoItem {
  id: number;
  titolo: string;
  stato: string;
  priorita?: string;
  scadenza?: string | null;
  categoria?: string | null;
}

interface DashboardAgendaEvent {
  id?: string | number;
  titolo?: string;
  inizio: string;
  tuttoGiorno?: boolean;
  data?: string;
  colore?: string;
  source?: string;
  controparte?: string;
  importo?: number;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, RouterLink, FormsModule,
    MatTableModule, MatIconModule, MatButtonModule, MatMenuModule,
    MatTooltipModule, MatCheckboxModule, MatSnackBarModule, DragDropModule,
    EmptyStateComponent, LoadingSkeletonComponent, TPipe, DaSistemareComponent, SoldiComponent,
  ],
  templateUrl: './dashboard.html',
  styleUrls: ['./dashboard.scss', './dashboard-comune.scss']
})
export class DashboardComponent implements OnInit, AfterViewInit, OnDestroy {
  private confirm = inject(ConfirmService);
  private cdr = inject(ChangeDetectorRef);
  private router = inject(Router);
  i18n = inject(I18nService);
  private notifSvc = inject(NotificationService);
  private badgeSub?: Subscription;
  @ViewChild('chartVendite') chartVenditeRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('chartTop')     chartTopRef!: ElementRef<HTMLCanvasElement>;

  prodottiCount = 0;
  valoremagazzino = 0;
  ordiniAperti = 0;
  clientiCount = 0;

  kpi: StatsKpiAnno = { fatturato: 0, costi: 0, margine: 0 };
  forecast: { items: { date: string; in: number; out: number; cumulativo: number }[]; saldoFinale: number; totEntrate: number; totUscite: number } = { items: [], saldoFinale: 0, totEntrate: 0, totUscite: 0 };
  private chartForecast?: Chart;
  @ViewChild('forecastCanvas') forecastCanvas?: ElementRef<HTMLCanvasElement>;

  // Top 5 todo non completate (per widget compatto)
  get topTodoDaFare(): DashboardTodoItem[] {
    const pw: Record<string, number> = { ALTA: 0, MEDIA: 1, BASSA: 2 };
    return this.todoList
      .filter(t => t.stato !== 'FATTA')
      .sort((a, b) => {
        if (a.priorita !== b.priorita) return (pw[a.priorita ?? 'MEDIA'] ?? 1) - (pw[b.priorita ?? 'MEDIA'] ?? 1);
        return (a.scadenza || '\uFFFD').localeCompare(b.scadenza || '\uFFFD');
      })
      .slice(0, 6);
  }

  toggleTodoQuick(t: DashboardTodoItem, fatta: boolean) {
    this.ds.setTodoStato(t.id, fatta ? 'FATTA' : 'DA_FARE').subscribe({
      next: () => {
        const i = this.todoList.findIndex(x => x.id === t.id);
        if (i >= 0) this.todoList[i] = { ...this.todoList[i], stato: fatta ? 'FATTA' : 'DA_FARE' };
        this.cdr.markForCheck();
      },
      error: () => this.cdr.markForCheck(),
    });
  }

  prodottiSottoSoglia: Prodotto[] = [];
  ddtDaFatturare: Ddt[] = [];
  fattureDaIncassare: Fattura[] = [];
  fattureDaPagare: Acquisto[] = [];

  // ── "Da sistemare" ─────────────────────────────────────────────────────────
  voci: VoceDaSistemare[] = [];
  /** Stesse righe della pagina Scadenzario: importi residui e scadenze coincidono. */
  private scadenze: Scadenza[] = [];
  private scadenzaFatture = new Map<number, string | null>();
  daIncassare = 0;
  daPagare = 0;
  private daInviareSdi: Fattura[] = [];
  private tuttiDdtDaFatturare: Ddt[] = [];
  private passiveNonLette: { totale?: number }[] = [];
  private nPecNuove = 0;        // arrivate dalla PEC e non ancora viste (dal server)
  private nPecErrori = 0;       // file PEC non importati
  backupHealth: BackupHealth | null = null;
  backupDaysSinceLast: number | null = null;
  cashflow306090: {
    saldoOggi: number;
    bucket30: { in: number; out: number; saldo: number };
    bucket60: { in: number; out: number; saldo: number };
    bucket90: { in: number; out: number; saldo: number };
  } = { saldoOggi: 0, bucket30: { in: 0, out: 0, saldo: 0 }, bucket60: { in: 0, out: 0, saldo: 0 }, bucket90: { in: 0, out: 0, saldo: 0 } };

  agendaImminenti: { da: string; a: string; eventi: DashboardAgendaEvent[] } = { da: '', a: '', eventi: [] };
  todoList: DashboardTodoItem[] = [];
  /** Quante letture della dashboard sono fallite nell'ultimo caricamento. */
  lettureFallite = 0;
  /** Quali letture sono fallite: il riquadro lo dice, invece di "Tutto incassato" o 0 €. */
  ko: Partial<Record<string, boolean>> = {};

  ddtCols = ['numero', 'dataEmissione', 'clienteNome', 'totale', 'azione'];
  fattureCols = ['numero', 'dataEmissione', 'clienteNome', 'totale'];
  acquistiCols = ['numero', 'dataEmissione', 'fornitoreNome', 'totale'];
  prodottiCols = ['codice', 'categoria', 'quantita', 'sogliaMinima'];

  readonly oggi = isoOggi();

  // ── Customization state ────────────────────────────────────────────────────
  widgets: DashboardWidget[] = [];
  readonly zoneSopra: ZonaDashboard[] = ['principale', 'lato'];
  editMode = false;

  /** Edizione offline/desktop: solo lì ha senso il tasto "Verifica aggiornamenti". */
  readonly offline = environment.offline;
  /** Controllo aggiornamenti manuale in corso (disabilita il tasto). */
  verificaInCorso = false;

  private venditeMensili: StatsVenditeMensili[] = [];
  private topProdotti: StatsTopProdotto[] = [];
  private chartsReady = false;
  dataReady = false;
  private chartVendite?: Chart;
  private chartTop?: Chart;

  constructor(private ds: DataService, private snack: MatSnackBar, public update: UpdateService) {
    this.loadWidgets();
  }

  /** Verifica manuale aggiornamenti (tasto in Home). Dà sempre un riscontro. */
  async verificaAggiornamenti() {
    if (this.verificaInCorso) return;
    this.verificaInCorso = true;
    try {
      const esito = await this.update.check();
      if (esito === 'disponibile') {
        this.snack.open(this.i18n.t('dashboard.updateAvailable', { version: this.update.disponibile()?.version || '' }), 'OK', { duration: 6000 });
      } else if (esito === 'aggiornato') {
        this.snack.open(this.i18n.t('dashboard.updateUpToDate'), '', { duration: 3500 });
      } else {
        const dett = this.update.ultimoErrore();
        this.snack.open(dett ? this.i18n.t('dashboard.updateCheckFailedWithDetail', { detail: dett }) : this.i18n.t('dashboard.updateCheckFailedNoDetail'), '', { duration: 6000 });
      }
    } finally {
      this.verificaInCorso = false;
      this.cdr.markForCheck();
    }
  }

  ngOnInit() {
    // Avvisi PEC dai badge (riletti ogni 30 s): la ricezione lavora in background.
    this.badgeSub = this.notifSvc.badges.subscribe(b => {
      this.nPecNuove = b.pecNuove || 0;
      this.nPecErrori = b.pecErrori || 0;
      this.aggiornaVoci();
      this.cdr.markForCheck();
    });
    // `safe` inghiottiva ogni errore senza lasciare traccia: con una lettura KO
    // la dashboard annunciava 0 € di fatturato e "Tutto sotto controllo", cioè
    // uno zero vero e un dato mancante erano indistinguibili. Ora le letture
    // fallite si contano e la pagina lo dichiara.
    this.lettureFallite = 0;
    this.ko = {};
    const safe = <T>(chiave: string, obs: Observable<T>, fallback: T): Observable<T> =>
      obs.pipe(catchError(() => { this.lettureFallite++; this.ko[chiave] = true; return of(fallback); }));
    forkJoin({
      count: safe('count', this.ds.getProdottiCount(), 0),
      valore: safe('valore', this.ds.getProdottiValore(), 0),
      ordini: safe('ordini', this.ds.getOrdiniApertiCount(), 0),
      clienti: safe('clienti', this.ds.getClientiCount(), 0),
      sotto: safe('sotto', this.ds.getProdottiSottoSoglia(), []),
      ddt: safe('ddt', this.ds.getDdt(), []),
      fatture: safe('fatture', this.ds.getFatture(), []),
      acquisti: safe('acquisti', this.ds.getAcquisti(), []),
      scadenze: safe<Scadenza[]>('scadenze', this.ds.getScadenzarioFull(), []),
      vendite: safe('vendite', this.ds.getVenditeMensili(), []),
      top: safe('top', this.ds.getTopProdotti(), []),
      forecast: safe('forecast', this.ds.getCashflowForecast(60), { giorni: 60, items: [], saldoFinale: 0, totEntrate: 0, totUscite: 0 }),
      kpi: safe('kpi', this.ds.getKpiAnno(), this.kpi),
      cf306090: safe('cf306090', this.ds.getCashflow306090(), this.cashflow306090),
      agenda: safe('agenda', this.ds.getAgendaImminenti(7), this.agendaImminenti),
      todoList: safe('todoList', this.ds.getTodoList(), []),
      sdiRicevute: safe('sdiRicevute', this.ds.getSdiRicevute(), []),
      backupCfg: this.offline ? safe<BackupConfig | null>('backupCfg', this.ds.getBackupConfig(), null) : of(null),
    }).subscribe({
      next: r => {
        this.prodottiCount = r.count;
        this.valoremagazzino = r.valore;
        this.ordiniAperti = r.ordini;
        this.clientiCount = r.clienti;
        this.prodottiSottoSoglia = r.sotto;
        this.scadenze = r.scadenze || [];
        this.scadenzaFatture = new Map(this.scadenze.filter(s => s.tipo === 'fattura').map(s => [s.id, s.dataScadenza]));
        const somma = (verso: string) => this.scadenze.filter(s => s.direzione === verso).reduce((t, s) => t + (s.totale || 0), 0);
        this.daIncassare = somma('ENTRATA');
        this.daPagare = somma('USCITA');
        this.kpi = r.kpi;
        this.forecast = r.forecast || { items: [], saldoFinale: 0, totEntrate: 0, totUscite: 0 };
        this.cashflow306090 = r.cf306090 || this.cashflow306090;
        this.agendaImminenti = r.agenda || this.agendaImminenti;
        this.todoList = r.todoList || [];
        this.venditeMensili = r.vendite;
        this.topProdotti = r.top;
        // I resi a fornitore (tipo FORNITORE) non si fatturano.
        this.tuttiDdtDaFatturare = (r.ddt || [])
          .filter((d: Ddt) => !d.fatturaId && d.stato !== 'ANNULLATO' && d.tipo !== 'FORNITORE');
        this.ddtDaFatturare = this.tuttiDdtDaFatturare.slice(0, 10);
        const emesse = (r.fatture || []).filter((f: Fattura) => f.stato === 'EMESSA');
        this.fattureDaIncassare = emesse.slice(0, 10);
        const daPagare = (r.acquisti || [])
          .filter((a: Acquisto) => a.stato !== 'PAGATA' && a.stato !== 'ANNULLATA');
        this.fattureDaPagare = daPagare.slice(0, 10);
        this.daInviareSdi = (r.fatture || []).filter((f: Fattura) => this.isDaInviareSdi(f));
        const seen = getSdiSeenIds();
        // Le PEC hanno il loro avviso (stato salvato sul server, vale su ogni PC).
        this.passiveNonLette = (r.sdiRicevute || []).filter((x: { id?: number | string; origine?: string }) => x.origine !== 'PEC' && !seen.has(Number(x.id)));
        this.backupHealth = r.backupCfg?.backupHealth ?? null;
        this.backupDaysSinceLast = r.backupCfg?.daysSinceLast ?? null;
        this.dataReady = true;
        this.aggiornaVoci();
        this.cdr.markForCheck();
        this.tryRenderCharts();
      },
      error: e => {
        this.dataReady = true;
        this.cdr.markForCheck();
        this.snack.open(this.i18n.t('dashboard.loadError', { msg: e.message || this.i18n.t('dashboard.loadErrorNetworkFallback') }), 'OK', { duration: 5000, panelClass: 'snack-error' });
      }
    });
  }

  ngAfterViewInit() {
    this.chartsReady = true;
    this.tryRenderCharts();
  }

  ngOnDestroy() {
    this.badgeSub?.unsubscribe();
    this.chartVendite?.destroy();
    this.chartTop?.destroy();
    this.chartForecast?.destroy();
  }

  // ── Widget management ──────────────────────────────────────────────────────
  private loadWidgets() {
    this.widgets = widgetDaPreferenze(lsGet(CHIAVE_WIDGET), lsGet(CHIAVE_WIDGET_V3));
  }

  private salvaWidgets(widgets: DashboardWidget[]) {
    this.widgets = widgets;
    lsSet(CHIAVE_WIDGET, JSON.stringify(widgets.map(({ id, visible }) => ({ id, visible }))));
    this.cdr.markForCheck();
    this.tryRenderCharts();
  }

  /** Riquadri di una zona; quelli nascosti si vedono solo mentre si riordina. */
  widgetDi(zona: ZonaDashboard): DashboardWidget[] {
    return this.widgets.filter(w => w.zona === zona && (w.visible || this.editMode));
  }

  haWidget(zona: ZonaDashboard): boolean { return this.widgetDi(zona).length > 0; }

  isVisible(id: string): boolean {
    return this.widgets.find(w => w.id === id)?.visible ?? true;
  }

  toggleEdit() {
    this.editMode = !this.editMode;
    if (!this.editMode) this.tryRenderCharts();
  }

  toggleVisible(w: DashboardWidget) {
    this.salvaWidgets(this.widgets.map(x => x.id === w.id ? { ...x, visible: !x.visible } : x));
  }

  dropWidget(zona: ZonaDashboard, event: CdkDragDrop<unknown>) {
    this.salvaWidgets(spostaWidget(this.widgets, zona, event.previousIndex, event.currentIndex));
  }

  async resetWidgets() {
    if (!await this.confirm.ask(this.i18n.t('dashboard.confirmReset'))) return;
    this.salvaWidgets(WIDGET_PREDEFINITI.map(w => ({ ...w })));
  }

  // ── Intestazione e "Da sistemare" ──────────────────────────────────────────
  /** Il titolo dice quanto c'è da fare; se non lo si sa per certo, resta "Dashboard". */
  titolo(): string {
    if (!this.dataReady || !this.isVisible('alerts')) return this.i18n.t('nav.dashboard');
    if (this.voci.length) return this.i18n.tn('dashboard.titolo.cose', this.voci.length);
    return this.i18n.t(this.lettureFallite ? 'nav.dashboard' : 'dashboard.titolo.aPosto');
  }

  sottotitolo(): string {
    const giorno = new Date(`${this.oggi}T12:00:00`)
      .toLocaleDateString(localeForLang(this.i18n.lang()), { weekday: 'long', day: 'numeric', month: 'long' });
    const data = giorno.charAt(0).toUpperCase() + giorno.slice(1);
    return this.dataReady && this.isVisible('alerts') && this.voci.length > 1 ? this.i18n.t('dashboard.titolo.ordine', { data }) : data;
  }

  private aggiornaVoci() {
    if (!this.dataReady) return;
    const lingua = this.i18n.lang();
    this.voci = coseDaSistemare({
      oggi: this.oggi,
      scadenze: this.scadenze,
      daInviareSdi: this.daInviareSdi,
      ddt: this.tuttiDdtDaFatturare,
      riordino: this.prodottiSottoSoglia.map(p => p.codice),
      passiveNonLette: this.passiveNonLette,
      pecNuove: this.nPecNuove,
      pecErrori: this.nPecErrori,
      backup: { stato: this.backupHealth, giorni: this.backupDaysSinceLast },
    }, {
      euro: n => fmtEuro(n, lingua),
      data: iso => new Date(`${iso}T12:00:00`).toLocaleDateString(localeForLang(lingua), { day: 'numeric', month: 'long' }),
    });
  }

  // ── Charts ─────────────────────────────────────────────────────────────────
  private tryRenderCharts() {
    if (!this.chartsReady || !this.dataReady) return;
    setTimeout(() => {
      this.renderVenditeChart();
      this.renderTopChart();
      this.renderForecastChart();
    }, 50);
  }

  private renderForecastChart() {
    if (!this.forecastCanvas || !this.forecast.items?.length || !this.isVisible('cashflow-forecast')) return;
    this.chartForecast?.destroy();
    const labels = this.forecast.items.map(i => `${i.date.slice(8, 10)}/${i.date.slice(5, 7)}`);
    const data = this.forecast.items.map(i => i.cumulativo);
    const colors = data.map(v => v >= 0 ? 'rgba(34,197,94,0.6)' : 'rgba(239,68,68,0.6)');
    coloriGrafici();
    this.chartForecast = new Chart(this.forecastCanvas.nativeElement, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: this.i18n.t('dashboard.chart.saldoCumulativo'),
          data,
          borderColor: coloreToken('--primary'),
          backgroundColor: 'rgba(21, 164, 162,0.1)',
          fill: true,
          tension: 0.25,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointBackgroundColor: colors,
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          // `precision: 0` e `beginAtZero` evitano l'asse a valori frazionari
          // quando il dataset è tutto a zero: prima si leggeva
          // "€1 €0 €0 €-0 €-1", con tacche duplicate e uno zero negativo.
          y: {
            beginAtZero: true,
            ticks: {
              precision: 0,
              callback: (v: string | number) => fmtEuro(Number(v), this.i18n.lang(), 0),
            },
          },
          x: { ticks: { maxTicksLimit: 8 } }
        }
      }
    });
  }

  private renderVenditeChart() {
    if (!this.chartVenditeRef || !this.isVisible('chart-vendite')) return;
    this.chartVendite?.destroy();
    const labels = this.venditeMensili.map(v => v.mese);
    const data = this.venditeMensili.map(v => v.imponibile);
    coloriGrafici();
    this.chartVendite = new Chart(this.chartVenditeRef.nativeElement, {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: this.i18n.t('dashboard.chart.imponibile'),
          data,
          backgroundColor: 'rgba(21, 164, 162,0.7)',
          borderColor: coloreToken('--primary'),
          borderWidth: 1,
          borderRadius: 4,
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { callback: (v: string | number) => fmtEuro(Number(v), this.i18n.lang(), 0) } } }
      }
    });
  }

  private renderTopChart() {
    if (!this.chartTopRef || !this.topProdotti.length || !this.isVisible('chart-top')) return;
    this.chartTop?.destroy();
    const top5 = this.topProdotti.slice(0, 5);
    const colors = [coloreToken('--primary'),'#22c55e','#f59e0b','#ef4444','#0891b2'];
    // Codici prodotto lunghi stiravano la legenda su una riga larghissima:
    // il codice per intero resta nel tooltip, in legenda solo la versione troncata.
    const tronca = (s: string, n = 28) => s.length > n ? s.slice(0, n - 1) + '…' : s;
    const nomiCompleti = top5.map(p => p.codice || 'N/D');
    coloriGrafici();
    this.chartTop = new Chart(this.chartTopRef.nativeElement, {
      type: 'doughnut',
      data: {
        labels: nomiCompleti.map(n => tronca(n)),
        datasets: [{ data: top5.map(p => p.fatturato), backgroundColor: colors }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' },
          tooltip: { callbacks: { title: (items) => nomiCompleti[items[0].dataIndex] } },
        }
      }
    });
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  getScadenza(f: Fattura): string | null {
    return this.scadenzaFatture.get(f.id!) ?? null;
  }

  isScaduta(f: Fattura): boolean {
    const scadenza = this.getScadenza(f);
    return !!scadenza && scadenza < this.oggi;
  }

  giorniRitardo(f: Fattura): number {
    const scadenza = this.getScadenza(f);
    if (!scadenza) return 0;
    const ms = new Date(this.oggi).getTime() - new Date(scadenza).getTime();
    return Math.max(0, Math.floor(ms / 86400000));
  }

  /** Fattura emessa/pagata ma non ancora trasmessa allo SDI (statoSdi vuoto o NON_INVIATA). */
  isDaInviareSdi(f: Fattura): boolean {
    if (f.stato !== 'EMESSA' && f.stato !== 'PAGATA') return false;
    const sdi = (f.statoSdi || '').toUpperCase();
    return sdi === '' || sdi === 'NON_INVIATA';
  }

  /** Apre direttamente il dialog di creazione del documento/anagrafica dalla Dashboard. */
  nuovoRapido(route: string, key: 'nuovaBozza' | 'prefill' = 'nuovaBozza') {
    void this.router.navigate([route], { state: { [key]: {} } });
  }

  convertiDdtInFattura(d: Ddt) {
    this.ds.ddtToFattura(d.id!).subscribe({
      next: r => {
        this.tuttiDdtDaFatturare = this.tuttiDdtDaFatturare.filter(x => x.id !== d.id);
        this.ddtDaFatturare = this.tuttiDdtDaFatturare.slice(0, 10);
        this.aggiornaVoci();
        this.cdr.markForCheck();
        this.snack.open(this.i18n.t('dashboard.fatturaCreated', { numero: r.numero }), '', { duration: 3000 });
      },
      error: () => this.snack.open(this.i18n.t('dashboard.fatturaCreateError'), '', { duration: 3000 }),
    });
  }
}
