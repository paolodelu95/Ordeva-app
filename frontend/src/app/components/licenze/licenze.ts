import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DesktopService } from '../../services/desktop.service';
import { TPipe } from '../../pipes/t.pipe';

interface Componente { nome: string; versione: string; licenza: string; link: string; testi: number[]; }
interface Licenze { ordeva: string; componenti: Componente[]; testi: string[]; }

/**
 * Licenza d'uso di Ordeva e note di licenza delle librerie incluse nel programma, che
 * molte di esse chiedono di riportare. Il file lo scrive scripts/genera-licenze.mjs.
 */
@Component({
  selector: 'app-licenze',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule, TPipe],
  template: `
    <div class="page">
      <div class="page-header">
        <div class="page-heading">
          <h1 class="page-title">{{ 'licenze.title' | t }}</h1>
          <p class="page-sub">{{ 'licenze.subtitle' | t }}</p>
        </div>
      </div>

      @if (errore()) {
        <div class="card stato" role="alert">
          <p>{{ 'licenze.errore' | t }}</p>
          <button mat-stroked-button type="button" (click)="carica()"><mat-icon>refresh</mat-icon> {{ 'licenze.riprova' | t }}</button>
        </div>
      } @else if (dati(); as d) {
        <section class="card">
          <h2>{{ 'licenze.ordeva' | t }}</h2>
          <p class="nota">{{ 'licenze.libero' | t }}</p>
          <button mat-stroked-button type="button" class="codice" (click)="apri(codice)"><mat-icon>code</mat-icon> {{ 'licenze.codice' | t }}</button>
          <pre tabindex="0" role="region" [attr.aria-label]="'licenze.ordeva' | t">{{ d.ordeva }}</pre>
        </section>

        <section class="card">
          <h2>{{ 'licenze.terzi' | t }}</h2>
          <p class="nota">{{ 'licenze.terziIntro' | t }}</p>
          <mat-form-field appearance="outline" class="cerca" subscriptSizing="dynamic">
            <mat-icon matPrefix>search</mat-icon>
            <mat-label>{{ 'licenze.cerca' | t }}</mat-label>
            <input matInput type="search" [ngModel]="query()" (ngModelChange)="query.set($event)">
          </mat-form-field>
          <p class="nota" role="status">{{ 'licenze.conteggio' | t:{ n: visibili().length } }}</p>

          <ul>
            @for (c of visibili(); track c.nome + c.versione) {
              <li>
                <button type="button" class="riga" [attr.aria-expanded]="aperto() === c" (click)="aperto.set(aperto() === c ? null : c)">
                  <span class="nome">{{ c.nome }} <small>{{ c.versione }}</small></span>
                  <span class="tipo">{{ c.licenza }}</span>
                  <mat-icon aria-hidden="true">{{ aperto() === c ? 'expand_less' : 'expand_more' }}</mat-icon>
                </button>
                @if (aperto() === c) {
                  <div class="dettaglio">
                    <button mat-stroked-button type="button" (click)="apri(c.link)"><mat-icon>open_in_new</mat-icon> {{ 'licenze.sito' | t }}</button>
                    @for (i of c.testi; track i) {
                      <pre tabindex="0" role="region" [attr.aria-label]="c.nome">{{ d.testi[i] }}</pre>
                    }
                  </div>
                }
              </li>
            }
          </ul>
        </section>
      } @else {
        <div class="card stato"><mat-spinner diameter="32" [attr.aria-label]="'licenze.title' | t"></mat-spinner></div>
      }
    </div>
  `,
  styles: [`
    .card { padding: 20px 24px; margin-bottom: 20px; }
    .stato { display: flex; flex-direction: column; align-items: center; gap: 12px; }
    h2 { font-size: 16px; font-weight: 700; margin: 0 0 12px; color: var(--text-primary); }
    .nota { font-size: 13px; color: var(--text-secondary); margin: 0 0 14px; max-width: 760px; }
    .codice { margin-bottom: 14px; }
    .cerca { width: 100%; max-width: 420px; margin-bottom: 10px; }
    pre {
      margin: 0; padding: 14px 16px; max-height: 420px; overflow: auto;
      white-space: pre-wrap; overflow-wrap: anywhere;
      font: 12.5px/1.55 ui-monospace, Menlo, Consolas, monospace;
      color: var(--text-primary); background: var(--bg-page);
      border: 1px solid var(--border); border-radius: 8px;
    }
    ul { list-style: none; margin: 0; padding: 0; }
    li { border-top: 1px solid var(--border); }
    .riga {
      display: flex; align-items: center; gap: 12px; width: 100%; min-height: 44px; padding: 8px 4px;
      background: none; border: 0; font: inherit; font-size: 14px; text-align: left;
      color: var(--text-primary); cursor: pointer;
    }
    .riga:hover { background: var(--bg-page); }
    .riga:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
    .nome { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .nome small, .tipo { font-size: 12.5px; color: var(--text-secondary); }
    .tipo { max-width: 45%; text-align: right; }
    .dettaglio { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 4px 4px 16px; }
    .dettaglio pre { width: 100%; box-sizing: border-box; }
  `],
})
export class LicenzeComponent {
  private desktop = inject(DesktopService);
  private snack = inject(MatSnackBar);

  /** Dove si trova il codice: l'AGPL chiede di dirlo a chi riceve il programma. */
  readonly codice = 'https://github.com/paolodelu95/Ordeva-app';

  dati = signal<Licenze | null>(null);
  errore = signal(false);
  query = signal('');
  aperto = signal<Componente | null>(null);

  visibili = computed(() => {
    const parole = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.dati()?.componenti ?? []).filter((c) => {
      const testo = `${c.nome} ${c.versione} ${c.licenza}`.toLowerCase();
      return parole.every((p) => testo.includes(p));
    });
  });

  constructor() { void this.carica(); }

  async carica(): Promise<void> {
    this.errore.set(false);
    try {
      const r = await fetch(new URL('licenze-componenti.json', document.baseURI));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.dati.set(await r.json());
    } catch (e) {
      console.error('Licenze non caricate', e);
      this.errore.set(true);
    }
  }

  /** Senza un browser associato il clic non farebbe nulla: si mostra almeno l'indirizzo. */
  async apri(link: string): Promise<void> {
    if (!(await this.desktop.openExternal(link))) this.snack.open(link, 'OK', { duration: 8000 });
  }
}
