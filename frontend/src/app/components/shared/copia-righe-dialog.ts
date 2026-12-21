import { Component, Inject, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { DataService } from '../../services/data.service';
import { ConfirmService } from './confirm-dialog';
import { RigaDocumento } from '../../models';
import { docRigaTotale } from '../../utils/doc-calc';
import { Observable } from 'rxjs';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';

export interface CopiaRigheDialogData {
  clienteId?: number | null;
  clienteNome?: string | null;
  fornitoreId?: number | null;
  fornitoreNome?: string | null;
  /** Righe del documento in modifica: se presenti, abilita "Salva come kit". */
  righeCorrenti?: RigaDocumento[];
}

const TIPI_DOC = [
  { tipo: 'fatture',      labelKey: 'shared.copiaRighe.tipo.fatture',     entity: 'clienteId'   as const },
  { tipo: 'ddt',          labelKey: 'shared.copiaRighe.tipo.ddt',         entity: 'clienteId'   as const },
  { tipo: 'preventivi',   labelKey: 'shared.copiaRighe.tipo.preventivi',  entity: 'clienteId'   as const },
  { tipo: 'ordini',       labelKey: 'shared.copiaRighe.tipo.ordini',      entity: 'any'         as const },
  { tipo: 'note-credito', labelKey: 'shared.copiaRighe.tipo.noteCredito', entity: 'clienteId'   as const },
  { tipo: 'acquisti',     labelKey: 'shared.copiaRighe.tipo.acquisti',    entity: 'fornitoreId' as const },
] as const;

interface DocItem {
  id: number;
  label: string;
  entityId?: number | null;
  entityNome?: string;
}

@Component({
  selector: 'app-copia-righe-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatInputModule, MatFormFieldModule, MatCheckboxModule, MatProgressSpinnerModule, TPipe, TnPipe,
  ],
  template: `
    @if (step === 1) {
      <div mat-dialog-title class="dialog-hero">
        <div class="dialog-hero-icon"><mat-icon>content_copy</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ 'shared.copiaRighe.title' | t }}</span>
          <span class="dialog-hero-sub">{{ 'shared.copiaRighe.sub' | t }}</span>
        </div>
      </div>
      <mat-dialog-content style="width:640px;min-height:400px;padding:16px 24px 8px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px">
          @for (t of tipiDoc; track t.tipo) {
            <button type="button" class="tipo-chip"
                    [class.tipo-chip--active]="selectedTipo === t.tipo"
                    (click)="changeTipo(t.tipo)">
              {{ t.labelKey | t }}
            </button>
          }
          <button type="button" class="tipo-chip"
                  [class.tipo-chip--active]="selectedTipo === 'kit'"
                  (click)="changeTipo('kit')">
            <mat-icon style="font-size:15px;width:15px;height:15px;vertical-align:-3px">widgets</mat-icon> {{ 'shared.copiaRighe.tipo.kit' | t }}
          </button>
        </div>

        @if (selectedTipo === 'kit' && (data.righeCorrenti?.length || 0) > 0) {
          <button mat-stroked-button type="button" (click)="salvaComeKit()" style="margin-bottom:12px">
            <mat-icon>bookmark_add</mat-icon> {{ 'shared.copiaRighe.salvaKit' | t }}
          </button>
        }

        <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;flex-wrap:wrap">
          @if (entityIdForTipo != null) {
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;color:var(--text-secondary);white-space:nowrap">
              <mat-checkbox [(ngModel)]="soloStessoSoggetto" (change)="filterDocs()"></mat-checkbox>
              {{ i18n.t('shared.copiaRighe.soloStessoSoggetto', { soggetto: soggetto || i18n.t('shared.copiaRighe.stessoSoggettoDefault') }) }}
            </label>
          }
          <div style="flex:1;min-width:180px">
            <mat-form-field style="width:100%" appearance="outline">
              <mat-label>{{ 'shared.copiaRighe.cercaDocumento' | t }}</mat-label>
              <input matInput type="search" [(ngModel)]="cerca" (ngModelChange)="filterDocs()" autocomplete="off">
              <mat-icon matSuffix>search</mat-icon>
            </mat-form-field>
          </div>
        </div>

        @if (loading) {
          <div style="text-align:center;padding:48px 0">
            <mat-spinner diameter="36" style="margin:0 auto"></mat-spinner>
          </div>
        } @else if (!filteredDocs.length) {
          <p style="text-align:center;color:var(--text-tertiary);padding:40px 0;margin:0">
            {{ 'shared.copiaRighe.nessunDocumento' | t }}
          </p>
        } @else {
          <div class="doc-list">
            @for (doc of filteredDocs; track doc.id) {
              <div class="doc-row" (click)="selectDoc(doc)">
                <div style="flex:1;min-width:0">
                  <div class="doc-label">{{ doc.label }}</div>
                  @if (doc.entityNome) {
                    <div class="doc-entity">{{ doc.entityNome }}</div>
                  }
                </div>
                @if (selectedTipo === 'kit') {
                  <button mat-icon-button type="button" (click)="eliminaKit($event, doc.id)" [title]="'shared.copiaRighe.eliminaKit' | t">
                    <mat-icon style="color:var(--danger-on)">delete</mat-icon>
                  </button>
                }
                <mat-icon style="color:#cbd5e1;flex-shrink:0">chevron_right</mat-icon>
              </div>
            }
          </div>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end" style="padding:8px 24px 16px">
        <button mat-button (click)="dialogRef.close()">{{ 'shared.copiaRighe.annulla' | t }}</button>
      </mat-dialog-actions>
    }

    @if (step === 2) {
      <div mat-dialog-title class="dialog-hero">
        <button mat-icon-button type="button" (click)="tornaSelezione()" [title]="'shared.copiaRighe.title' | t">
          <mat-icon>arrow_back</mat-icon>
        </button>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ selectedDoc?.label }}</span>
          @if (selectedDoc?.entityNome) {
            <span class="dialog-hero-sub">{{ selectedDoc?.entityNome }}</span>
          }
        </div>
      </div>
      <mat-dialog-content style="width:640px;min-height:300px;padding:16px 24px 8px">
        @if (loadingRighe) {
          <div style="text-align:center;padding:48px 0">
            <mat-spinner diameter="36" style="margin:0 auto"></mat-spinner>
          </div>
        } @else if (!docRighe.length) {
          <p style="text-align:center;color:var(--text-tertiary);padding:40px 0;margin:0">{{ 'shared.copiaRighe.nessunaRiga' | t }}</p>
        } @else {
          <table class="righe-table">
            <thead>
              <tr>
                <th style="width:40px;padding:8px 4px">
                  <mat-checkbox
                    [checked]="tuttiSelezionati"
                    [indeterminate]="!tuttiSelezionati && qualcunoSelezionato"
                    (change)="toggleTutti()">
                  </mat-checkbox>
                </th>
                <th>{{ 'shared.copiaRighe.colCodiceDescrizione' | t }}</th>
                <th style="text-align:right;white-space:nowrap">{{ 'shared.copiaRighe.colQta' | t }}</th>
                <th style="text-align:right">{{ 'shared.copiaRighe.colPrezzo' | t }}</th>
                <th style="text-align:right">{{ 'shared.copiaRighe.colTotale' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (r of docRighe; track $index) {
                <tr class="riga-row"
                    [class.riga-row--selected]="selectedRighe[$index]"
                    (click)="selectedRighe[$index] = !selectedRighe[$index]">
                  <td style="padding:6px 4px">
                    <mat-checkbox
                      [checked]="selectedRighe[$index]"
                      (change)="selectedRighe[$index] = $event.checked"
                      (click)="$event.stopPropagation()">
                    </mat-checkbox>
                  </td>
                  <td style="padding:6px 4px">
                    @if (r.codiceProdotto) {
                      <div style="font-size:11px;color:var(--text-tertiary);margin-bottom:1px">{{ r.codiceProdotto }}</div>
                    }
                    {{ r.descrizione }}
                  </td>
                  <td style="text-align:right;padding:6px 4px;white-space:nowrap">
                    {{ r.quantita }} {{ r.unitaMisura }}
                  </td>
                  <td style="text-align:right;padding:6px 4px;white-space:nowrap">
                    {{ r.prezzo | currency:'EUR':'symbol':'1.2-2':'it' }}
                  </td>
                  <td style="text-align:right;padding:6px 4px;white-space:nowrap;font-weight:600">
                    {{ rigaTotale(r) | currency:'EUR':'symbol':'1.2-2':'it' }}
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end" style="padding:8px 24px 16px">
        <span style="flex:1;font-size:13px;color:var(--text-tertiary)">
          {{ countSelezionate | tn:'shared.copiaRighe.rigaSelezionata' }}
        </span>
        <button mat-button (click)="dialogRef.close()">{{ 'shared.copiaRighe.annulla' | t }}</button>
        <button mat-flat-button color="primary"
                [disabled]="!qualcunoSelezionato"
                (click)="conferma()">
          <mat-icon>content_copy</mat-icon>
          {{ countSelezionate | tn:'shared.copiaRighe.copiaRiga' }}
        </button>
      </mat-dialog-actions>
    }
  `,
  styles: [`
    .tipo-chip {
      border: 1px solid var(--border);
      border-radius: 99px;
      padding: 4px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      background: var(--bg-surface-2);
      color: var(--text-secondary);
      transition: background .15s, color .15s;
    }
    .tipo-chip:hover { background: #e0f2fe; color: #0369a1; border-color: #bae6fd; }
    .tipo-chip--active { background: #0ea5e9; color: #fff; border-color: #0ea5e9; }

    .doc-list { display: flex; flex-direction: column; gap: 4px; max-height: 320px; overflow-y: auto; }
    .doc-row {
      display: flex; align-items: center; gap: 8px;
      padding: 10px 12px; border-radius: 8px; cursor: pointer;
      border: 1px solid var(--border-subtle); background: var(--bg-surface-2);
      transition: background .12s;
    }
    .doc-row:hover { background: #f0f9ff; border-color: #bae6fd; }
    .doc-label { font-size: 13px; font-weight: 600; color: var(--text-primary); }
    .doc-entity { font-size: 11px; color: var(--text-tertiary); margin-top: 1px; }

    .righe-table { width: 100%; border-collapse: collapse; }
    .righe-table th {
      background: var(--bg-surface-2); padding: 8px 4px;
      font-size: 11px; font-weight: 700; text-align: left;
      border-bottom: 2px solid var(--border); color: var(--text-secondary);
      text-transform: uppercase; letter-spacing: .4px;
    }
    .riga-row { cursor: pointer; transition: background .1s; }
    .riga-row:hover { background: var(--bg-surface-2); }
    .riga-row--selected { background: #f0f9ff; }
    .riga-row td { border-bottom: 1px solid var(--border-subtle); font-size: 13px; }
    .riga-row--selected td { border-bottom-color: #e0f2fe; }
  `]
})
export class CopiaRigheDialogComponent implements OnInit {
  i18n = inject(I18nService);
  step = 1;
  readonly tipiDoc = TIPI_DOC;

  selectedTipo: string = TIPI_DOC[0].tipo;
  soloStessoSoggetto = true;
  cerca = '';

  loading = false;
  documenti: DocItem[] = [];
  filteredDocs: DocItem[] = [];

  selectedDoc: DocItem | null = null;
  loadingRighe = false;
  docRighe: RigaDocumento[] = [];
  selectedRighe: boolean[] = [];
  /** Righe dei kit caricati (id kit → righe), per non doverle rifetchare. */
  private kitMap: Record<number, RigaDocumento[]> = {};

  constructor(
    private ds: DataService,
    private confirm: ConfirmService,
    public dialogRef: MatDialogRef<CopiaRigheDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: CopiaRigheDialogData
  ) {}

  ngOnInit() {
    this.loadDocumenti();
  }

  get soggetto(): string {
    return this.data.clienteNome ?? this.data.fornitoreNome ?? '';
  }

  get entityIdForTipo(): number | null | undefined {
    const def = TIPI_DOC.find(t => t.tipo === this.selectedTipo);
    if (!def) return undefined;
    if (def.entity === 'fornitoreId') return this.data.fornitoreId ?? undefined;
    if (def.entity === 'clienteId') return this.data.clienteId ?? undefined;
    return (this.data.clienteId ?? this.data.fornitoreId) ?? undefined;
  }

  changeTipo(tipo: string) {
    this.selectedTipo = tipo;
    this.cerca = '';
    this.loadDocumenti();
  }

  loadDocumenti() {
    this.loading = true;
    this.documenti = [];
    this.filteredDocs = [];

    if (this.selectedTipo === 'kit') {
      this.kitMap = {};
      this.ds.getKit().subscribe({
        next: kits => {
          this.documenti = kits.map(k => ({ id: k.id, label: k.nome, entityId: null, entityNome: '' }));
          for (const k of kits) this.kitMap[k.id] = (k.righe ?? []) as RigaDocumento[];
          this.filterDocs();
          this.loading = false;
        },
        error: () => { this.loading = false; }
      });
      return;
    }

    let obs$: Observable<any[]>;
    switch (this.selectedTipo) {
      case 'fatture':      obs$ = this.ds.getFatture(); break;
      case 'ddt':          obs$ = this.ds.getDdt(); break;
      case 'ordini':       obs$ = this.ds.getOrdini(); break;
      case 'preventivi':   obs$ = this.ds.getPreventivi(); break;
      case 'note-credito': obs$ = this.ds.getNoteCredito(); break;
      case 'acquisti':     obs$ = this.ds.getAcquisti(); break;
      default: this.loading = false; return;
    }

    obs$.subscribe({
      next: docs => {
        this.documenti = docs.map((d: any) => ({
          id: d.id,
          label: `N. ${d.numero} — ${this.fmtData(d.dataEmissione ?? d.dataOrdine)}`,
          entityId: d.clienteId ?? d.fornitoreId ?? null,
          entityNome: d.clienteNome ?? d.fornitoreNome ?? '',
        }));
        this.filterDocs();
        this.loading = false;
      },
      error: () => { this.loading = false; }
    });
  }

  filterDocs() {
    const entityId = this.entityIdForTipo;
    let list = [...this.documenti];

    if (this.soloStessoSoggetto && entityId != null) {
      list = list.filter(d => d.entityId === entityId);
    }

    if (this.cerca.trim()) {
      const q = this.cerca.toLowerCase();
      list = list.filter(d =>
        d.label.toLowerCase().includes(q) ||
        (d.entityNome ?? '').toLowerCase().includes(q)
      );
    }

    this.filteredDocs = list;
  }

  selectDoc(doc: DocItem) {
    this.selectedDoc = doc;
    this.step = 2;
    this.loadRighe(doc.id);
  }

  tornaSelezione() {
    this.step = 1;
    this.selectedDoc = null;
    this.docRighe = [];
    this.selectedRighe = [];
  }

  loadRighe(id: number) {
    this.loadingRighe = true;
    this.docRighe = [];
    this.selectedRighe = [];

    if (this.selectedTipo === 'kit') {
      this.docRighe = (this.kitMap[id] ?? []).filter((r: RigaDocumento) => r.tipo !== 'NOTA');
      this.selectedRighe = new Array(this.docRighe.length).fill(true);
      this.loadingRighe = false;
      return;
    }

    let obs$: Observable<any>;
    switch (this.selectedTipo) {
      case 'fatture':      obs$ = this.ds.getFatturaById(id); break;
      case 'ddt':          obs$ = this.ds.getDdtById(id); break;
      case 'ordini':       obs$ = this.ds.getOrdineById(id); break;
      case 'preventivi':   obs$ = this.ds.getPreventivoById(id); break;
      case 'note-credito': obs$ = this.ds.getNotaCreditoById(id); break;
      case 'acquisti':     obs$ = this.ds.getAcquistoById(id); break;
      default: this.loadingRighe = false; return;
    }

    obs$.subscribe({
      next: (doc: any) => {
        this.docRighe = (doc.righe ?? []).filter((r: RigaDocumento) => r.tipo !== 'NOTA');
        this.selectedRighe = new Array(this.docRighe.length).fill(true);
        this.loadingRighe = false;
      },
      error: () => { this.loadingRighe = false; }
    });
  }

  get tuttiSelezionati() { return this.selectedRighe.length > 0 && this.selectedRighe.every(v => v); }
  get qualcunoSelezionato() { return this.selectedRighe.some(v => v); }
  get countSelezionate() { return this.selectedRighe.filter(v => v).length; }

  toggleTutti() {
    const val = !this.tuttiSelezionati;
    this.selectedRighe = this.selectedRighe.map(() => val);
  }

  conferma() {
    const righe = this.docRighe
      .filter((_, i) => this.selectedRighe[i])
      .map(r => ({ ...r, id: undefined }));
    this.dialogRef.close(righe);
  }

  /** Salva le righe del documento in modifica come nuovo kit riutilizzabile. */
  async salvaComeKit() {
    const righe = (this.data.righeCorrenti ?? [])
      .filter(r => (r.descrizione?.trim() || (r as any).prodottoId))
      .map(r => ({ ...r, id: undefined }));
    if (!righe.length) return;
    const nome = ((await this.confirm.prompt(this.i18n.t('shared.copiaRighe.promptNomeKit'))) || '').trim();
    if (!nome) return;
    this.ds.creaKit(nome, righe).subscribe({
      next: () => { if (this.selectedTipo === 'kit') this.loadDocumenti(); },
      error: () => {}
    });
  }

  eliminaKit(ev: Event, id: number) {
    ev.stopPropagation();
    this.ds.eliminaKit(id).subscribe({ next: () => this.loadDocumenti(), error: () => {} });
  }

  rigaTotale(r: RigaDocumento): number {
    return docRigaTotale(r, true);
  }

  fmtData(d: string): string {
    if (!d) return '';
    const p = d.split('T')[0].split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
  }
}
