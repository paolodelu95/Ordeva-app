import { Injectable, OnDestroy, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, EMPTY, interval, merge, Subject, Subscription } from 'rxjs';
import { switchMap, startWith, catchError } from 'rxjs/operators';
import { NotifyService } from './notify.service';
import { I18nService } from './i18n.service';

export interface NotificationBadges {
  scadenzeScadute: number;
  prodottiSottoSoglia: number;
  solleciti: number;
  scadenzeFiscali?: number;
  /** Fatture arrivate dalla PEC non ancora viste. */
  pecNuove?: number;
  /** File PEC che non è stato possibile importare. */
  pecErrori?: number;
}

@Injectable({ providedIn: 'root' })
export class NotificationService implements OnDestroy {
  private badges$ = new BehaviorSubject<NotificationBadges>({ scadenzeScadute: 0, prodottiSottoSoglia: 0, solleciti: 0, scadenzeFiscali: 0 });
  readonly badges = this.badges$.asObservable();
  private sub?: Subscription;
  private notify = inject(NotifyService);
  private i18n = inject(I18nService);
  /** Conteggi del giro precedente: notifico a sistema solo quando AUMENTANO. */
  private prev: NotificationBadges | null = null;
  /** Richieste di rilettura immediata: passano dallo stesso switchMap del giro
   *  periodico, così una risposta vecchia non può arrivare dopo una nuova. */
  private subito$ = new Subject<void>();

  constructor(private http: HttpClient) {}

  start() {
    // L'header Authorization è aggiunto dall'authInterceptor (con la chiave
    // token corretta): qui non serve impostarlo a mano (prima usava una chiave
    // errata 'auth_token').
    this.stop();
    this.sub = merge(interval(30000).pipe(startWith(0)), this.subito$).pipe(
      switchMap(() => this.http.get<NotificationBadges>('/api/notifications/badges').pipe(
        // Lettura fallita: si tengono i conteggi precedenti. Azzerarli faceva
        // sparire gli avvisi e rinotificare tutto al giro dopo.
        catchError(() => EMPTY)
      ))
    ).subscribe(b => { this.badges$.next(b); this.maybeNotify(b); });
  }

  /**
   * Notifica di sistema quando un conteggio cresce rispetto al giro precedente.
   * Il primo giro (prev === null) imposta solo la baseline: niente notifica all'avvio,
   * così non "spara" tutto ciò che era già in sospeso ogni volta che apri l'app.
   */
  private maybeNotify(b: NotificationBadges) {
    const prev = this.prev;
    this.prev = b;
    if (!prev) return;
    const righe: string[] = [];
    if (b.scadenzeScadute > prev.scadenzeScadute) righe.push(`${b.scadenzeScadute} scadenze scadute`);
    if (b.prodottiSottoSoglia > prev.prodottiSottoSoglia) righe.push(`${b.prodottiSottoSoglia} prodotti sotto soglia`);
    if (b.solleciti > prev.solleciti) righe.push(`${b.solleciti} solleciti da inviare`);
    if ((b.scadenzeFiscali || 0) > (prev.scadenzeFiscali || 0)) righe.push(`${b.scadenzeFiscali} scadenze fiscali in arrivo`);
    if ((b.pecNuove || 0) > (prev.pecNuove || 0)) righe.push(this.i18n.tn('dashboard.alert.fatturaPec', b.pecNuove || 0));
    if ((b.pecErrori || 0) > (prev.pecErrori || 0)) righe.push(this.i18n.tn('dashboard.alert.filePecErrore', b.pecErrori || 0));
    if (righe.length) this.notify.notify('Ordeva', righe.join(' · '));
  }

  /** Rilegge subito i conteggi (es. dopo aver segnato come viste le fatture PEC). */
  refresh() { this.subito$.next(); }

  /** Fermato al logout/cambio azienda: la base dei confronti riparte da zero,
   *  altrimenti i conteggi di un'azienda verrebbero confrontati con l'altra. */
  stop() { this.sub?.unsubscribe(); this.sub = undefined; this.prev = null; }
  ngOnDestroy() { this.stop(); }
}
