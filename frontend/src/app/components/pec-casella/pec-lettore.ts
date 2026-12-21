import { Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { EsitoImportFattura, PecAllegato, PecMessaggio } from '../../models';
import { DataService } from '../../services/data.service';
import { DesktopService } from '../../services/desktop.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { fmtDataOra, localeForLang } from '../../utils/format';
import { Mailto, costruisciSrcdoc, formatDimensione, leggiMailto } from '../../utils/pec-posta';
import { PecModoScrittura } from './pec-scrivi-dialog';

/** Elementi che non servono mai a leggere una mail e che possono solo nuocere. */
const DA_TOGLIERE = 'script, base, meta[http-equiv], iframe, frame, frameset, object, embed, applet, form, link, portal';

/**
 * L'HTML della mail passa per un documento inerte (DOMParser non esegue nulla e
 * non carica risorse) e perde refresh/redirect, <base> e contenuti attivi. È una
 * difesa in più: l'isolamento vero lo fanno sandbox e CSP dell'iframe.
 */
export function ripulisciHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll(DA_TOGLIERE).forEach(el => el.remove());
  return doc.documentElement.outerHTML;
}

const MAX_COLLEGAMENTI = 50;

/** Indirizzi web ed email citati nel messaggio, senza doppioni. */
export function collegamentiDaHtml(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tutti = Array.from(doc.querySelectorAll('a[href], area[href]'), a => (a.getAttribute('href') ?? '').trim());
  return [...new Set(tutti.filter(h => /^(https?:\/\/|mailto:)/i.test(h)))].slice(0, MAX_COLLEGAMENTI);
}

/** Testo semplice da un corpo HTML, per citarlo in risposta o inoltro. */
export function testoDaHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, head, title').forEach(el => el.remove());
  doc.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
  doc.querySelectorAll('p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote, table').forEach(el => el.append('\n'));
  return (doc.body?.textContent ?? '').replace(/[ \t\u00a0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

@Component({
  selector: 'app-pec-lettore',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent],
  template: `
    @if (caricamento) {
      <app-loading-skeleton [rows]="8" />
    } @else if (errore) {
      <app-empty-state compact icon="cloud_off" [title]="'pec.lettore.erroreTitolo' | t" [message]="errore">
        <button mat-stroked-button type="button" (click)="riprova.emit()"><mat-icon>refresh</mat-icon> {{ 'pec.azione.riprova' | t }}</button>
      </app-empty-state>
    } @else if (!messaggio) {
      <app-empty-state compact icon="drafts" [title]="'pec.lettore.nessuno' | t" [message]="'pec.lettore.nessunoMsg' | t" />
    } @else {
      <article class="lettore" [attr.aria-label]="messaggio.oggetto">
        <div class="azioni">
          <button mat-icon-button type="button" class="solo-stretto" (click)="indietro.emit()"
                  [attr.aria-label]="'pec.azione.indietro' | t" [matTooltip]="'pec.azione.indietro' | t"><mat-icon>arrow_back</mat-icon></button>
          <button mat-stroked-button type="button" (click)="scrivi.emit('rispondi')"><mat-icon>reply</mat-icon> {{ 'pec.azione.rispondi' | t }}</button>
          <button mat-stroked-button type="button" (click)="scrivi.emit('rispondiTutti')"><mat-icon>reply_all</mat-icon> {{ 'pec.azione.rispondiTutti' | t }}</button>
          <button mat-stroked-button type="button" (click)="scrivi.emit('inoltra')"><mat-icon>forward</mat-icon> {{ 'pec.azione.inoltra' | t }}</button>
          <button mat-button type="button" (click)="cambiaLetto.emit(!letto)">
            <mat-icon>{{ letto ? 'mark_email_unread' : 'mark_email_read' }}</mat-icon>
            {{ (letto ? 'pec.azione.segnaNonLetto' : 'pec.azione.segnaLetto') | t }}
          </button>
        </div>

        <header class="testa">
          <h2 class="oggetto">{{ messaggio.oggetto || ('pec.lista.senzaOggetto' | t) }}</h2>
          <div class="badge-riga">
            @if (messaggio.tipo !== 'normale') {
              <span class="badge" [ngClass]="'tipo-' + messaggio.tipo">{{ 'pec.tipo.' + messaggio.tipo | t }}</span>
            }
            @if (messaggio.mittenteCertificato) {
              <span class="certificata" [matTooltip]="'pec.lettore.certificataTip' | t">
                <mat-icon>verified_user</mat-icon> {{ 'pec.lettore.certificata' | t }} · {{ messaggio.mittenteCertificato }}
              </span>
            }
            @if (messaggio.contatto; as c) {
              <button type="button" class="contatto" (click)="apriContatto()">
                <mat-icon>{{ c.tipo === 'fornitore' ? 'local_shipping' : 'person' }}</mat-icon>
                {{ 'pec.lettore.contatto.' + c.tipo | t:{ nome: c.nome } }}
              </button>
            }
          </div>
          <dl class="campi">
            <dt>{{ 'pec.lettore.da' | t }}</dt><dd>{{ messaggio.da || messaggio.daIndirizzo }}</dd>
            <dt>{{ 'pec.lettore.a' | t }}</dt><dd>{{ messaggio.a.join(', ') || '—' }}</dd>
            @if (messaggio.cc.length) { <dt>{{ 'pec.lettore.cc' | t }}</dt><dd>{{ messaggio.cc.join(', ') }}</dd> }
            <dt>{{ 'pec.lettore.data' | t }}</dt><dd>{{ data(messaggio.data) }}</dd>
          </dl>
        </header>

        @if (messaggio.allegati.length) {
          <section class="allegati" [attr.aria-label]="'pec.lettore.allegati' | t">
            @for (a of messaggio.allegati; track a.indice) {
              <div class="allegato">
                <mat-icon class="ico">{{ a.fattura ? 'receipt_long' : 'attach_file' }}</mat-icon>
                <span class="nome" [title]="a.nome">{{ a.nome }}</span>
                <span class="dim">{{ dimensione(a.dimensione) }}</span>
                @if (a.fattura) {
                  <button mat-stroked-button type="button" class="importa" (click)="importa(a)" [disabled]="occupato">
                    <mat-icon>input</mat-icon> {{ 'pec.lettore.importa' | t }}
                  </button>
                }
                <button mat-icon-button type="button" (click)="scarica(a)" [disabled]="occupato"
                        [attr.aria-label]="'pec.lettore.scarica' | t:{ nome: a.nome }" [matTooltip]="'pec.lettore.scarica' | t:{ nome: a.nome }">
                  <mat-icon>download</mat-icon>
                </button>
              </div>
            }
          </section>
        }

        @if (messaggio.html && messaggio.immaginiEsterne) {
          <div class="barra-immagini" role="status">
            <mat-icon>image_not_supported</mat-icon>
            <span>{{ 'pec.lettore.immaginiBloccate' | t }}</span>
          </div>
        }

        @if (srcdoc) {
          <!-- Posta NON fidata: niente script, popup, form né navigazione; CSP nel documento. -->
          <iframe #corpo class="corpo-html" sandbox="allow-same-origin" referrerpolicy="no-referrer"
                  [title]="'pec.lettore.corpo' | t" [srcdoc]="srcdoc" (load)="caricato()"></iframe>
          @if (collegamenti.length) {
            <!-- Su macOS (WebKit) i clic dentro un iframe senza script non arrivano al padre. -->
            <details class="collegamenti">
              <summary>{{ 'pec.lettore.collegamenti' | t }} ({{ collegamenti.length }})</summary>
              @for (c of collegamenti; track c) {
                <button type="button" class="collegamento" (click)="apriLink(c)">{{ c }}</button>
              }
            </details>
          }
        } @else {
          <pre class="corpo-testo">{{ messaggio.testo || ('pec.lettore.vuoto' | t) }}</pre>
        }
      </article>
    }
  `,
  styles: [`
    :host { display: block; }
    .lettore { display: flex; flex-direction: column; gap: 16px; animation: entra 200ms ease-out; }
    .azioni { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .solo-stretto { display: none; }
    @media (max-width: 1099px) { .solo-stretto { display: inline-flex; } }
    .testa { display: flex; flex-direction: column; gap: 8px; }
    .oggetto { margin: 0; font-size: 20px; font-weight: 700; line-height: 1.3; letter-spacing: -0.01em; color: var(--text-primary); overflow-wrap: anywhere; }
    .badge-riga { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .badge { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: var(--radius-full); background: var(--bg-subtle); color: var(--text-secondary); }
    .badge.tipo-messaggio { background: var(--primary-soft); color: var(--primary); }
    .badge.tipo-accettazione, .badge.tipo-consegna { background: var(--success-soft); color: var(--success-on); }
    .badge.tipo-errore { background: var(--danger-soft); color: var(--danger-on); }
    .badge.tipo-anomalia { background: var(--warning-soft); color: var(--warning-on); }
    .certificata { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; color: var(--success-on); background: var(--success-soft); padding: 2px 10px 2px 6px; border-radius: var(--radius-full); overflow-wrap: anywhere; }
    .certificata mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .contatto {
      display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--border-subtle); background: var(--bg-surface);
      color: var(--primary); font: inherit; font-size: 12px; font-weight: 600; padding: 2px 10px 2px 6px; border-radius: var(--radius-full); cursor: pointer;
      transition: background-color 150ms ease, box-shadow 150ms ease;
    }
    .contatto:hover { background: var(--primary-soft); }
    .contatto:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
    .contatto mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .campi { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0; font-size: 13px; }
    .campi dt { color: var(--text-tertiary); }
    .campi dd { margin: 0; color: var(--text-primary); min-width: 0; overflow-wrap: anywhere; }
    .allegati { display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border-radius: var(--radius-md); background: var(--bg-subtle); }
    .allegato { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; min-height: 40px; }
    .allegato .ico { color: var(--text-tertiary); font-size: 18px; width: 18px; height: 18px; flex: 0 0 auto; }
    .allegato .nome { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .allegato .dim { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .barra-immagini { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; border-radius: var(--radius-sm); background: var(--warning-soft); color: var(--warning-on); font-size: 13px; }
    .barra-immagini span { flex: 1 1 auto; }
    .corpo-html { display: block; width: 100%; min-height: 120px; border: 1px solid var(--border-subtle); border-radius: var(--radius-md); background: #fff; }
    .collegamenti { font-size: 13px; color: var(--text-secondary); }
    .collegamenti summary { cursor: pointer; font-weight: 600; }
    .collegamento {
      display: block; padding: 4px 0; border: 0; background: transparent; color: var(--primary);
      font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere;
    }
    .collegamento:hover { text-decoration: underline; }
    .collegamento:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
    .corpo-testo {
      margin: 0; padding: 16px; border-radius: var(--radius-md); background: var(--bg-subtle); color: var(--text-primary);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.55;
      white-space: pre-wrap; overflow-wrap: anywhere;
    }
    @keyframes entra { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .lettore { animation: none; } .contatto { transition: none; } }
  `],
})
export class PecLettoreComponent implements OnChanges, OnDestroy {
  @Input() messaggio: PecMessaggio | null = null;
  @Input() cartella = '';
  @Input() letto = true;
  @Input() caricamento = false;
  @Input() errore = '';
  @Output() scrivi = new EventEmitter<PecModoScrittura>();
  @Output() mailto = new EventEmitter<Mailto>();
  @Output() cambiaLetto = new EventEmitter<boolean>();
  @Output() indietro = new EventEmitter<void>();
  @Output() riprova = new EventEmitter<void>();
  @ViewChild('corpo') corpo?: ElementRef<HTMLIFrameElement>;

  readonly i18n = inject(I18nService);
  private ds = inject(DataService);
  private desktop = inject(DesktopService);
  private confirm = inject(ConfirmService);
  private snack = inject(MatSnackBar);
  private router = inject(Router);
  private zone = inject(NgZone);
  private sanitizer = inject(DomSanitizer);

  srcdoc: SafeHtml | null = null;
  collegamenti: string[] = [];
  occupato = false;
  private osservatore?: ResizeObserver;

  ngOnChanges(c: SimpleChanges) {
    if (c['messaggio']) {
      this.aggiornaCorpo();
    }
  }

  ngOnDestroy() { this.osservatore?.disconnect(); }

  data(iso: string): string { return fmtDataOra(iso, this.i18n.lang()) || '—'; }
  dimensione(b: number): string { return formatDimensione(b, localeForLang(this.i18n.lang())); }

  /** Unico punto in cui l'HTML della mail viene marcato come "fidato": solo per srcdoc. */
  private aggiornaCorpo() {
    this.osservatore?.disconnect();
    const html = this.messaggio?.html;
    this.collegamenti = html ? collegamentiDaHtml(html) : [];
    if (!html) { this.srcdoc = null; return; }
    const doc = costruisciSrcdoc(ripulisciHtml(html));
    this.srcdoc = this.sanitizer.bypassSecurityTrustHtml(doc);
  }

  /** Iframe pronto: intercetta i link e adatta l'altezza al contenuto. */
  caricato() {
    const frame = this.corpo?.nativeElement;
    const doc = frame?.contentDocument;
    if (!frame || !doc) return;
    doc.addEventListener('click', ev => this.clicNelCorpo(ev), true);
    doc.addEventListener('auxclick', ev => ev.preventDefault(), true);
    doc.addEventListener('submit', ev => ev.preventDefault(), true);
    const adatta = () => { frame.style.height = `${Math.max(120, doc.documentElement.scrollHeight + 4)}px`; };
    adatta();
    this.osservatore?.disconnect();
    if (typeof ResizeObserver !== 'undefined' && doc.body) {
      this.osservatore = new ResizeObserver(() => adatta());
      this.osservatore.observe(doc.body);
    }
  }

  private clicNelCorpo(ev: MouseEvent) {
    // L'evento nasce nel documento dell'iframe: altro "realm", niente instanceof.
    const link = (ev.target as Element | null)?.closest?.('a[href], area[href]') as HTMLAnchorElement | null;
    if (!link) return;
    ev.preventDefault();
    ev.stopPropagation();
    const href = (link.getAttribute('href') ?? '').trim();
    this.zone.run(() => void this.apriLink(href));
  }

  async apriLink(href: string) {
    const mail = leggiMailto(href);
    if (mail) { this.mailto.emit(mail); return; }
    let url: URL;
    try { url = new URL(href); } catch { return; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('pec.link.titolo'),
      message: this.i18n.t('pec.link.messaggio', { url: url.href }),
      confirmText: this.i18n.t('pec.link.apri'),
      icon: 'open_in_new',
    });
    if (ok && !(await this.desktop.openExternal(url.href))) {
      this.avviso(this.i18n.t('pec.link.errore'), true);
    }
  }

  apriContatto() {
    const c = this.messaggio?.contatto;
    if (!c) return;
    this.router.navigate([c.tipo === 'fornitore' ? '/fornitori' : '/clienti'], { state: { openId: c.id } });
  }

  scarica(a: PecAllegato) {
    const m = this.messaggio;
    if (!m) return;
    this.occupato = true;
    this.ds.scaricaAllegatoPec({ cartella: this.cartella, uid: m.uid }, a.indice).subscribe({
      next: blob => {
        this.occupato = false;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = a.nome || 'allegato';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: async e => {
        this.occupato = false;
        this.avviso(await messaggioDaBlob(e) || this.i18n.t('pec.lettore.erroreScarica'), true);
      },
    });
  }

  importa(a: PecAllegato) {
    const m = this.messaggio;
    if (!m) return;
    this.occupato = true;
    this.ds.importaAllegatoPec({ cartella: this.cartella, uid: m.uid }, a.indice).subscribe({
      next: (r: EsitoImportFattura) => {
        this.occupato = false;
        const msg = this.i18n.t('sdiPassive.msg.importataFattura', { numero: r.numero, righe: r.righe, ragSoc: r.ragSoc });
        this.apriAcquistoDaSnack(msg, r.id, 'snack-ok');
      },
      error: e => {
        this.occupato = false;
        const gia = e?.status === 409 && e?.error?.acquistoId;
        if (gia) this.apriAcquistoDaSnack(this.i18n.t('pec.lettore.giaImportata'), e.error.acquistoId, '');
        else this.avviso(e?.error?.error || this.i18n.t('sdiPassive.msg.xmlNonValido'), true);
      },
    });
  }

  private apriAcquistoDaSnack(msg: string, acquistoId: number, classe: string) {
    const ref = this.snack.open(msg, this.i18n.t('pec.lettore.apriAcquisto'), { duration: 8000, panelClass: classe || undefined });
    ref.onAction().subscribe(() => this.router.navigate(['/acquisti'], { state: { openId: acquistoId } }));
  }

  private avviso(msg: string, errore: boolean) {
    this.snack.open(msg, this.i18n.t('pec.azione.ok'), { duration: 5000, panelClass: errore ? 'snack-error' : 'snack-ok' });
  }
}

/** Gli errori di una richiesta binaria arrivano come Blob: ne estrae `{error}`. */
export async function messaggioDaBlob(e: any): Promise<string> {
  const corpo = e?.error;
  if (corpo instanceof Blob) {
    try { return JSON.parse(await corpo.text())?.error ?? ''; } catch { return ''; }
  }
  return corpo?.error ?? '';
}
