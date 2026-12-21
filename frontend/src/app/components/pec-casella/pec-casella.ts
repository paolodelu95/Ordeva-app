import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subject, catchError, debounceTime, distinctUntilChanged, map, of, switchMap } from 'rxjs';
import { PecAnno, PecCartella, PecElenco, PecEsitoInvio, PecFiltro, PecIntestazione, PecMessaggio } from '../../models';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { localeForLang } from '../../utils/format';
import { Mailto } from '../../utils/pec-posta';
import { PecLettoreComponent, testoDaHtml } from './pec-lettore';
import { PecArchivioDialogComponent } from './pec-archivio-dialog';
import { PecModoScrittura, PecScriviDati, PecScriviDialogComponent } from './pec-scrivi-dialog';

type StatoCasella = 'caricamento' | 'nonConfigurata' | 'errore' | 'pronta';
type Pannello = 'cartelle' | 'lista' | 'lettore';
type Esito<T> = { ok: T } | { errore: string };

const PER_PAGINA = 50;
const CHIAVE_PROPOSTA = 'ordeva.pec.archivio.nonOra';
const ICONE_CARTELLA: Record<string, string> = {
  inbox: 'inbox', sent: 'send', drafts: 'drafts', trash: 'delete', junk: 'report', archive: 'archive',
};
const FILTRI: PecFiltro[] = ['tutti', 'sdi', 'ricevute', 'nonLetti'];

@Component({
  selector: 'app-pec-casella',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressBarModule, MatTooltipModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent, PecLettoreComponent,
  ],
  template: `
    <div class="page">
      <div class="page-header">
        <div class="page-heading">
          <h1 class="page-title">{{ 'pec.titolo' | t }}</h1>
          <p class="page-sub">{{ indirizzo || ('pec.sottotitolo' | t) }}</p>
        </div>
        @if (stato === 'pronta') {
          <div class="header-actions">
            <button mat-flat-button color="primary" type="button" (click)="scrivi('nuovo')"><mat-icon>edit</mat-icon> {{ 'pec.azione.scrivi' | t }}</button>
            <button mat-stroked-button type="button" (click)="aggiorna()" [disabled]="caricamentoLista"><mat-icon>refresh</mat-icon> {{ 'pec.azione.aggiorna' | t }}</button>
            <button mat-stroked-button type="button" (click)="apriArchivio()"><mat-icon>archive</mat-icon> {{ 'pec.archivio.apri' | t }}</button>
          </div>
        }
      </div>

      @switch (stato) {
        @case ('caricamento') { <div class="card"><app-loading-skeleton [rows]="8" /></div> }
        @case ('nonConfigurata') {
          <div class="card">
            <app-empty-state icon="mail_lock" [title]="'pec.nonConfigurata.titolo' | t" [message]="erroreCartelle">
              <button mat-flat-button color="primary" type="button" (click)="vaiImpostazioni()"><mat-icon>settings</mat-icon> {{ 'pec.nonConfigurata.azione' | t }}</button>
            </app-empty-state>
          </div>
        }
        @case ('errore') {
          <div class="card">
            <app-empty-state error [conRiprova]="false" icon="cloud_off" [title]="'pec.irraggiungibile' | t" [message]="erroreCartelle">
              <button mat-stroked-button type="button" (click)="caricaCartelle()"><mat-icon>refresh</mat-icon> {{ 'pec.azione.riprova' | t }}</button>
            </app-empty-state>
          </div>
        }
        @default {
          @if (daArchiviare; as a) {
            <div class="proposta" role="status">
              <mat-icon>archive</mat-icon>
              <span>{{ 'pec.archivio.proposta' | t:{ n: a.arrivo + a.inviata, anno: a.anno } }}</span>
              <button mat-button type="button" (click)="apriArchivio()">{{ 'pec.archivio.apri' | t }}</button>
              <button mat-button type="button" (click)="nonOra(a.anno)">{{ 'pec.archivio.nonOra' | t }}</button>
            </div>
          }
          <div class="shell" [ngClass]="'p-' + pannello">
            <nav class="pane pane-cartelle" [attr.aria-label]="'pec.cartelle' | t">
              <div class="pane-titolo">{{ 'pec.cartelle' | t }}</div>
              @for (c of cartelle; track c.nome) {
                <button type="button" class="cartella" [class.attiva]="c.nome === cartella?.nome" [attr.aria-current]="c.nome === cartella?.nome ? 'true' : null" (click)="apriCartella(c)">
                  <mat-icon>{{ icona(c) }}</mat-icon><span>{{ c.etichetta }}</span>
                </button>
              }
            </nav>

            <section class="pane pane-lista" [attr.aria-label]="cartella?.etichetta">
              <div class="lista-testa">
                <button mat-icon-button type="button" class="solo-stretto" (click)="pannello = 'cartelle'"
                        [attr.aria-label]="'pec.cartelle' | t" [matTooltip]="'pec.cartelle' | t"><mat-icon>folder_open</mat-icon></button>
                <mat-form-field appearance="outline" class="cerca" subscriptSizing="dynamic">
                  <mat-icon matPrefix>search</mat-icon>
                  <input matInput [ngModel]="cerca" (ngModelChange)="cercaCambiata($event)" [placeholder]="'pec.lista.cerca' | t" [attr.aria-label]="'pec.lista.cerca' | t">
                  @if (cerca) {
                    <button matSuffix mat-icon-button type="button" (click)="cercaCambiata(''); avviaRicerca()"
                            [attr.aria-label]="'pec.lista.azzeraCerca' | t" [matTooltip]="'pec.lista.azzeraCerca' | t"><mat-icon>close</mat-icon></button>
                  }
                </mat-form-field>
              </div>
              <div class="filtri" role="group" [attr.aria-label]="'pec.lista.filtri' | t">
                @for (f of filtri; track f) {
                  <button type="button" class="chip" [class.on]="filtro === f" [attr.aria-pressed]="filtro === f" (click)="scegliFiltro(f)">{{ 'pec.filtro.' + f | t }}</button>
                }
              </div>
              @if (caricamentoLista && elenco) { <mat-progress-bar mode="indeterminate" class="barra" /> }

              <div class="lista-corpo">
                @if (caricamentoLista && !elenco) {
                  <app-loading-skeleton [rows]="8" />
                } @else if (erroreLista) {
                  <app-empty-state error [conRiprova]="false" compact icon="cloud_off" [title]="'pec.irraggiungibile' | t" [message]="erroreLista">
                    <button mat-stroked-button type="button" (click)="aggiorna()"><mat-icon>refresh</mat-icon> {{ 'pec.azione.riprova' | t }}</button>
                  </app-empty-state>
                } @else if (!messaggi.length) {
                  @if (cerca || filtro !== 'tutti') {
                    <app-empty-state compact icon="search_off" [title]="'pec.lista.nessunRisultato' | t" [message]="'pec.lista.nessunRisultatoMsg' | t">
                      <button mat-stroked-button type="button" (click)="azzeraFiltri()">{{ 'pec.lista.azzeraFiltri' | t }}</button>
                    </app-empty-state>
                  } @else {
                    <app-empty-state compact icon="inbox" [title]="'pec.lista.vuota' | t" />
                  }
                } @else {
                  <ul class="messaggi" (keydown)="frecce($event)">
                    @for (m of messaggi; track m.uid) {
                      <li>
                        <button type="button" class="riga" [class.non-letto]="!m.letto" [class.scelto]="m.uid === selezionato?.uid" (click)="apri(m)"
                                [attr.aria-current]="m.uid === selezionato?.uid ? 'true' : null">
                          <span class="riga-alto">
                            <span class="punto" [attr.aria-label]="m.letto ? null : ('pec.lista.nonLetto' | t)"></span>
                            <span class="mittente">{{ chi(m) }}</span>
                            <span class="quando">{{ quando(m.data) }}</span>
                          </span>
                          <span class="riga-basso">
                            @if (m.tipo !== 'normale') { <span class="badge" [ngClass]="'tipo-' + m.tipo">{{ 'pec.tipo.' + m.tipo | t }}</span> }
                            <span class="oggetto">{{ m.oggetto || ('pec.lista.senzaOggetto' | t) }}</span>
                          </span>
                        </button>
                      </li>
                    }
                  </ul>
                }
              </div>

              @if (elenco && elenco.totale > 0) {
                <div class="paginazione">
                  <span>{{ 'pec.lista.intervallo' | t:{ da: primo, a: ultimo, totale: elenco.totale } }}</span>
                  <button mat-icon-button type="button" (click)="cambiaPagina(-1)" [disabled]="pagina === 0 || caricamentoLista"
                          [attr.aria-label]="'pec.lista.precedente' | t" [matTooltip]="'pec.lista.precedente' | t"><mat-icon>chevron_left</mat-icon></button>
                  <button mat-icon-button type="button" (click)="cambiaPagina(1)" [disabled]="!haSuccessiva || caricamentoLista"
                          [attr.aria-label]="'pec.lista.successiva' | t" [matTooltip]="'pec.lista.successiva' | t"><mat-icon>chevron_right</mat-icon></button>
                </div>
              }
            </section>

            <section class="pane pane-lettore" [attr.aria-label]="'pec.lettore.titolo' | t">
              <app-pec-lettore [messaggio]="messaggio" [cartella]="cartella?.nome ?? ''" [letto]="selezionato?.letto ?? true"
                               [caricamento]="caricamentoMsg" [errore]="erroreMsg"
                               (scrivi)="scrivi($event)" (mailto)="scriviDaMailto($event)" (cambiaLetto)="segnaLetto($event)"
                               (indietro)="pannello = 'lista'" (riprova)="ricaricaMessaggio()" />
            </section>
          </div>
        }
      }
    </div>
  `,
  styles: [`
    .shell {
      display: grid; grid-template-columns: 220px minmax(300px, 400px) minmax(0, 1fr);
      height: max(520px, calc(100dvh - 190px));
      background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg);
      box-shadow: var(--shadow-xs); overflow: hidden;
    }
    .pane { min-width: 0; min-height: 0; overflow-y: auto; }
    .pane-cartelle { padding: 12px 8px; border-right: 1px solid var(--border-subtle); background: linear-gradient(180deg, var(--bg-subtle), transparent 60%); }
    .pane-titolo { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--text-tertiary); padding: 4px 12px 8px; }
    .cartella {
      display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 12px; margin-bottom: 2px;
      border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--text-secondary);
      font: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer;
      transition: background-color 150ms ease, color 150ms ease, box-shadow 150ms ease;
    }
    .cartella span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cartella mat-icon { font-size: 20px; width: 20px; height: 20px; flex: 0 0 auto; }
    .cartella:hover { background: var(--bg-subtle); color: var(--text-primary); }
    .cartella.attiva { background: var(--primary-soft); color: var(--primary); font-weight: 700; }
    .cartella:focus-visible, .riga:focus-visible, .chip:focus-visible { outline: none; box-shadow: var(--shadow-focus); }

    .pane-lista { display: flex; flex-direction: column; overflow: hidden; border-right: 1px solid var(--border-subtle); }
    .lista-testa { display: flex; align-items: center; gap: 4px; padding: 12px 12px 4px; }
    .cerca { flex: 1 1 auto; }
    .filtri { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 12px 10px; border-bottom: 1px solid var(--border-subtle); }
    .chip {
      border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-secondary);
      font: inherit; font-size: 12px; font-weight: 600; padding: 4px 12px; border-radius: var(--radius-full); cursor: pointer;
      transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease, transform 150ms ease;
    }
    .chip:hover { border-color: var(--primary); color: var(--primary); }
    .chip:active { transform: scale(.97); }
    .chip.on { background: var(--primary); border-color: var(--primary); color: var(--primary-on, #fff); }
    .barra { flex: 0 0 auto; }
    .lista-corpo { flex: 1 1 auto; overflow-y: auto; min-height: 0; }
    .messaggi { list-style: none; margin: 0; padding: 4px 0; }
    .riga {
      display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 10px 14px 10px 12px;
      border: 0; border-left: 3px solid transparent; background: transparent; color: var(--text-secondary);
      font: inherit; font-size: 13px; text-align: left; cursor: pointer;
      transition: background-color 150ms ease, border-color 150ms ease;
    }
    .riga:hover { background: var(--bg-subtle); }
    .riga.scelto { background: var(--primary-soft); border-left-color: var(--primary); }
    .riga-alto, .riga-basso { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .punto { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; background: transparent; transition: background-color 150ms ease; }
    .riga.non-letto .punto { background: var(--primary); }
    .mittente { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
    .quando { flex: 0 0 auto; font-size: 12px; color: var(--text-tertiary); font-variant-numeric: tabular-nums; }
    .riga-basso { padding-left: 16px; }
    .oggetto { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .riga.non-letto .mittente, .riga.non-letto .oggetto { font-weight: 700; color: var(--text-primary); }
    .badge { flex: 0 0 auto; font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: var(--radius-full); background: var(--bg-subtle); color: var(--text-secondary); }
    .badge.tipo-messaggio { background: var(--primary-soft); color: var(--primary); }
    .badge.tipo-accettazione, .badge.tipo-consegna { background: var(--success-soft); color: var(--success-on); }
    .badge.tipo-errore { background: var(--danger-soft); color: var(--danger-on); }
    .badge.tipo-anomalia { background: var(--warning-soft); color: var(--warning-on); }
    .paginazione { display: flex; align-items: center; justify-content: flex-end; gap: 2px; padding: 4px 8px; border-top: 1px solid var(--border-subtle); font-size: 12px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    .paginazione span { margin-right: 6px; }
    .pane-lettore { padding: 20px 24px; }
    .solo-stretto { display: none; }

    .proposta {
      display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 12px; padding: 6px 12px;
      border-radius: var(--radius-md); background: var(--primary-soft); color: var(--text-primary); font-size: 13px;
    }
    .proposta mat-icon { color: var(--primary); }
    .proposta span { flex: 1 1 260px; }

    /* Finestra stretta: un pannello alla volta, con "indietro". */
    @media (max-width: 1099px) {
      .shell { grid-template-columns: minmax(0, 1fr); }
      .shell .pane { display: none; border-right: 0; }
      .shell.p-cartelle .pane-cartelle, .shell.p-lettore .pane-lettore { display: block; }
      .shell.p-lista .pane-lista { display: flex; }
      .solo-stretto { display: inline-flex; }
      .pane-lettore { padding: 12px 16px; }
    }
    @media (prefers-reduced-motion: reduce) { .cartella, .chip, .riga, .punto { transition: none; } }
  `],
})
export class PecCasellaComponent implements OnInit {
  private ds = inject(DataService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  readonly i18n = inject(I18nService);

  readonly filtri = FILTRI;
  stato: StatoCasella = 'caricamento';
  erroreCartelle = '';
  cartelle: PecCartella[] = [];
  indirizzo = '';
  cartella: PecCartella | null = null;
  pannello: Pannello = 'lista';

  cerca = '';
  filtro: PecFiltro = 'tutti';
  pagina = 0;
  elenco: PecElenco | null = null;
  caricamentoLista = false;
  erroreLista = '';

  selezionato: PecIntestazione | null = null;
  messaggio: PecMessaggio | null = null;
  caricamentoMsg = false;
  erroreMsg = '';

  /** L'anno appena concluso, se ha ancora posta fuori dall'archivio. */
  daArchiviare: PecAnno | null = null;
  private propostaCercata = false;

  private cerca$ = new Subject<string>();
  private lista$ = new Subject<void>();
  private apertura$ = new Subject<PecIntestazione>();

  ngOnInit() {
    this.cerca$.pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.avviaRicerca());
    // switchMap: conta solo l'ultima richiesta (cambi rapidi di cartella/pagina/filtro).
    this.lista$.pipe(switchMap(() => this.esito(this.ds.getPecMessaggi({
      cartella: this.cartella?.nome ?? '', pagina: this.pagina, perPagina: PER_PAGINA, cerca: this.cerca.trim(), filtro: this.filtro,
    }))), takeUntilDestroyed(this.destroyRef)).subscribe(r => this.listaArrivata(r));
    this.apertura$.pipe(switchMap(m => this.esito(this.ds.getPecMessaggio({ cartella: this.cartella?.nome ?? '', uid: m.uid }))),
      takeUntilDestroyed(this.destroyRef)).subscribe(r => this.messaggioArrivato(r));
    this.caricaCartelle();
  }

  get messaggi(): PecIntestazione[] { return this.elenco?.messaggi ?? []; }
  get primo(): number { return this.elenco ? this.pagina * PER_PAGINA + 1 : 0; }
  get haSuccessiva(): boolean { return !!this.elenco && this.ultimo < this.elenco.totale; }
  get ultimo(): number { return this.elenco ? Math.min(this.elenco.totale, this.pagina * PER_PAGINA + this.messaggi.length) : 0; }

  icona(c: PecCartella): string { return ICONE_CARTELLA[c.speciale] ?? 'folder'; }

  /** Nella posta inviata conta il destinatario, altrove il mittente. */
  chi(m: PecIntestazione): string {
    if (this.cartella?.speciale === 'sent') return this.i18n.t('pec.lista.a', { a: m.a[0] ?? '—' });
    return m.da || m.daIndirizzo || '—';
  }

  quando(iso: string): string {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const loc = localeForLang(this.i18n.lang());
    const oggi = new Date().toDateString() === d.toDateString();
    return oggi
      ? d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(loc, { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  // ── cartelle ───────────────────────────────────────────────────────────────

  caricaCartelle() {
    this.stato = 'caricamento';
    this.ds.getPecCartelle().subscribe({
      next: r => {
        this.cartelle = r.cartelle ?? [];
        this.indirizzo = r.indirizzo ?? '';
        this.stato = 'pronta';
        const inbox = this.cartelle.find(c => c.speciale === 'inbox') ?? this.cartelle[0] ?? null;
        if (inbox) this.apriCartella(inbox);
      },
      error: e => {
        // 400 = casella non configurata: il messaggio del server dice dove farlo.
        this.stato = e?.status === 400 ? 'nonConfigurata' : 'errore';
        this.erroreCartelle = e?.error?.error || this.i18n.t(e?.status === 400 ? 'pec.nonConfigurata.messaggio' : 'pec.irraggiungibileMsg');
      },
    });
  }

  apriCartella(c: PecCartella) {
    this.cartella = c;
    this.pagina = 0;
    this.elenco = null;
    this.chiudiMessaggio();
    this.pannello = 'lista';
    this.caricaLista();
  }

  /** Archivio per anno: se qualcosa è stato spostato, cartelle ed elenco si rileggono. */
  apriArchivio() {
    this.dialog.open<PecArchivioDialogComponent, void, boolean>(PecArchivioDialogComponent, { maxWidth: '96vw', disableClose: true })
      .afterClosed().subscribe(spostati => {
        if (!spostati) return;
        this.daArchiviare = null;
        this.caricaCartelle();
      });
  }

  /** Al cambio d'anno propone l'archivio; "Non ora" vale fino all'anno dopo. */
  private cercaProposta() {
    const scorso = new Date().getFullYear() - 1;
    if (this.propostaCercata || localStorage.getItem(CHIAVE_PROPOSTA) === String(scorso)) return;
    this.propostaCercata = true;
    this.ds.getAnniPec().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => { this.daArchiviare = r.anni?.find(a => a.anno === scorso) ?? null; },
      error: () => { /* è solo un suggerimento: se la casella non risponde lo dice già l'elenco */ },
    });
  }

  nonOra(anno: number) {
    localStorage.setItem(CHIAVE_PROPOSTA, String(anno));
    this.daArchiviare = null;
  }

  vaiImpostazioni() { this.router.navigate(['/impostazioni']); }

  // ── elenco ─────────────────────────────────────────────────────────────────

  aggiorna() { this.caricaLista(); }

  cercaCambiata(testo: string) {
    this.cerca = testo;
    this.cerca$.next(testo);
  }

  avviaRicerca() {
    this.pagina = 0;
    this.caricaLista();
  }

  scegliFiltro(f: PecFiltro) {
    if (f === this.filtro) return;
    this.filtro = f;
    this.avviaRicerca();
  }

  azzeraFiltri() {
    this.cerca = '';
    this.cerca$.next('');
    this.filtro = 'tutti';
    this.avviaRicerca();
  }

  cambiaPagina(delta: number) {
    this.pagina = Math.max(0, this.pagina + delta);
    this.caricaLista();
  }

  private caricaLista() {
    if (!this.cartella) return;
    this.caricamentoLista = true;
    this.erroreLista = '';
    this.lista$.next();
  }

  private listaArrivata(r: Esito<PecElenco>) {
    this.caricamentoLista = false;
    if ('errore' in r) {
      this.erroreLista = r.errore;
      this.elenco = null;
      return;
    }
    this.elenco = r.ok;
    this.cercaProposta();
    // Il messaggio aperto resta selezionato se è ancora in pagina (con il suo stato "letto").
    const ancora = this.selezionato && r.ok.messaggi.find(m => m.uid === this.selezionato?.uid);
    if (this.selezionato) this.selezionato = ancora || this.selezionato;
  }

  /** Su/giù tra le righe dell'elenco. */
  frecce(ev: KeyboardEvent) {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const righe = Array.from((ev.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button.riga'));
    const i = righe.indexOf(document.activeElement as HTMLButtonElement);
    const prossima = righe[Math.min(righe.length - 1, Math.max(0, i + (ev.key === 'ArrowDown' ? 1 : -1)))];
    if (prossima) { ev.preventDefault(); prossima.focus(); }
  }

  // ── messaggio ──────────────────────────────────────────────────────────────

  apri(m: PecIntestazione) {
    this.selezionato = m;
    this.messaggio = null;
    this.erroreMsg = '';
    this.caricamentoMsg = true;
    this.pannello = 'lettore';
    this.apertura$.next(m);
  }

  ricaricaMessaggio() { if (this.selezionato) this.apri(this.selezionato); }

  private chiudiMessaggio() {
    this.selezionato = null;
    this.messaggio = null;
    this.erroreMsg = '';
    this.caricamentoMsg = false;
  }

  private messaggioArrivato(r: Esito<PecMessaggio>) {
    // Nel frattempo si è cambiata cartella: questo messaggio non è di quella aperta.
    if (!this.selezionato) return;
    this.caricamentoMsg = false;
    if ('errore' in r) { this.erroreMsg = r.errore; return; }
    // Aprire non segna come letto: la casella la usano anche altri programmi, si
    // cambia solo con il pulsante.
    this.messaggio = r.ok;
  }

  segnaLetto(letto: boolean) {
    const m = this.selezionato;
    if (!m || !this.cartella) return;
    this.aggiornaLetto(m.uid, letto);
    this.ds.segnaLettoPec({ cartella: this.cartella.nome, uid: m.uid }, letto).subscribe({
      next: () => { /* già aggiornato */ },
      error: e => {
        this.aggiornaLetto(m.uid, !letto);
        this.errore(e?.error?.error || this.i18n.t('pec.errore.letto'));
      },
    });
  }

  private aggiornaLetto(uid: number, letto: boolean) {
    if (this.elenco) {
      this.elenco = { ...this.elenco, messaggi: this.elenco.messaggi.map(x => (x.uid === uid ? { ...x, letto } : x)) };
    }
    if (this.selezionato?.uid === uid) this.selezionato = { ...this.selezionato, letto };
  }

  // ── scrittura ──────────────────────────────────────────────────────────────

  scrivi(modo: PecModoScrittura) {
    const o = modo === 'nuovo' ? undefined : this.messaggio ?? undefined;
    if (modo !== 'nuovo' && !o) return;
    const testoOriginale = o ? (o.testo ?? (o.html ? testoDaHtml(o.html) : '')) : undefined;
    this.apriScrittura({ modo, indirizzo: this.indirizzo, cartella: this.cartella?.nome, originale: o, testoOriginale });
  }

  scriviDaMailto(m: Mailto) { this.apriScrittura({ modo: 'nuovo', indirizzo: this.indirizzo, bozza: m }); }

  private apriScrittura(dati: PecScriviDati) {
    const ref = this.dialog.open<PecScriviDialogComponent, PecScriviDati, PecEsitoInvio>(PecScriviDialogComponent, {
      data: dati, maxWidth: '96vw', autoFocus: 'first-tabbable',
    });
    ref.afterClosed().subscribe(esito => {
      if (!esito) return;
      if (esito.avviso) this.snack.open(esito.avviso, this.i18n.t('pec.azione.ok'), { duration: 8000, panelClass: 'snack-warn' });
      else this.snack.open(this.i18n.t('pec.scrivi.inviato'), this.i18n.t('pec.azione.ok'), { duration: 3500, panelClass: 'snack-ok' });
      const inInviata = this.cartella && (this.cartella.speciale === 'sent' || this.cartella.nome === esito.cartellaInviata);
      if (inInviata) this.caricaLista();
    });
  }

  // ── utilità ────────────────────────────────────────────────────────────────

  /** Errore HTTP → `{errore}` con il messaggio del server (502: server PEC irraggiungibile). */
  private esito<T>(o: Observable<T>): Observable<Esito<T>> {
    return o.pipe(
      map(ok => ({ ok }) as Esito<T>),
      catchError(e => of({ errore: e?.error?.error || this.i18n.t('pec.irraggiungibileMsg') } as Esito<T>)),
    );
  }

  private errore(msg: string) {
    this.snack.open(msg, this.i18n.t('pec.azione.ok'), { duration: 5000, panelClass: 'snack-error' });
  }
}
