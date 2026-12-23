import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { FilePecRicevuto, RicezionePec } from '../../models';
import { DataService } from '../../services/data.service';
import { ApiService } from '../../services/api.service';
import { AcquistoRegistraDialogComponent } from '../acquisti/acquisto-registra-dialog';
import { markSdiSeen } from '../../utils/sdi-letture';
import { NotificationService } from '../../services/notifications.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { fmtImporto } from '../../utils/format';

interface Ricevuta {
  id: number;
  numero: string;
  dataEmissione: string;
  fornitoreNome: string;
  stato: string;
  numRighe: number;
  totale: number;
  importoPagato: number;
  pagato: boolean;
  caricatoMagazzino: boolean;
  origine?: string;
}

@Component({
  selector: 'app-sdi-passive',
  standalone: true,
  imports: [
    CommonModule, RouterLink, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, MatProgressBarModule,
    MatSnackBarModule, MatDialogModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent,
  ],
  template: `
    <div class="page">
      <div class="page-header">
        <h1 class="page-title">{{ 'sdiPassive.title' | t }}</h1>
        <div class="header-actions">
          <button mat-stroked-button type="button" [disabled]="importazione" (click)="xmlInput.click()">
            <mat-icon>upload_file</mat-icon> {{ 'sdiPassive.importaXml' | t }}
          </button>
          @if (pec?.attiva) {
            <button mat-flat-button type="button" (click)="controllaPec()" [disabled]="pecControllo">
              <mat-icon>sync</mat-icon> {{ 'sdiPassive.pec.controllaOra' | t }}
            </button>
          }
          <input #xmlInput type="file" multiple accept=".xml,.p7m,text/xml,application/xml,application/pkcs7-mime" hidden (change)="importaXml($event)">
        </div>
      </div>

      @if (pec) {
        <p class="arrivo">
          {{ pec.attiva ? statoPec : ('sdiPassive.pec.spenta' | t) }}
          <a routerLink="/impostazioni" [queryParams]="{ sezione: 'sdi' }">{{ (pec.attiva ? 'sdiPassive.pec.impostazioni' : 'sdiPassive.pec.attivala') | t }}</a>
        </p>
      }
      @if (pecControllo || importazione) { <mat-progress-bar mode="indeterminate"></mat-progress-bar> }

      <!-- Visibili anche a ricezione spenta: l'avviso in dashboard porta qui. -->
      @if (fileErrore.length) {
        <div class="pec-errori">
          <div class="pec-errori-titolo"><mat-icon>error_outline</mat-icon> {{ i18n.t('sdiPassive.pec.erroriTitolo', { n: fileErrore.length }) }}</div>
          @for (f of fileErrore; track f.id) {
            <div class="pec-errore">
              <div class="testo">
                <span class="nome">{{ f.nomeFile }}</span>
                <span class="motivo">{{ f.errore }}</span>
              </div>
              <button mat-icon-button type="button" (click)="scaricaOriginale(f)" [matTooltip]="'sdiPassive.pec.scaricaOriginale' | t" [attr.aria-label]="'sdiPassive.pec.scaricaOriginale' | t"><mat-icon>download</mat-icon></button>
              <button mat-stroked-button type="button" (click)="riprova(f)">{{ 'sdiPassive.pec.riprova' | t }}</button>
              <button mat-button type="button" (click)="ignora(f)" [matTooltip]="'sdiPassive.pec.ignoraTip' | t">{{ 'sdiPassive.pec.ignora' | t }}</button>
            </div>
          }
        </div>
      }

      <!-- ── Fatture passive ricevute ─────────────────────────────────────── -->
      <div class="card">
        <div class="lista-toolbar">
          <span class="conteggio">{{ i18n.t('sdiPassive.fattureRicevute', { n: ricevute.length }) }}</span>
          <button mat-icon-button type="button" (click)="load()" [attr.aria-label]="'sdiPassive.aggiorna' | t" [matTooltip]="'sdiPassive.aggiorna' | t"><mat-icon>refresh</mat-icon></button>
        </div>

        @if (loading) {
          <app-loading-skeleton />
        } @else if (!ricevute.length) {
          <app-empty-state [letturaKo]="caricamentoKo" compact icon="inbox"
            [title]="'sdiPassive.nessunaFatturaPassiva' | t"
            [message]="'sdiPassive.empty.message' | t" />
        } @else {
          <div class="tbl-scroll">
          <table>
            <thead>
              <tr>
                <th class="c-num">{{ 'sdiPassive.col.numero' | t }}</th>
                <th class="c-data">{{ 'sdiPassive.col.data' | t }}</th>
                <th>{{ 'sdiPassive.col.fornitore' | t }}</th>
                <th class="c-righe hide-tablet">{{ 'sdiPassive.col.righe' | t }}</th>
                <th class="c-imp">{{ 'sdiPassive.col.importo' | t }}</th>
                <th class="c-stato">{{ 'sdiPassive.col.stato' | t }}</th>
                <th class="c-az"></th>
              </tr>
            </thead>
            <tbody>
              @for (r of ricevute; track r.id) {
                <tr>
                  <td class="c-num"><b>{{ r.numero }}</b>@if (r.origine === 'PEC') { <span class="origine" [matTooltip]="'sdiPassive.pec.titolo' | t">PEC</span> }</td>
                  <td class="c-data">{{ r.dataEmissione | date:'dd/MM/yyyy' }}</td>
                  <td class="c-forn" [title]="r.fornitoreNome || ''">{{ r.fornitoreNome }}</td>
                  <td class="c-righe hide-tablet">{{ r.numRighe || '—' }}</td>
                  <td class="c-imp">{{ r.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                  <!-- Le due cose che dicono se la fattura è "lavorata":
                       merce caricata a magazzino e pagamento registrato. -->
                  <td class="c-stato">
                    <span class="mini" [class.on]="r.caricatoMagazzino">{{ (r.caricatoMagazzino ? 'sdiPassive.aMagazzino' : 'sdiPassive.nonCaricata') | t }}</span>
                    <span class="mini" [class.on]="r.pagato" [class.attesa]="!r.pagato">{{ (r.pagato ? 'sdiPassive.pagata' : 'sdiPassive.daPagare') | t }}</span>
                  </td>
                  <td class="c-az">
                    @if (!(r.pagato && r.caricatoMagazzino)) {
                      <button mat-button type="button" class="registra" (click)="registra(r)" [matTooltip]="'sdiPassive.registraTooltip' | t">{{ 'sdiPassive.registra' | t }}</button>
                    }
                    <button mat-icon-button type="button" [matMenuTriggerFor]="m"
                            [attr.aria-label]="i18n.t('sdiPassive.azioniPerFattura', { numero: r.numero || r.id })" [title]="'sdiPassive.azioni' | t"><mat-icon>more_vert</mat-icon></button>
                    <mat-menu #m="matMenu">
                      <button mat-menu-item type="button" (click)="vaiAcquisto()"><mat-icon>open_in_new</mat-icon> {{ 'sdiPassive.apriInAcquisti' | t }}</button>
                    </mat-menu>
                  </td>
                </tr>
              }
            </tbody>
          </table>
          </div>
        }
      </div>
    </div>
  `,
  styles: [`
    .header-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .arrivo { margin: 0 0 14px; font-size: 14px; color: var(--text-secondary); }
    .arrivo a { margin-left: 6px; font-weight: 600; color: var(--primary); }
    mat-progress-bar { margin-bottom: 12px; }
    .pec-errori { margin-bottom: 14px; padding: 8px 12px; border-radius: var(--radius-sm); background: var(--danger-soft); color: var(--danger-on); }
    .pec-errori-titolo { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; margin-bottom: 4px; }
    .pec-errore { display: flex; align-items: center; gap: 8px; font-size: 12px; min-width: 0; }
    .pec-errore .testo { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; column-gap: 8px; }
    .pec-errore .nome { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
    .pec-errore .motivo { min-width: 0; overflow-wrap: anywhere; }
    .pec-errore button { flex: 0 0 auto; }
    .origine { margin-left: 6px; font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px; background: var(--bg-subtle); color: var(--text-secondary); vertical-align: middle; }
    /* Intestazione dell'elenco: conteggio e aggiorna, alta quanto una barra filtri. */
    .lista-toolbar { display: flex; align-items: center; justify-content: space-between; height: 32px; margin-bottom: 4px; }
    .conteggio { font-size: 12px; font-weight: 600; color: var(--text-secondary); }

    /* Stessa tabella delle altre liste: righe da 34 px, numeri a destra. */
    .tbl-scroll { overflow-x: auto; }
    /* Colonne fisse ~700px: senza minimo il fornitore restava largo 4px. */
    table { table-layout: fixed; min-width: 860px; }
    th.c-num, td.c-num { width: 108px; }
    th.c-data, td.c-data { width: 96px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    td.c-forn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    th.c-righe, td.c-righe { width: 62px; text-align: right; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    th.c-imp, td.c-imp { width: 132px; text-align: right; white-space: nowrap; font-weight: 600; font-variant-numeric: tabular-nums; }
    th.c-stato, td.c-stato { width: 220px; white-space: nowrap; }
    .mini + .mini { margin-left: 12px; }
    @media (max-width: 1023.98px) {
      table { min-width: 680px; }
      th.c-stato, td.c-stato { width: 118px; white-space: normal; }
      .mini + .mini { margin-left: 0; }
    }
    th.c-az, td.c-az { width: 132px; text-align: right; white-space: nowrap; padding-right: 2px; }
    td.c-az button { vertical-align: middle; }
    .registra { height: 30px !important; min-width: 0 !important; padding: 0 10px !important; font-size: 13px !important; }

    /* Punto + testo: verde quando la cosa è fatta, ambra quando resta da fare. */
    .mini { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; color: var(--text-tertiary); }
    .mini::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .mini.on { color: var(--success-on); }
    .mini.attesa { color: var(--warning-on); }
  `]
})
export class SdiPassiveComponent implements OnInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  private notifSvc = inject(NotificationService);
  i18n = inject(I18nService);
  loading = true;
  ricevute: Ricevuta[] = [];

  pec: RicezionePec | null = null;
  pecControllo = false;
  importazione = false;
  fileErrore: FilePecRicevuto[] = [];

  constructor(
    private ds: DataService,
    private api: ApiService,
    private dialog: MatDialog,
    private snack: MatSnackBar,
    private router: Router,
  ) {}

  ngOnInit() { this.load(); this.caricaPec(); }

  private applicaPec(r: RicezionePec) {
    this.pec = r;
    if (r.errori > 0) {
      this.ds.getFilePecRicevuti('ERRORE').subscribe({ next: f => this.fileErrore = f || [], error: () => this.fileErrore = [] });
    } else {
      this.fileErrore = [];
    }
  }

  /** "Ultimo controllo: … · Importate N · già presenti M" (data salvata in UTC). */
  get statoPec(): string {
    if (!this.pec) return '';
    const u = this.pec.ultimoControllo;
    const d = u ? new Date(u.replace(' ', 'T') + 'Z') : null;
    const quando = d && !isNaN(d.getTime())
      ? d.toLocaleString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : this.i18n.t('sdiPassive.pec.mai');
    return `${this.i18n.t('sdiPassive.pec.ultimoControllo', { quando })}. ${this.i18n.t('sdiPassive.pec.riepilogo', { importate: this.pec.importate, doppioni: this.pec.doppioni })}.`;
  }

  caricaPec() {
    this.ds.getRicezionePec().subscribe({ next: r => this.applicaPec(r), error: () => this.pec = null });
  }

  private errore(e: any, chiave: string) {
    this.snack.open(e?.error?.error || this.i18n.t(chiave), this.i18n.t('sdiPassive.msg.ok'), { duration: 5000, panelClass: 'snack-error' });
  }

  controllaPec() {
    this.pecControllo = true;
    this.ds.controllaEsitiPec().subscribe({
      next: r => {
        this.pecControllo = false;
        if (r.inCorso) {
          this.snack.open(this.i18n.t('sdiPassive.pec.inCorso'), this.i18n.t('sdiPassive.msg.ok'), { duration: 4500 });
          return;
        }
        const n = r.ricevute?.importate?.length ?? 0;
        const msg = n > 0 ? this.i18n.t('sdiPassive.pec.esitoControllo', { n }) : this.i18n.t('sdiPassive.pec.nessunaNuova');
        this.snack.open(r.altriDaLeggere ? `${msg}. ${this.i18n.t('sdiPassive.pec.altri')}` : msg, this.i18n.t('sdiPassive.msg.ok'), { duration: 4500, panelClass: 'snack-ok' });
        if (n > 0) this.load();
        this.caricaPec();
      },
      error: e => { this.pecControllo = false; this.errore(e, 'sdiPassive.pec.erroreControllo'); },
    });
  }

  riprova(f: FilePecRicevuto) {
    this.ds.riprovaFilePec(f.id).subscribe({
      next: () => {
        this.snack.open(this.i18n.t('sdiPassive.pec.riprovaOk'), this.i18n.t('sdiPassive.msg.ok'), { duration: 3500, panelClass: 'snack-ok' });
        this.load();
        this.caricaPec();
        this.notifSvc.refresh();
      },
      error: e => { this.errore(e, 'sdiPassive.msg.xmlNonValido'); this.caricaPec(); },
    });
  }

  /** File che non si importerà mai: smette di essere segnalato in dashboard. */
  ignora(f: FilePecRicevuto) {
    this.ds.ignoraFilePec(f.id).subscribe({
      next: () => {
        this.snack.open(this.i18n.t('sdiPassive.pec.ignorato'), this.i18n.t('sdiPassive.msg.ok'), { duration: 3500, panelClass: 'snack-ok' });
        this.caricaPec();
        this.notifSvc.refresh();
      },
      error: e => { this.errore(e, 'sdiPassive.pec.ignoraErrore'); this.caricaPec(); },
    });
  }

  scaricaOriginale(f: FilePecRicevuto) {
    this.ds.scaricaFilePec(f.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = f.nomeFile;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => this.errore(e, 'sdiPassive.pec.erroreControllo'),
    });
  }

  load() {
    this.loading = true;
    this.caricamentoKo = false;
    this.ds.getSdiRicevute().subscribe({
      next: r => {
        this.ricevute = r || [];
        this.loading = false;
        // Visitando questa pagina le fatture passive correnti diventano "lette":
        // azzera la pillola "non lette" in dashboard finché non ne arrivano di nuove.
        markSdiSeen(this.ricevute.map(x => x.id));
        // Le fatture arrivate dalla PEC risultano viste: spegne avviso e pallino.
        // Solo fino all'ultima in elenco: una arrivata intanto resta "nuova".
        const finoAId = this.ricevute.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0);
        this.ds.segnaPecViste(finoAId).subscribe({
          next: r => { if (r.viste > 0) this.notifSvc.refresh(); },
          error: () => { /* resteranno segnalate: nessun danno */ },
        });
      },
      error: () => { this.ricevute = []; this.loading = false; this.caricamentoKo = true; },
    });
  }

  /** Uno o più XML scelti a mano, in fila: un errore non ferma gli altri. */
  async importaXml(event: Event) {
    const campo = event.target as HTMLInputElement;
    const file = Array.from(campo.files ?? []);
    campo.value = '';
    if (!file.length) return;
    this.importazione = true;
    const fatte: { numero: string; righe: number; ragSoc: string }[] = [];
    const falliti: string[] = [];
    for (const f of file) {
      try { fatte.push(await this.importaUno(f)); }
      catch (e: any) { falliti.push(`${f.name}: ${e?.error?.error || this.i18n.t('sdiPassive.msg.xmlNonValido')}`); }
    }
    this.importazione = false;
    if (fatte.length) this.load();
    const testo = [
      fatte.length === 1 ? this.i18n.t('sdiPassive.msg.importataFattura', fatte[0]) : fatte.length ? this.i18n.t('sdiPassive.msg.importateFatture', { n: fatte.length }) : '',
      ...falliti,
    ].filter(Boolean).join('. ');
    this.snack.open(testo, this.i18n.t('sdiPassive.msg.ok'), { duration: falliti.length ? 9000 : 4500, panelClass: falliti.length ? 'snack-error' : 'snack-ok' });
  }

  private async importaUno(f: File): Promise<{ numero: string; righe: number; ragSoc: string }> {
    // Un .p7m è binario: si manda in base64 (data URL senza intestazione).
    const firmato = f.name.toLowerCase().endsWith('.p7m');
    const contenuto = firmato ? (await this.comeDataUrl(f)).replace(/^data:[^,]*,/, '') : await f.text();
    if (!firmato && !contenuto.trimStart().startsWith('<')) throw new Error('non è un XML');
    return firstValueFrom(this.ds.sdiImportXml(contenuto, f.name));
  }

  private comeDataUrl(f: File): Promise<string> {
    return new Promise((risolvi, rifiuta) => {
      const r = new FileReader();
      r.onload = () => risolvi(String(r.result));
      r.onerror = () => rifiuta(r.error);
      r.readAsDataURL(f);
    });
  }

  registra(r: Ricevuta) {
    const ref = this.dialog.open(AcquistoRegistraDialogComponent, {
      data: { acquistoId: r.id, api: this.api, fornitoreNome: r.fornitoreNome },
      maxWidth: '92vw',
    });
    ref.afterClosed().subscribe(result => {
      if (!result?.registered) return;
      const parts: string[] = [];
      if (result.arrivo) parts.push(this.i18n.t('sdiPassive.msg.arrivoMerce', { numero: result.arrivo.numero }));
      if (result.pagamento) parts.push(this.i18n.t('sdiPassive.msg.pagamentoImporto', { importo: fmtImporto(result.pagamento.importo, this.i18n.lang()) }));
      this.snack.open(this.i18n.t('sdiPassive.msg.registrato', { parts: parts.join(' + ') || this.i18n.t('sdiPassive.msg.nessunaOperazione') }), this.i18n.t('sdiPassive.msg.ok'), { duration: 4500, panelClass: 'snack-ok' });
      this.load();
    });
  }

  vaiAcquisto() { this.router.navigate(['/acquisti']); }
}
