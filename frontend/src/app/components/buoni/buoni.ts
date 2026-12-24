import { Component, Inject, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatTabsModule } from '@angular/material/tabs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatDialog, MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';
import { MatSortModule, Sort } from '@angular/material/sort';
import { EmptyStateComponent } from '../shared/empty-state';
import { EmailDialogComponent } from '../shared/email-dialog';
import { DataService } from '../../services/data.service';
import { PrintService } from '../../services/print.service';
import { ConfirmService } from '../shared/confirm-dialog';
import { Buono, BuonoStorico } from '../../models';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { ordinaPer } from '../../utils/ordina';

// ── Dialog emissione buono ───────────────────────────────────────────────────
@Component({
  selector: 'app-emetti-buono-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule, TPipe],
  template: `
    <mat-dialog-content style="width:560px;max-width:100%">
      <div class="dialog-hero">
        <div class="dialog-hero-icon"><mat-icon>card_giftcard</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ 'buoni.dialog.nuovo' | t }}</span>
          <span class="dialog-hero-sub">{{ 'buoni.dialog.sub' | t }}</span>
        </div>
      </div>
      <mat-form-field class="campo-principale" style="width:100%">
        <mat-label>{{ 'buoni.dialog.importo' | t }}</mat-label>
        <input matInput type="number" min="0.01" step="0.01" [(ngModel)]="b.importo" autocomplete="off">
        <span matTextSuffix>€</span>
      </mat-form-field>
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        <mat-form-field style="flex:1;min-width:200px">
          <mat-label>{{ 'buoni.dialog.clienteNome' | t }}</mat-label>
          <input matInput [(ngModel)]="b.clienteNome" autocomplete="off">
        </mat-form-field>
        <mat-form-field style="flex:1;min-width:200px">
          <mat-label>{{ 'buoni.dialog.clienteEmail' | t }}</mat-label>
          <input matInput type="email" [(ngModel)]="b.clienteEmail" autocomplete="off">
        </mat-form-field>
      </div>
      <mat-form-field style="width:100%">
        <mat-label>{{ 'buoni.dialog.note' | t }}</mat-label>
        <textarea matInput rows="2" [(ngModel)]="b.note"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="ref.close()">{{ 'fatture.dialog.annulla' | t }}</button>
      <button mat-flat-button color="primary" [disabled]="!(b.importo > 0)" (click)="salva()">{{ 'buoni.dialog.emetti' | t }}</button>
    </mat-dialog-actions>
  `,
})
export class EmettiBuonoDialogComponent {
  b: Buono;
  constructor(public ref: MatDialogRef<EmettiBuonoDialogComponent>, @Inject(MAT_DIALOG_DATA) data: Buono | null) {
    this.b = { importo: 0, clienteNome: '', clienteEmail: '', note: '', ...(data || {}) };
  }
  salva() { if (this.b.importo > 0) this.ref.close(this.b); }
}

// ── Pagina Buoni ──────────────────────────────────────────────────────────────
@Component({
  selector: 'app-buoni',
  standalone: true,
  imports: [CommonModule, FormsModule, MatTabsModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatSnackBarModule, MatSortModule, MatMenuModule,
    EmptyStateComponent, TPipe],
  template: `
    <div class="page">
      <div class="page-header">
        <h1 class="page-title">{{ 'buoni.title' | t }}</h1>
        <div class="header-actions">
          <button mat-flat-button color="primary" type="button" (click)="nuovo()"><mat-icon>card_giftcard</mat-icon> {{ 'buoni.nuovoBuono' | t }}</button>
        </div>
      </div>

      <mat-tab-group animationDuration="0">
        <mat-tab [label]="'buoni.tab.attivi' | t">
          <div class="card" style="margin-top:16px">
            @if (attivi.length) {
              <table class="bn-table">
                <thead><tr matSort (matSortChange)="sortAttivi = $event">
                  <th mat-sort-header="codice">{{ 'buoni.col.codice' | t }}</th>
                  <th class="r" mat-sort-header="importo">{{ 'buoni.col.importo' | t }}</th>
                  <th mat-sort-header="clienteNome">{{ 'buoni.col.cliente' | t }}</th>
                  <th mat-sort-header="dataEmissione">{{ 'buoni.col.dataEmissione' | t }}</th>
                  <th></th>
                </tr></thead>
                <tbody>
                  @for (b of attiviOrdinati; track b.id) {
                    <tr>
                      <td class="nowrap"><code>{{ b.codice }}</code>@if (b.origine === 'RESIDUO') { <span class="bn-badge">{{ 'buoni.residuo' | t }}</span> }</td>
                      <td class="r">{{ b.importo | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                      <td class="bn-muted cella-lunga" [title]="b.clienteNome || ''">{{ b.clienteNome || '—' }}</td>
                      <td class="bn-muted">{{ b.dataEmissione | date:'dd/MM/yy' }}</td>
                      <td class="r" style="white-space:nowrap">
                        <button mat-icon-button type="button" [matMenuTriggerFor]="menuBuono" [matMenuTriggerData]="{ b: b }"
                                [title]="'comune.azioni' | t">
                          <mat-icon>more_vert</mat-icon>
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <app-empty-state [letturaKo]="caricamentoKo" compact icon="card_giftcard" [title]="'buoni.nessunBuono' | t" [message]="'buoni.empty.msg' | t">
                <button mat-flat-button color="primary" type="button" (click)="nuovo()"><mat-icon>card_giftcard</mat-icon> {{ 'buoni.nuovoBuono' | t }}</button>
              </app-empty-state>
            }
          </div>
        </mat-tab>

        <mat-tab [label]="'buoni.tab.storico' | t">
          <div class="card" style="margin-top:16px">
            @if (storico.length) {
              <table class="bn-table">
                <thead><tr matSort (matSortChange)="sortStorico = $event">
                  <th mat-sort-header="codice">{{ 'buoni.col.codice' | t }}</th>
                  <th class="r" mat-sort-header="importo">{{ 'buoni.col.importo' | t }}</th>
                  <th mat-sort-header="clienteNome">{{ 'buoni.col.cliente' | t }}</th>
                  <th mat-sort-header="dataUtilizzo">{{ 'buoni.col.dataUtilizzo' | t }}</th>
                  <th mat-sort-header="esito">{{ 'buoni.col.esito' | t }}</th>
                </tr></thead>
                <tbody>
                  @for (s of storicoOrdinato; track s.id) {
                    <tr>
                      <td class="nowrap"><code>{{ s.codice }}</code></td>
                      <td class="r">{{ s.importo | currency:'EUR':'symbol':'1.2-2':'it' }}</td>
                      <td class="bn-muted cella-lunga" [title]="s.clienteNome || ''">{{ s.clienteNome || '—' }}</td>
                      <td class="bn-muted">{{ (s.dataUtilizzo || s.dataEmissione) | date:'dd/MM/yy' }}</td>
                      <td>{{ ('buoni.esito.' + s.esito) | t }}@if (s.buonoResiduoCodice) { <span class="bn-muted"> — {{ 'buoni.residuoGenerato' | t }} <code>{{ s.buonoResiduoCodice }}</code></span> }</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <app-empty-state [letturaKo]="caricamentoKo" compact icon="history" [title]="'buoni.nessunoStorico' | t" [message]="'buoni.emptyStorico.msg' | t"></app-empty-state>
            }
          </div>
        </mat-tab>
      </mat-tab-group>
    </div>
    <mat-menu #menuBuono="matMenu">
      <ng-template matMenuContent let-b="b">
        <button mat-menu-item type="button" (click)="stampa(b)"><mat-icon>print</mat-icon> {{ 'buoni.stampa' | t }}</button>
        <button mat-menu-item type="button" (click)="inviaEmail(b)"><mat-icon>email</mat-icon> {{ 'buoni.inviaEmail' | t }}</button>
        <button mat-menu-item type="button" (click)="annulla(b)"><mat-icon>delete</mat-icon> {{ 'buoni.annulla' | t }}</button>
      </ng-template>
    </mat-menu>
  `,
  styles: [`
    .bn-table { width:100%; border-collapse:collapse; font-size:13px; }
    .bn-table .r, th.r { text-align:right; }
    .bn-table code { font-size:12px; }
    .bn-muted { color:var(--text-tertiary); font-size:12px; }
    .bn-badge { font-size:11px; background:var(--bg-subtle); color:var(--text-secondary); border-radius:99px; padding:1px 7px; margin-left:6px; }
  `],
})
export class BuoniComponent implements OnInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  private i18n = inject(I18nService);
  attivi: Buono[] = [];
  storico: BuonoStorico[] = [];
  sortAttivi: Sort | null = null;
  sortStorico: Sort | null = null;

  get attiviOrdinati(): Buono[] { return ordinaPer(this.attivi, this.sortAttivi); }
  get storicoOrdinato(): BuonoStorico[] { return ordinaPer(this.storico, this.sortStorico); }

  constructor(
    private ds: DataService,
    private printSvc: PrintService,
    private dialog: MatDialog,
    private snack: MatSnackBar,
    private confirm: ConfirmService,
  ) {}

  ngOnInit() { this.load(); }

  load() {
    this.caricamentoKo = false;
    this.ds.getBuoni().subscribe({ next: b => this.attivi = b, error: () => this.caricamentoKo = true });
    this.ds.getBuoniStorico().subscribe({ next: s => this.storico = s, error: () => this.caricamentoKo = true });
  }

  nuovo() {
    this.dialog.open(EmettiBuonoDialogComponent, { data: null, autoFocus: false }).afterClosed().subscribe((res: Buono | undefined) => {
      if (!res) return;
      this.ds.emettiBuono(res).subscribe({
        next: nuovo => {
          this.load();
          this.snack.open(this.i18n.t('buoni.msg.emesso', { codice: nuovo.codice || '' }), '', { duration: 3000 });
          if (nuovo.id) this.printSvc.printBuono(nuovo.id);
        },
        error: e => this.snack.open(e.error?.error || this.i18n.t('buoni.msg.errore'), '', { duration: 3000 }),
      });
    });
  }

  stampa(b: Buono) { if (b.id) this.printSvc.printBuono(b.id); }

  inviaEmail(b: Buono) {
    const ref = this.dialog.open(EmailDialogComponent, {
      width: '560px', maxWidth: '95vw',
      data: {
        title: this.i18n.t('buoni.msg.inviaEmailTitle', { codice: b.codice || '' }),
        destinatario: b.clienteEmail || '',
        testo: '',
      },
    });
    ref.afterClosed().subscribe(async (result) => {
      if (!result || !b.id) return;
      try {
        const file = await this.printSvc.fileBuono(b.id);
        const base64 = await new Promise<string>((ok, ko) => {
          const lettore = new FileReader();
          lettore.onload = () => ok(String(lettore.result).split(',')[1] ?? '');
          lettore.onerror = () => ko(lettore.error);
          lettore.readAsDataURL(file);
        });
        this.ds.sendBuonoEmail(b.id, result.destinatario, base64, file.name, result.testo || undefined).subscribe({
          next: () => this.snack.open(this.i18n.t('buoni.msg.emailInviata'), '', { duration: 2000 }),
          error: e => this.snack.open(e.error?.error || this.i18n.t('buoni.msg.errore'), '', { duration: 4000 }),
        });
      } catch {
        this.snack.open(this.i18n.t('buoni.msg.errore'), '', { duration: 3000 });
      }
    });
  }

  async annulla(b: Buono) {
    if (!b.id) return;
    if (!await this.confirm.delete(this.i18n.t('buoni.msg.confermaAnnulla', { codice: b.codice || '' }))) return;
    this.ds.annullaBuono(b.id).subscribe({
      next: () => { this.load(); this.snack.open(this.i18n.t('buoni.msg.annullato'), '', { duration: 2000 }); },
      error: e => this.snack.open(e.error?.error || this.i18n.t('buoni.msg.errore'), '', { duration: 3000 }),
    });
  }
}
