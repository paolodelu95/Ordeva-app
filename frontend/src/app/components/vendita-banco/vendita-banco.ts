import { AfterViewInit, Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Observable, catchError, map, of, switchMap } from 'rxjs';
import { DataService } from '../../services/data.service';
import { PrintService } from '../../services/print.service';
import { I18nService } from '../../services/i18n.service';
import { AvvisoGuadagnoService } from '../../services/avviso-guadagno.service';
import { CostiService } from '../../services/costi.service';
import { TPipe } from '../../pipes/t.pipe';
import { AliquotaIva, Buono, Cliente, Prodotto, UnitaMisura, VenditaBanco } from '../../models';
import { selezionabili } from '../../utils/anagrafiche';
import { righeDaSalvare } from '../../utils/righe-documento';
import { isoOggi } from '../../utils/data-locale';
import { fmtEuro } from '../../utils/format';
import {
  Pagamento, RigaVendita, aggiungiProdotto, copertoDalBuono, daDividere, daPagare, pagamentiDaInviare, riepilogoIva,
  righePulite, rigaLibera, totaleVendita,
} from '../../utils/vendita';
import { BarcodeScannerDialogComponent } from '../shared/barcode-scanner-dialog';
import { CercaProdottoComponent, ProdottoScelto } from './cerca-prodotto';
import { ClienteFatturaComponent } from './cliente-fattura';
import { PagamentoVenditaComponent } from './pagamento-vendita';
import { RigheVenditaComponent } from './righe-vendita';
import { StoricoVenditeComponent } from './storico-vendite';

/** Vendita al banco: a sinistra la merce, a destra la cassa. */
@Component({
  selector: 'app-vendita-banco',
  standalone: true,
  imports: [
    MatButtonModule, MatButtonToggleModule, MatIconModule, TPipe,
    CercaProdottoComponent, RigheVenditaComponent, PagamentoVenditaComponent, ClienteFatturaComponent, StoricoVenditeComponent,
  ],
  templateUrl: './vendita-banco.html',
  styleUrl: './vendita-banco.scss',
})
export class VenditaBancoComponent implements OnInit, AfterViewInit {
  readonly i18n = inject(I18nService);
  private ds = inject(DataService);
  private printSvc = inject(PrintService);
  private snack = inject(MatSnackBar);
  private dialog = inject(MatDialog);
  private costi = inject(CostiService);
  private avvisoGuadagno = inject(AvvisoGuadagnoService);

  private cerca = viewChild.required(CercaProdottoComponent);
  private pagamento = viewChild(PagamentoVenditaComponent);
  private cliente = viewChild(ClienteFatturaComponent);

  readonly vista = signal<'vendita' | 'storico'>('vendita');
  readonly prodotti = signal<Prodotto[]>([]);
  readonly aliquote = signal<AliquotaIva[]>([]);
  readonly unita = signal<UnitaMisura[]>([]);
  readonly clienti = signal<Cliente[]>([]);

  readonly numero = signal('');
  readonly data = signal(isoOggi());
  readonly righe = signal<RigaVendita[]>([]);
  readonly metodo = signal('CONTANTI');
  readonly divisi = signal<Pagamento[]>([]);
  readonly buono = signal<Buono | null>(null);
  readonly mostraBuono = signal(false);
  readonly fattura = signal(false);
  readonly mostraNota = signal(false);
  readonly nota = signal('');
  readonly salvando = signal(false);

  readonly totale = computed(() => totaleVendita(this.righe()));
  readonly coperto = computed(() => copertoDalBuono(this.buono()?.importo, this.totale()));
  readonly dovuto = computed(() => daPagare(this.totale(), this.buono()?.importo));
  readonly iva = computed(() => riepilogoIva(this.righe()));
  readonly rigaIva = computed(() => this.i18n.t('venditaBanco.dicuiIva', {
    importo: this.iva().map(x => `${this.euro(x.iva)} (${x.aliquota}%)`).join(', '),
  }));

  ngOnInit() {
    this.ds.getProdotti().subscribe(p => { this.prodotti.set(p); this.costi.aggiorna(p); });
    this.ds.getAliquoteIva().subscribe(a => this.aliquote.set(a.filter(x => x.attiva)));
    this.ds.getUnitaMisura().subscribe(u => this.unita.set(u));
    this.ds.getClienti().subscribe(c => this.clienti.set(selezionabili(c)));
    this.prossimoNumero();
  }
  ngAfterViewInit() { this.cerca().metteAFuoco(); }

  euro(n: number): string { return fmtEuro(n, this.i18n.lang()); }

  private prossimoNumero() {
    this.ds.getNextNumberVenditaBanco().subscribe(r => this.numero.set(String(r.numero).padStart(4, '0')));
  }

  // ── Merce ───────────────────────────────────────────────────────────────
  aggiungi({ prodotto, variante }: ProdottoScelto) {
    const { righe, indice } = aggiungiProdotto(this.righe(), prodotto, variante);
    this.righe.set(righe);
    this.cerca().metteAFuoco();
    if (!prodotto.haVarianti || !prodotto.id || righe[indice].varianti) return;
    const nuova = righe[indice];
    this.ds.getProdottoVarianti(prodotto.id).subscribe(varianti =>
      this.righe.update(rr => rr.map(r => r === nuova ? { ...r, varianti } : r)));
  }
  aggiungiLibera(testo: string) {
    this.righe.update(r => [...r, rigaLibera(testo)]);
  }

  // ── Buono ───────────────────────────────────────────────────────────────
  scannerBuono() {
    this.dialog.open(BarcodeScannerDialogComponent, { width: '480px', maxWidth: '95vw' }).afterClosed()
      .subscribe((codice: string | null | undefined) => { if (codice) this.usaBuono(codice); });
  }
  usaBuono(testo: string) {
    const codice = testo.trim();
    if (!codice) return;
    this.ds.verificaBuono(codice).subscribe({
      next: b => { this.buono.set(b); this.mostraBuono.set(false); this.divisi.set([]); },
      error: () => this.avvisa('venditaBanco.buono.msgNonValido', undefined, true),
    });
  }

  // ── Salvataggio ─────────────────────────────────────────────────────────
  async salva() {
    if (this.salvando()) return;
    const problema = this.problema();
    if (problema) { this.avvisa(problema.chiave, problema.params, true); return; }
    this.salvando.set(true);
    if (!(await this.avvisoGuadagno.prosegui(this.righe()))) { this.salvando.set(false); return; }
    this.idCliente().subscribe({
      next: id => this.registra(id),
      error: e => {
        this.salvando.set(false);
        this.avvisa('venditaBanco.msg.erroreCreazioneCliente', { err: e?.error?.error || e?.message || '' }, true);
      },
    });
  }

  /** Cosa manca per poter chiudere la vendita, o null. */
  private problema(): { chiave: string; params?: Record<string, string> } | null {
    if (!righeDaSalvare(this.righe()).length) return { chiave: 'venditaBanco.msg.aggiungiProdotto' };
    if (this.divisi().length && this.dovuto() > 0.01) {
      const manca = daDividere(this.divisi(), this.dovuto());
      if (this.divisi().some(p => !p.importo)) return { chiave: 'venditaBanco.msg.importoTuttiMetodi' };
      if (manca > 0) return { chiave: 'venditaBanco.msg.importoNonCompleto', params: { importo: this.euro(manca) } };
      if (manca < 0) return { chiave: 'venditaBanco.msg.importoEccesso', params: { importo: this.euro(-manca) } };
    }
    if (this.fattura()) {
      const c = this.cliente();
      if (!c?.scelto && !c?.aMano) return { chiave: 'venditaBanco.msg.cercaPivaCliente' };
      if (!c.scelto && !c.nuovo.ragioneSociale.trim()) return { chiave: 'venditaBanco.msg.inserisciRagioneSociale' };
    }
    return null;
  }

  private idCliente(): Observable<number | undefined> {
    const c = this.cliente();
    if (!this.fattura() || !c) return of(undefined);
    if (c.scelto) return of(c.scelto.id);
    const nuovo = c.nuovo as unknown as Cliente;
    return this.ds.createCliente(nuovo).pipe(map(r => {
      // Da qui il cliente esiste: se poi la vendita non si salva, non va creato di nuovo.
      const creato = { ...nuovo, id: r.id };
      this.clienti.update(l => [...l, creato]);
      c.scegli(creato);
      return r.id;
    }));
  }

  private registra(clienteId?: number) {
    const buono = this.buono();
    const pagamenti = pagamentiDaInviare(this.divisi(), this.metodo(), this.dovuto(), !!buono);
    const vendita: VenditaBanco = {
      numero: this.numero(), data: this.data(), metodoPagamento: this.metodo(), note: this.nota(),
      clienteNome: this.fattura() ? this.cliente()?.scelto?.ragioneSociale ?? '' : '',
      righe: righePulite(righeDaSalvare(this.righe())),
      ...(pagamenti ? { pagamenti } : {}),
      ...(buono ? { buono: { codice: buono.codice! } } : {}),
    };
    this.ds.createVenditaBanco(vendita).pipe(
      switchMap(res => {
        this.printSvc.printDocumentale(res.id);
        this.nuovaVendita();
        return this.generaFattura(res.id, clienteId).pipe(map(esito => ({ esito, residuo: res.buonoResiduo })));
      }),
    ).subscribe({
      next: ({ esito, residuo }) => {
        // Un avviso alla volta: il buono residuo va stampato, quindi ha la precedenza.
        if (residuo && !esito.errore) this.avvisaResiduo(residuo);
        else this.avvisa(esito.chiave, esito.params, esito.errore);
      },
      error: e => {
        this.salvando.set(false);
        this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), this.i18n.t('venditaBanco.msg.ok'), { duration: 5000, panelClass: 'snack-error' });
      },
    });
  }

  private generaFattura(venditaId: number, clienteId?: number): Observable<{ chiave: string; params?: Record<string, string>; errore?: boolean }> {
    if (!clienteId) return of({ chiave: 'venditaBanco.msg.venditaRegistrata' });
    return this.ds.generaFatturaFromVendita(venditaId, clienteId).pipe(
      map(f => ({ chiave: 'venditaBanco.msg.venditaFatturaGenerata', params: { numero: f.numero } })),
      catchError(() => of({ chiave: 'venditaBanco.msg.venditaSalvataErroreFattura', errore: true })),
    );
  }

  private nuovaVendita() {
    this.righe.set([]);
    this.metodo.set('CONTANTI');
    this.divisi.set([]);
    this.pagamento()?.azzera();
    this.buono.set(null);
    this.mostraBuono.set(false);
    this.fattura.set(false);
    this.mostraNota.set(false);
    this.nota.set('');
    this.data.set(isoOggi());
    this.salvando.set(false);
    this.prossimoNumero();
  }

  private avvisa(chiave: string, params?: Record<string, string>, errore = false) {
    this.snack.open(this.i18n.t(chiave, params), '', { duration: errore ? 4000 : 2500, ...(errore ? { panelClass: 'snack-error' } : {}) });
  }

  private avvisaResiduo(b: { id: number; codice: string; importo: number }) {
    this.snack.open(this.i18n.t('venditaBanco.buono.msgResiduo', { codice: b.codice, importo: this.euro(b.importo) }), this.i18n.t('venditaBanco.buono.stampa'), { duration: 8000 })
      .onAction().subscribe(() => this.printSvc.printBuono(b.id));
  }
}
