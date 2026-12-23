import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TipoPagamento } from '../../models';
import { TPipe } from '../../pipes/t.pipe';
import { DataService } from '../../services/data.service';
import { isoOggi } from '../../utils/data-locale';
import { Scadenza, sommaScadenze } from '../../utils/scadenze';

export interface ScadenzarioItem extends Scadenza {
  id: number;
  tipo: 'fattura' | 'acquisto' | 'manuale';
  dataScadenza: string | null;
  dataEmissione: string;
  stato: string;
  email?: string | null;
  telefono?: string | null;
}

/** Registra l'incasso o il pagamento di una o più scadenze: quando e su quale conto. */
@Component({
  selector: 'app-saldo-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, TPipe],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-text"><span class="dialog-hero-title">{{ titolo | t }}</span></div>
    </div>
    <mat-dialog-content>
      <ul class="voci">
        @for (i of data.items; track i.tipo + i.id) {
          <li>
            <span class="chi">{{ i.controparte || '—' }}</span>
            <span class="num">{{ i.numero || ('scadenzario.manuale.badge' | t) }}</span>
            <b>{{ i.totale | currency:'EUR':'symbol':'1.2-2':'it' }}</b>
          </li>
        }
      </ul>
      @if (data.items.length > 1) {
        <p class="totale"><span>{{ 'scadenzario.dialog.totaleDaSaldare' | t }}</span><b>{{ totale | currency:'EUR':'symbol':'1.2-2':'it' }}</b></p>
      }
      <div class="campi">
        <mat-form-field>
          <mat-label>{{ 'scadenzario.dialog.dataPagamento' | t }}</mat-label>
          <input matInput type="date" required [(ngModel)]="dataPagamento">
        </mat-form-field>
        <mat-form-field>
          <mat-label>{{ 'scadenzario.dialog.conto' | t }}</mat-label>
          <mat-select [(ngModel)]="conto">
            <mat-option value="BANCA">{{ 'scadenzario.dialog.banca' | t }}</mat-option>
            <mat-option value="CASSA">{{ 'scadenzario.dialog.cassa' | t }}</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field class="largo">
          <mat-label>{{ 'scadenzario.dialog.tipoPagamento' | t }}</mat-label>
          <mat-select [(ngModel)]="tipoPagamentoId" (ngModelChange)="contoDelTipo()">
            <mat-option [value]="null">{{ 'scadenzario.dialog.nonSpecificato' | t }}</mat-option>
            @for (tp of tipi; track tp.id) { <mat-option [value]="tp.id">{{ tp.nome }}</mat-option> }
          </mat-select>
        </mat-form-field>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'fatture.dialog.annulla' | t }}</button>
      <button mat-flat-button [disabled]="!dataPagamento" (click)="conferma()">{{ titolo | t }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .voci { list-style: none; margin: 0; padding: 0; max-height: 40vh; overflow-y: auto; }
    .voci li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 16px; align-items: baseline; padding: 9px 0; border-bottom: 1px solid var(--border-subtle); font-size: 14px; color: var(--text-primary); }
    .chi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .num { font-size: 13px; color: var(--text-secondary); }
    b { font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
    .totale { display: flex; justify-content: space-between; align-items: baseline; margin: 12px 0 0; color: var(--text-primary); }
    .totale b { font-size: 20px; }
    .campi { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 20px; }
    .largo { grid-column: 1 / -1; }
  `],
})
export class SaldoDialogComponent implements OnInit {
  private readonly ds = inject(DataService);
  private readonly ref = inject(MatDialogRef<SaldoDialogComponent>);
  readonly data = inject<{ items: ScadenzarioItem[] }>(MAT_DIALOG_DATA);
  readonly titolo = this.data.items[0]?.direzione === 'USCITA' ? 'scadenzario.dialog.registraPagamento' : 'scadenzario.dialog.registraIncasso';
  readonly totale = sommaScadenze(this.data.items);

  tipi: TipoPagamento[] = [];
  dataPagamento = isoOggi();
  tipoPagamentoId: number | null = null;
  conto: 'BANCA' | 'CASSA' = 'BANCA';

  ngOnInit() {
    // Senza elenco si registra comunque: il tipo di pagamento è facoltativo.
    this.ds.getTipiPagamento().subscribe({ next: t => { this.tipi = t.filter(x => x.attivo); }, error: () => { this.tipi = []; } });
  }

  contoDelTipo() {
    const conto = this.tipi.find(t => t.id === this.tipoPagamentoId)?.conto;
    if (conto === 'BANCA' || conto === 'CASSA') this.conto = conto;
  }

  conferma() {
    if (this.dataPagamento) this.ref.close({ dataPagamento: this.dataPagamento, tipoPagamentoId: this.tipoPagamentoId, conto: this.conto });
  }
}
