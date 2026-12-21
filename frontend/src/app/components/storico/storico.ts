import { Component, OnInit, inject } from '@angular/core';
import { EmptyStateComponent } from '../shared/empty-state';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTableModule } from '@angular/material/table';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ApiService } from '../../services/api.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { ordinaPer } from '../../utils/ordina';
import { fmtDataOra } from '../../utils/format';

interface AuditEntry {
  id: number;
  entityType: string;
  entityId: number;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  payload: any;
  createdAt: string;
}

/** `IN_CORSO` → `in corso`, `dataEmissione` → `data emissione`. */
const leggibile = (v: unknown) => String(v).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const valore = (v: unknown) => v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);

@Component({
  selector: 'app-storico',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSelectModule, MatIconModule, MatButtonModule, MatTableModule, MatSortModule, MatTooltipModule, EmptyStateComponent, TPipe],
  template: `
    <div class="page">
      <div class="page-header">
        <h1 class="page-title">{{ 'storico.title' | t }}</h1>
        <button mat-icon-button type="button" (click)="load()" [attr.aria-label]="'storico.aggiorna' | t" [matTooltip]="'storico.aggiorna' | t"><mat-icon>refresh</mat-icon></button>
      </div>


      <div class="card">
        <div class="filter-bar">
          <mat-select [(ngModel)]="filtroEntity" (selectionChange)="applyFilter()" [placeholder]="'storico.tipoEntitaPlaceholder' | t">
            <mat-option [value]="null">{{ 'storico.tutti' | t }}</mat-option>
            @for (t of tipi; track t) { <mat-option [value]="t">{{ entitaLabel(t) }}</mat-option> }
          </mat-select>
          <mat-select [(ngModel)]="filtroAction" (selectionChange)="applyFilter()" [placeholder]="'storico.azionePlaceholder' | t">
            <mat-option [value]="null">{{ 'storico.tutte' | t }}</mat-option>
            <mat-option value="CREATE">{{ 'storico.azione.create' | t }}</mat-option>
            <mat-option value="UPDATE">{{ 'storico.azione.update' | t }}</mat-option>
            <mat-option value="DELETE">{{ 'storico.azione.delete' | t }}</mat-option>
          </mat-select>
        </div>

        @if (!filtered.length) {
          @if (caricamentoKo) {
            <app-empty-state error icon="cloud_off"
              [title]="'comune.erroreCaricamento.titolo' | t"
              [message]="'comune.erroreCaricamento.messaggio' | t" />
          } @else {
            <app-empty-state compact icon="history" [title]="'storico.nessunaModifica' | t" />
          }
        } @else {
          <table class="audit-table" matSort (matSortChange)="ordinamento = $event">
            <thead>
              <tr>
                <th mat-sort-header="createdAt">{{ 'storico.colQuando' | t }}</th>
                <th mat-sort-header="entityType">{{ 'storico.colEntita' | t }}</th>
                <th mat-sort-header="entityId">{{ 'storico.colId' | t }}</th>
                <th mat-sort-header="action">{{ 'storico.colAzione' | t }}</th>
                <th>{{ 'storico.colDettaglio' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (e of righe; track e.id) {
                <tr>
                  <td class="when">{{ formatDate(e.createdAt) }}</td>
                  <td><b>{{ entitaLabel(e.entityType) }}</b></td>
                  <td>#{{ e.entityId }}</td>
                  <td>
                    <span class="action-chip" [class]="'action-' + e.action.toLowerCase()">{{ azioneLabel(e.action) }}</span>
                  </td>
                  <td class="payload">{{ summarizePayload(e) }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      </div>
    </div>
  `,
  styles: [`
    .audit-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .audit-table th { background: var(--bg-surface-2); }
    .audit-table td { vertical-align: middle; }
    .when { white-space: nowrap; color: var(--text-secondary); font-size: 12px; }
    .payload { color: var(--text-secondary); font-size: 12px; max-width: 480px; word-break: break-word; }
    .action-chip { display: inline-block; padding: 1px 6px; border-radius: var(--radius-sm); font-size: 11px; font-weight: 700; }
    .action-create { background: var(--success-soft); color: var(--success-on); }
    .action-update, .action-trasferimento { background: var(--info-soft); color: var(--info-on); }
    .action-delete { background: var(--danger-soft); color: var(--danger-on); }
    @media (max-width: 600px) {
      .audit-table th, .audit-table td { padding: 8px 6px; }
      .payload { display: none; }
    }
  `]
})
export class StoricoComponent implements OnInit {
  private i18n = inject(I18nService);
  entries: AuditEntry[] = [];
  filtered: AuditEntry[] = [];
  filtroEntity: string | null = null;
  filtroAction: string | null = null;
  /** Colonna scelta cliccando l'intestazione; null = dal più recente, come arriva dal server. */
  ordinamento: Sort | null = null;
  get righe(): AuditEntry[] {
    return ordinaPer(this.filtered, this.ordinamento, (e, col) => (col === 'action' ? this.azioneLabel(e.action) : (e as any)[col]));
  }
  get tipi(): string[] { return [...new Set(this.entries.map(e => e.entityType))].sort(); }

  constructor(private api: ApiService) {}

  ngOnInit() { this.load(); }

  /** Una lettura fallita NON è un elenco vuoto (vedi app-empty-state error). */
  caricamentoKo = false;

  load() {
    this.api.get<AuditEntry[]>('audit/recent?limit=200').subscribe({
      next: rows => { this.caricamentoKo = false; this.entries = rows || []; this.applyFilter(); },
      error: () => { this.caricamentoKo = true; this.entries = []; this.filtered = []; }
    });
  }

  applyFilter() {
    let data = this.entries;
    if (this.filtroEntity) data = data.filter(e => e.entityType === this.filtroEntity);
    if (this.filtroAction) data = data.filter(e => e.action === this.filtroAction);
    this.filtered = data;
  }

  formatDate(iso: string): string {
    return fmtDataOra(iso, this.i18n.lang(), true);
  }

  azioneLabel(action: string): string {
    const key = `storico.azione.${action.toLowerCase()}`;
    const label = this.i18n.t(key);
    return label === key ? action : label;
  }

  /** Nome leggibile di ciò che è stato modificato; un tipo sconosciuto resta com'è. */
  entitaLabel(tipo: string): string {
    const key = `storico.entita.${tipo}`;
    const label = this.i18n.t(key);
    return label === key ? tipo : label;
  }

  summarizePayload(e: AuditEntry): string {
    const p = e.payload || {};
    const parts: string[] = [];
    if (p.numero) parts.push(`n. ${p.numero}`);
    if (p.stato) parts.push(`${this.i18n.t('storico.stato')} ${leggibile(p.stato)}`);
    if (p.before && p.after) {
      const changes: string[] = [];
      for (const k of Object.keys(p.after)) {
        if (p.before[k] !== p.after[k]) changes.push(`${leggibile(k)}: ${valore(p.before[k])} → ${valore(p.after[k])}`);
      }
      if (changes.length) parts.push(changes.join(', '));
    }
    if (!parts.length) return JSON.stringify(p);
    return parts.join(' · ');
  }
}
