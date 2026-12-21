import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { COMMA, ENTER, SEMICOLON } from '@angular/cdk/keycodes';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipInputEvent, MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PecAllegato, PecAllegatoInvio, PecEsitoInvio, PecInvio, PecMessaggio } from '../../models';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { PrintService } from '../../services/print.service';
import { TPipe } from '../../pipes/t.pipe';
import { ConfirmService } from '../shared/confirm-dialog';
import { fmtDataOra, localeForLang } from '../../utils/format';
import {
  Mailto, PEC_MAX_ALLEGATI, PEC_MAX_BYTES, PEC_MAX_DESTINATARI, byteDaBase64, citaTesto,
  destinatariRispondiTutti, dividiIndirizzi, emailValida, estraiIndirizzo, formatDimensione,
  oggettoInoltro, oggettoRisposta, senzaDoppioni,
} from '../../utils/pec-posta';
import { PecDocumentoDialogComponent, PecDocumentoScelto } from './pec-documento-dialog';

export type PecModoScrittura = 'nuovo' | 'rispondi' | 'rispondiTutti' | 'inoltra';

export interface PecScriviDati {
  modo: PecModoScrittura;
  /** Il nostro indirizzo PEC: escluso da "Rispondi a tutti". */
  indirizzo: string;
  /** Cartella del messaggio originale (risposta/inoltro). */
  cartella?: string;
  originale?: PecMessaggio;
  /** Testo semplice dell'originale (ricavato dall'HTML se serve). */
  testoOriginale?: string;
  /** Precompilazione da un link mailto:. */
  bozza?: Partial<Mailto>;
}

interface AllegatoLocale extends PecAllegatoInvio { byte: number; }

type Campo = 'a' | 'cc';

/** Scrittura di una PEC: nuova, risposta, risposta a tutti, inoltro. */
@Component({
  selector: 'app-pec-scrivi-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatChipsModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatTooltipModule, TPipe,
  ],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon"><mat-icon>{{ icona }}</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ 'pec.scrivi.titolo.' + dati.modo | t }}</span>
        <span class="dialog-hero-sub">{{ 'pec.scrivi.da' | t:{ indirizzo: dati.indirizzo } }}</span>
      </div>
    </div>

    <mat-dialog-content class="scrivi">
      @for (campo of campi; track campo) {
        <mat-form-field appearance="outline" class="pieno" subscriptSizing="dynamic">
          <mat-label>{{ 'pec.scrivi.' + campo | t }}</mat-label>
          <mat-chip-grid #griglia [attr.aria-label]="'pec.scrivi.' + campo | t">
            @for (ind of destinatari[campo]; track ind) {
              <mat-chip-row (removed)="rimuoviDestinatario(campo, ind)">
                {{ ind }}
                <button matChipRemove type="button" [attr.aria-label]="'pec.scrivi.rimuovi' | t:{ nome: ind }"><mat-icon>cancel</mat-icon></button>
              </mat-chip-row>
            }
            <input [matChipInputFor]="griglia" [matChipInputSeparatorKeyCodes]="separatori" matChipInputAddOnBlur
                   type="email" autocomplete="email" (matChipInputTokenEnd)="aggiungiDestinatari(campo, $event)">
          </mat-chip-grid>
          @if (erroreIndirizzo[campo]) { <mat-hint class="errore-campo">{{ erroreIndirizzo[campo] }}</mat-hint> }
        </mat-form-field>
      }

      <mat-form-field appearance="outline" class="pieno" subscriptSizing="dynamic">
        <mat-label>{{ 'pec.scrivi.oggetto' | t }}</mat-label>
        <input matInput [(ngModel)]="oggetto" maxlength="500">
      </mat-form-field>

      <mat-form-field appearance="outline" class="pieno" subscriptSizing="dynamic">
        <mat-label>{{ 'pec.scrivi.testo' | t }}</mat-label>
        <textarea matInput [(ngModel)]="testo" rows="12" class="testo"></textarea>
      </mat-form-field>

      <section class="allegati" [attr.aria-label]="'pec.lettore.allegati' | t">
        <div class="allegati-testa">
          <span class="allegati-titolo">{{ 'pec.lettore.allegati' | t }}</span>
          <span class="totale" [class.oltre]="oltreLimite">{{ 'pec.scrivi.totale' | t:{ usati: fmt(byteTotali), max: fmt(maxByte) } }}</span>
        </div>
        @for (o of originali; track o.indice) {
          <mat-checkbox [checked]="indiciOriginali.includes(o.indice)" (change)="scegliOriginale(o.indice, $event.checked)">
            <span class="nome-file">{{ o.nome }}</span> <span class="dim">{{ fmt(o.dimensione) }}</span>
          </mat-checkbox>
        }
        @for (f of allegati; track $index) {
          <div class="allegato">
            <mat-icon class="ico">attach_file</mat-icon>
            <span class="nome-file">{{ f.nome }}</span>
            <span class="dim">{{ fmt(f.byte) }}</span>
            <button mat-icon-button type="button" (click)="rimuoviAllegato($index)"
                    [attr.aria-label]="'pec.scrivi.rimuovi' | t:{ nome: f.nome }" [matTooltip]="'pec.scrivi.rimuovi' | t:{ nome: f.nome }">
              <mat-icon>close</mat-icon>
            </button>
          </div>
        }
        <div class="allegati-azioni">
          <button mat-stroked-button type="button" (click)="fileInput.click()" [disabled]="lavoro">
            <mat-icon>attach_file</mat-icon> {{ 'pec.scrivi.allegaFile' | t }}
          </button>
          <button mat-stroked-button type="button" (click)="allegaDocumento()" [disabled]="lavoro">
            <mat-icon>description</mat-icon> {{ 'pec.scrivi.allegaDocumento' | t }}
          </button>
          <input #fileInput type="file" multiple hidden (change)="allegaFile($event)">
        </div>
        @if (problema) { <p class="problema" role="alert"><mat-icon>error_outline</mat-icon> {{ problema }}</p> }
      </section>
      @if (lavoro) { <mat-progress-bar mode="indeterminate" /> }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-button type="button" (click)="annulla()" [disabled]="invio">{{ 'pec.azione.annulla' | t }}</button>
      <button mat-flat-button color="primary" type="button" (click)="invia()" [disabled]="lavoro || !!problema">
        <mat-icon>send</mat-icon> {{ 'pec.scrivi.invia' | t }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .scrivi { width: min(760px, 92vw); display: flex; flex-direction: column; gap: 12px; padding-top: 8px; }
    .pieno { width: 100%; }
    .testo { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.5; }
    .errore-campo { color: var(--danger-on); }
    .allegati { display: flex; flex-direction: column; gap: 4px; padding: 12px; border-radius: var(--radius-md); background: var(--bg-subtle); }
    .allegati-testa { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .allegati-titolo { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--text-secondary); }
    .totale { font-size: 12px; color: var(--text-tertiary); font-variant-numeric: tabular-nums; transition: color 150ms ease; }
    .totale.oltre { color: var(--danger-on); font-weight: 700; }
    .allegato { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; }
    .allegato .ico { font-size: 18px; width: 18px; height: 18px; color: var(--text-tertiary); }
    .nome-file { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .allegato .nome-file { flex: 1 1 auto; }
    .dim { font-size: 12px; color: var(--text-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .allegati-azioni { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
    .problema { display: flex; align-items: center; gap: 6px; margin: 6px 0 0; font-size: 13px; color: var(--danger-on); }
    .problema mat-icon { font-size: 18px; width: 18px; height: 18px; }
    @media (prefers-reduced-motion: reduce) { .totale { transition: none; } }
  `],
})
export class PecScriviDialogComponent {
  readonly dati = inject<PecScriviDati>(MAT_DIALOG_DATA);
  readonly i18n = inject(I18nService);
  private ref = inject(MatDialogRef<PecScriviDialogComponent, PecEsitoInvio>);
  private ds = inject(DataService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  private confirm = inject(ConfirmService);
  private print = inject(PrintService);

  readonly campi: Campo[] = ['a', 'cc'];
  readonly separatori = [ENTER, COMMA, SEMICOLON];
  readonly maxByte = PEC_MAX_BYTES;

  destinatari: Record<Campo, string[]> = { a: [], cc: [] };
  erroreIndirizzo: Record<Campo, string> = { a: '', cc: '' };
  oggetto = '';
  testo = '';
  allegati: AllegatoLocale[] = [];
  /** Allegati del messaggio inoltrato (spediti dal server, non dal client). */
  readonly originali: PecAllegato[];
  indiciOriginali: number[] = [];
  invio = false;
  preparazione = false;

  constructor() {
    const iniziale = this.bozzaIniziale();
    this.destinatari = { a: iniziale.a, cc: iniziale.cc };
    this.oggetto = iniziale.oggetto;
    this.testo = iniziale.testo;
    this.originali = this.dati.modo === 'inoltra' ? (this.dati.originale?.allegati ?? []) : [];
    this.indiciOriginali = this.originali.map(o => o.indice);
    this.ref.disableClose = true;
  }

  get icona(): string {
    return { nuovo: 'edit', rispondi: 'reply', rispondiTutti: 'reply_all', inoltra: 'forward' }[this.dati.modo];
  }

  get lavoro(): boolean { return this.invio || this.preparazione; }

  get byteTotali(): number {
    const locali = this.allegati.reduce((s, f) => s + f.byte, 0);
    const daServer = this.originali.filter(o => this.indiciOriginali.includes(o.indice)).reduce((s, o) => s + o.dimensione, 0);
    return locali + daServer + new Blob([this.testo]).size;
  }

  get oltreLimite(): boolean { return this.byteTotali > PEC_MAX_BYTES; }

  get numeroAllegati(): number { return this.allegati.length + this.indiciOriginali.length; }

  /** Primo motivo che impedisce l'invio, o '' se si può spedire. */
  get problema(): string {
    if (this.oltreLimite) return this.i18n.t('pec.scrivi.errore.troppoGrande', { max: this.fmt(PEC_MAX_BYTES) });
    if (this.numeroAllegati > PEC_MAX_ALLEGATI) return this.i18n.t('pec.scrivi.errore.troppiAllegati', { max: PEC_MAX_ALLEGATI });
    if (this.destinatari.a.length + this.destinatari.cc.length > PEC_MAX_DESTINATARI) {
      return this.i18n.t('pec.scrivi.errore.troppiDestinatari', { max: PEC_MAX_DESTINATARI });
    }
    return '';
  }

  fmt(byte: number): string { return formatDimensione(byte, localeForLang(this.i18n.lang())); }

  // ── destinatari ────────────────────────────────────────────────────────────

  aggiungiDestinatari(campo: Campo, ev: MatChipInputEvent) {
    const nuovi = dividiIndirizzi(ev.value);
    if (!nuovi.length) { ev.chipInput.clear(); return; }
    const errati = nuovi.filter(n => !emailValida(n));
    const validi = nuovi.filter(n => emailValida(n));
    this.destinatari = { ...this.destinatari, [campo]: senzaDoppioni([...this.destinatari[campo], ...validi]) };
    this.erroreIndirizzo = { ...this.erroreIndirizzo, [campo]: errati.length ? this.i18n.t('pec.scrivi.errore.indirizzo', { indirizzo: errati.join(', ') }) : '' };
    // L'indirizzo sbagliato resta nel campo: si corregge invece di riscriverlo.
    ev.chipInput.inputElement.value = errati.join(', ');
  }

  rimuoviDestinatario(campo: Campo, ind: string) {
    this.destinatari = { ...this.destinatari, [campo]: this.destinatari[campo].filter(x => x !== ind) };
  }

  // ── allegati ───────────────────────────────────────────────────────────────

  scegliOriginale(indice: number, scelto: boolean) {
    const senza = this.indiciOriginali.filter(i => i !== indice);
    this.indiciOriginali = scelto ? [...senza, indice] : senza;
  }

  rimuoviAllegato(i: number) { this.allegati = this.allegati.filter((_, k) => k !== i); }

  async allegaFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = Array.from(input.files ?? []);
    input.value = '';
    for (const f of file) {
      if (!this.entraNelLimite(f.size, f.name)) break;
      try {
        this.allegati = [...this.allegati, await this.leggi(f)];
      } catch {
        this.errore(this.i18n.t('pec.scrivi.errore.lettura', { nome: f.name }));
      }
    }
  }

  allegaDocumento() {
    const ref = this.dialog.open<PecDocumentoDialogComponent, unknown, PecDocumentoScelto>(PecDocumentoDialogComponent, { maxWidth: '92vw' });
    ref.afterClosed().subscribe(scelto => { if (scelto) void this.generaDocumento(scelto); });
  }

  private async generaDocumento(s: PecDocumentoScelto) {
    this.preparazione = true;
    try {
      const file = s.tipo === 'ddt' ? await this.print.fileDdt(s.id)
        : s.tipo === 'preventivo' ? await this.print.filePreventivo(s.id)
        : await this.print.fileFattura(s.id);
      if (this.entraNelLimite(file.size, file.name)) this.allegati = [...this.allegati, await this.leggi(file)];
    } catch {
      this.errore(this.i18n.t('pec.scrivi.errore.documento'));
    } finally {
      this.preparazione = false;
    }
  }

  private entraNelLimite(byte: number, nome: string): boolean {
    if (this.numeroAllegati + 1 > PEC_MAX_ALLEGATI) {
      this.errore(this.i18n.t('pec.scrivi.errore.troppiAllegati', { max: PEC_MAX_ALLEGATI }));
      return false;
    }
    if (this.byteTotali + byte > PEC_MAX_BYTES) {
      this.errore(this.i18n.t('pec.scrivi.errore.fileTroppoGrande', { nome, max: this.fmt(PEC_MAX_BYTES) }));
      return false;
    }
    return true;
  }

  private leggi(f: File): Promise<AllegatoLocale> {
    return new Promise((ok, ko) => {
      const r = new FileReader();
      r.onload = () => {
        const base64 = String(r.result).replace(/^data:[^,]*,/, '');
        ok({ nome: f.name, base64, byte: byteDaBase64(base64) });
      };
      r.onerror = () => ko(r.error);
      r.readAsDataURL(f);
    });
  }

  // ── invio ──────────────────────────────────────────────────────────────────

  invia() {
    if (this.lavoro || this.problema) return;
    if (!this.destinatari.a.length) { this.errore(this.i18n.t('pec.scrivi.errore.nessunDestinatario')); return; }
    if (!this.oggetto.trim()) { this.errore(this.i18n.t('pec.scrivi.errore.nessunOggetto')); return; }
    this.invio = true;
    this.ds.inviaPec(this.corpo()).subscribe({
      next: esito => { this.invio = false; this.ref.close(esito); },
      error: e => { this.invio = false; this.errore(e?.error?.error || this.i18n.t('pec.scrivi.errore.invio')); },
    });
  }

  async annulla() {
    const vuoto = !this.testo.trim() && !this.allegati.length && this.dati.modo === 'nuovo' && !this.oggetto.trim();
    if (vuoto || await this.confirm.ask({ message: this.i18n.t('pec.scrivi.scarta'), confirmText: this.i18n.t('pec.scrivi.scartaOk'), danger: true, icon: 'delete' })) {
      this.ref.close();
    }
  }

  private corpo(): PecInvio {
    const o = this.dati.originale;
    const rif = o && this.dati.cartella ? { cartella: this.dati.cartella, uid: o.uid } : undefined;
    const risposta = this.dati.modo === 'rispondi' || this.dati.modo === 'rispondiTutti';
    return {
      a: this.destinatari.a,
      cc: this.destinatari.cc,
      oggetto: this.oggetto.trim(),
      testo: this.testo,
      allegati: this.allegati.map(({ nome, base64 }) => ({ nome, base64 })),
      ...(risposta && rif ? { inRispostaA: rif } : {}),
      ...(this.dati.modo === 'inoltra' && rif && this.indiciOriginali.length
        ? { allegatiDa: { ...rif, indici: [...this.indiciOriginali].sort((x, y) => x - y) } }
        : {}),
    };
  }

  private errore(msg: string) {
    this.snack.open(msg, this.i18n.t('pec.azione.ok'), { duration: 5000, panelClass: 'snack-error' });
  }

  // ── precompilazione ────────────────────────────────────────────────────────

  private bozzaIniziale(): { a: string[]; cc: string[]; oggetto: string; testo: string } {
    const { modo, originale: o, indirizzo, bozza } = this.dati;
    if (!o || modo === 'nuovo') {
      return {
        a: senzaDoppioni(bozza?.a ?? []), cc: senzaDoppioni(bozza?.cc ?? []),
        oggetto: bozza?.oggetto ?? '', testo: bozza?.testo ?? '',
      };
    }
    const originale = this.dati.testoOriginale ?? o.testo ?? '';
    const quando = fmtDataOra(o.data, this.i18n.lang()) || '—';
    if (modo === 'inoltra') {
      const righe = [
        this.i18n.t('pec.scrivi.inoltrato'),
        `${this.i18n.t('pec.lettore.da')}: ${o.da}`,
        `${this.i18n.t('pec.lettore.data')}: ${quando}`,
        `${this.i18n.t('pec.lettore.oggetto')}: ${o.oggetto}`,
        `${this.i18n.t('pec.lettore.a')}: ${o.a.join(', ')}`,
        ...(o.cc.length ? [`${this.i18n.t('pec.lettore.cc')}: ${o.cc.join(', ')}`] : []),
      ];
      return { a: [], cc: [], oggetto: oggettoInoltro(o.oggetto), testo: `\n\n${righe.join('\n')}\n\n${citaTesto(originale)}\n` };
    }
    const dest = modo === 'rispondiTutti'
      ? destinatariRispondiTutti(o, indirizzo)
      : { a: senzaDoppioni([o.daIndirizzo || estraiIndirizzo(o.da)]), cc: [] };
    const intro = this.i18n.t('pec.scrivi.haScritto', { data: quando, da: o.da || o.daIndirizzo });
    return { ...dest, oggetto: oggettoRisposta(o.oggetto), testo: `\n\n${intro}\n${citaTesto(originale)}\n` };
  }
}
