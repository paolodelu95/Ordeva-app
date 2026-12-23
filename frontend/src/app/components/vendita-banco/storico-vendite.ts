import { AfterViewInit, Component, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DataService } from '../../services/data.service';
import { PrintService } from '../../services/print.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { VenditaBanco } from '../../models';
import { ConfirmService } from '../shared/confirm-dialog';
import { DocInfoDialogComponent, DocInfoData } from '../shared/doc-info-dialog';

/** Le vendite già fatte: si riaprono, si ristampano o si annullano. */
@Component({
  selector: 'app-storico-vendite',
  standalone: true,
  imports: [CommonModule, MatTableModule, MatSortModule, MatButtonModule, MatIconModule, MatMenuModule, TPipe],
  template: `
    <table mat-table [dataSource]="dsStorico" matSort matSortActive="data" matSortDirection="desc"
           matSortDisableClear class="mat-mdc-table">

      <ng-container matColumnDef="data">
        <th mat-header-cell *matHeaderCellDef mat-sort-header>{{ 'venditaBanco.data' | t }}</th>
        <td mat-cell *matCellDef="let v">{{ fd(v.data) }}</td>
      </ng-container>

      <ng-container matColumnDef="numero">
        <th mat-header-cell *matHeaderCellDef mat-sort-header>{{ 'venditaBanco.col.numero' | t }}</th>
        <td mat-cell *matCellDef="let v"><b>{{ v.numero }}</b></td>
      </ng-container>

      <ng-container matColumnDef="cliente">
        <th mat-header-cell *matHeaderCellDef>{{ 'venditaBanco.col.cliente' | t }}</th>
        <td mat-cell *matCellDef="let v" class="cella-lunga" [title]="v.clienteNome || ''">{{ v.clienteNome || ('venditaBanco.alBanco' | t) }}</td>
      </ng-container>

      <ng-container matColumnDef="metodo">
        <th mat-header-cell *matHeaderCellDef>{{ 'venditaBanco.col.pagamento' | t }}</th>
        <td mat-cell *matCellDef="let v">{{ v.metodoPagamento }}</td>
      </ng-container>

      <ng-container matColumnDef="totale">
        <th mat-header-cell *matHeaderCellDef mat-sort-header style="text-align:right">{{ 'venditaBanco.totale' | t }}</th>
        <td mat-cell *matCellDef="let v" style="text-align:right">
          <b>{{ (v.totale ?? 0) | currency:'EUR':'symbol':'1.2-2':'it' }}</b>
        </td>
      </ng-container>

      <ng-container matColumnDef="azioni">
        <th mat-header-cell *matHeaderCellDef></th>
        <td mat-cell *matCellDef="let v" class="table-actions">
          <button mat-icon-button type="button" [title]="'venditaBanco.azioni' | t" [matMenuTriggerFor]="menuVbAz"><mat-icon>more_vert</mat-icon></button>
          <mat-menu #menuVbAz="matMenu">
            <button mat-menu-item type="button" (click)="info(v)"><mat-icon class="icon-info">info_outline</mat-icon> {{ 'venditaBanco.scheda' | t }}</button>
            <button mat-menu-item type="button" (click)="stampa(v)"><mat-icon class="icon-muted">print</mat-icon> {{ 'venditaBanco.stampa' | t }}</button>
            <button mat-menu-item type="button" (click)="elimina(v)">
              <mat-icon class="icon-danger">delete</mat-icon> {{ 'venditaBanco.elimina' | t }}
            </button>
          </mat-menu>
        </td>
      </ng-container>

      <tr mat-header-row *matHeaderRowDef="colStorico"></tr>
      <tr mat-row *matRowDef="let row; columns: colStorico;"></tr>
      <tr class="mat-row" *matNoDataRow>
        <td class="mat-cell" [colSpan]="colStorico.length" style="padding:32px;color:var(--text-muted);text-align:center">
          {{ 'venditaBanco.nessunaVendita' | t }}
        </td>
      </tr>
    </table>
  `,
  styles: `:host { display: block; } table { width: 100%; }`,
})
export class StoricoVenditeComponent implements OnInit, AfterViewInit {
  readonly i18n = inject(I18nService);
  private ds = inject(DataService);
  private printSvc = inject(PrintService);
  private snack = inject(MatSnackBar);
  private dialog = inject(MatDialog);
  private confirm = inject(ConfirmService);

  dsStorico = new MatTableDataSource<VenditaBanco>([]);
  colStorico = ['data', 'numero', 'cliente', 'metodo', 'totale', 'azioni'];
  @ViewChild(MatSort) sort!: MatSort;

  ngOnInit() { this.carica(); }

  ngAfterViewInit() {
    this.dsStorico.sort = this.sort;
    this.dsStorico.sortingDataAccessor = (v, col) =>
      col === 'totale' ? v.totale ?? 0 : col === 'numero' ? v.numero : v.data;
  }

  private carica() {
    this.ds.getVenditeBanco().subscribe({
      next: v => { this.dsStorico.data = v; },
      error: e => this.snack.open(e?.error?.error || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }),
    });
  }

  stampa(v: VenditaBanco) { this.printSvc.printDocumentale(v.id!); }

  info(v: VenditaBanco) {
    this.ds.getVenditaBancoPrint(v.id!).subscribe(doc => {
      const righe = doc.righe ?? [];
      const imponibile = righe.reduce((s: number, r: any) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100), 0);
      const ivaT = righe.reduce((s: number, r: any) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100) * r.iva / 100, 0);
      this.dialog.open(DocInfoDialogComponent, {
        data: {
          tipo: this.i18n.t('venditaBanco.docTipo'), sottotitolo: this.i18n.t('venditaBanco.pagamentoInfo', { metodo: v.metodoPagamento ?? 'CONTANTI' }),
          numero: doc.numero, data: doc.data, stato: doc.stato ?? 'EMESSA',
          controparte: doc.clienteNome || undefined,
          totale: imponibile + ivaT, imponibile, righe,
          note: doc.note,
        } as DocInfoData,
        width: '720px', maxWidth: '98vw', maxHeight: '92vh',
      });
    });
  }

  async elimina(v: VenditaBanco) {
    if (!await this.confirm.delete(this.i18n.t('venditaBanco.msg.confermaElimina', { numero: v.numero }))) return;
    this.ds.deleteVenditaBanco(v.id!).subscribe({
      next: () => {
        this.carica();
        this.snack.open(this.i18n.t('venditaBanco.msg.eliminata'), '', { duration: 2000 });
      },
      error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }),
    });
  }

  fd(s: string): string {
    if (!s) return '—';
    const p = s.substring(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
  }
}
