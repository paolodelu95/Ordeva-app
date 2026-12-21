import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Observable } from 'rxjs';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';

export type PecTipoDocumento = 'fattura' | 'ddt' | 'preventivo';

/** Esito della scelta: il chiamante genera il PDF con PrintService. */
export interface PecDocumentoScelto {
  tipo: PecTipoDocumento;
  id: number;
}

interface VoceDocumento {
  id: number;
  numero: string;
  dataEmissione: string;
  clienteNome?: string;
}

const MAX_VOCI = 50;

/** Sceglie una fattura, un DDT o un preventivo di Ordeva da allegare alla PEC. */
@Component({
  selector: 'app-pec-documento-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule,
    MatFormFieldModule, MatIconModule, MatInputModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent,
  ],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon"><mat-icon>description</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ 'pec.documento.titolo' | t }}</span>
        <span class="dialog-hero-sub">{{ 'pec.documento.sub' | t }}</span>
      </div>
    </div>
    <mat-dialog-content class="doc-content">
      <div class="doc-barra">
        <mat-button-toggle-group [value]="tipo" (change)="cambiaTipo($event.value)" hideSingleSelectionIndicator
                                 [attr.aria-label]="'pec.documento.tipo' | t">
          <mat-button-toggle value="fattura">{{ 'pec.documento.fattura' | t }}</mat-button-toggle>
          <mat-button-toggle value="ddt">{{ 'pec.documento.ddt' | t }}</mat-button-toggle>
          <mat-button-toggle value="preventivo">{{ 'pec.documento.preventivo' | t }}</mat-button-toggle>
        </mat-button-toggle-group>
        <mat-form-field appearance="outline" class="doc-cerca" subscriptSizing="dynamic">
          <mat-icon matPrefix>search</mat-icon>
          <input matInput [(ngModel)]="cerca" [placeholder]="'pec.documento.cerca' | t" [attr.aria-label]="'pec.documento.cerca' | t">
        </mat-form-field>
      </div>
      @if (caricamento) {
        <app-loading-skeleton [rows]="5" />
      } @else if (errore) {
        <app-empty-state compact icon="cloud_off" [title]="'pec.documento.errore' | t" [message]="errore" />
      } @else if (!filtrate.length) {
        <app-empty-state compact icon="search_off" [title]="'pec.documento.nessuno' | t" />
      } @else {
        <ul class="doc-lista">
          @for (v of filtrate; track v.id) {
            <li>
              <button type="button" class="doc-voce" (click)="scegli(v)">
                <span class="doc-num">{{ v.numero }}</span>
                <span class="doc-cli">{{ v.clienteNome || '—' }}</span>
                <span class="doc-data">{{ v.dataEmissione | date:'dd/MM/yyyy' }}</span>
              </button>
            </li>
          }
        </ul>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'pec.azione.annulla' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .doc-content { width: min(560px, 88vw); }
    .doc-barra { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 8px; }
    .doc-cerca { flex: 1 1 200px; }
    .doc-lista { list-style: none; margin: 0; padding: 0; max-height: 46vh; overflow-y: auto; }
    .doc-voce {
      display: grid; grid-template-columns: 110px 1fr 88px; gap: 12px; align-items: center; width: 100%;
      padding: 10px 12px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--text-primary);
      font: inherit; font-size: 13px; text-align: left; cursor: pointer;
      transition: background-color 150ms ease, box-shadow 150ms ease;
    }
    .doc-voce:hover { background: var(--primary-soft); }
    .doc-voce:focus-visible { outline: none; box-shadow: var(--shadow-focus); }
    .doc-num { font-weight: 700; font-variant-numeric: tabular-nums; }
    .doc-cli { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); }
    .doc-data { color: var(--text-tertiary); font-variant-numeric: tabular-nums; text-align: right; }
    @media (prefers-reduced-motion: reduce) { .doc-voce { transition: none; } }
  `],
})
export class PecDocumentoDialogComponent implements OnInit {
  private ds = inject(DataService);
  private ref = inject(MatDialogRef<PecDocumentoDialogComponent, PecDocumentoScelto>);
  readonly i18n = inject(I18nService);

  tipo: PecTipoDocumento = 'fattura';
  cerca = '';
  caricamento = true;
  errore = '';
  private voci: VoceDocumento[] = [];

  ngOnInit() { this.carica(); }

  get filtrate(): VoceDocumento[] {
    const q = this.cerca.trim().toLowerCase();
    const trovate = q
      ? this.voci.filter(v => `${v.numero} ${v.clienteNome ?? ''}`.toLowerCase().includes(q))
      : this.voci;
    return trovate.slice(0, MAX_VOCI);
  }

  cambiaTipo(t: PecTipoDocumento) {
    if (t === this.tipo) return;
    this.tipo = t;
    this.carica();
  }

  scegli(v: VoceDocumento) { this.ref.close({ tipo: this.tipo, id: v.id }); }

  private sorgente(): Observable<VoceDocumento[]> {
    if (this.tipo === 'ddt') return this.ds.getDdt() as Observable<VoceDocumento[]>;
    if (this.tipo === 'preventivo') return this.ds.getPreventivi() as Observable<VoceDocumento[]>;
    return this.ds.getFatture() as Observable<VoceDocumento[]>;
  }

  private carica() {
    this.caricamento = true;
    this.errore = '';
    this.sorgente().subscribe({
      next: elenco => {
        this.voci = [...(elenco || [])]
          .filter(v => v.id != null)
          .sort((x, y) => String(y.dataEmissione).localeCompare(String(x.dataEmissione)));
        this.caricamento = false;
      },
      error: e => {
        this.voci = [];
        this.errore = e?.error?.error || this.i18n.t('pec.documento.errore');
        this.caricamento = false;
      },
    });
  }
}
