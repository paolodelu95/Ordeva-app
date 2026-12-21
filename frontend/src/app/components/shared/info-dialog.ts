import { Component, Inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TPipe } from '../../pipes/t.pipe';

export interface InfoRow {
  label: string;
  value: string | number | null | undefined;
  mono?: boolean;
  chip?: string;
  chipColor?: string;
}

export interface InfoSection {
  title?: string;
  rows: InfoRow[];
}

export interface InfoDialogData {
  title: string;
  subtitle?: string;
  sections: InfoSection[];
}

@Component({
  selector: 'app-info-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatButtonModule, MatIconModule, TPipe],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon is-info"><mat-icon>info</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ data.title }}</span>
        @if (data.subtitle) { <span class="dialog-hero-sub">{{ data.subtitle }}</span> }
      </div>
    </div>
    <mat-dialog-content style="min-width:340px;max-width:480px">
      @for (section of data.sections; track $index) {
        @if (section.title) {
          <div class="section-title">{{ section.title }}</div>
        }
        @for (row of section.rows; track row.label) {
          @if (row.value !== null && row.value !== undefined && row.value !== '') {
            <div class="info-row">
              <div class="info-label">{{ row.label }}</div>
              <div class="info-value" [class.mono]="row.mono">
                {{ row.value }}
                @if (row.chip) {
                  <span class="chip" [style.background]="row.chipColor || 'var(--primary-soft-hover)'" [style.color]="row.chipColor ? '#fff' : '#0b5066'">{{ row.chip }}</span>
                }
              </div>
            </div>
          }
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'shared.docInfo.chiudi' | t }}</button>
    </mat-dialog-actions>`,
  styles: [`
    .section-title {
      font-size: 11px; font-weight: 700; text-transform: uppercase;
      letter-spacing: 0.6px; color: var(--text-tertiary); margin: 16px 0 6px;
    }
    .section-title:first-child { margin-top: 4px; }
    .info-row {
      display: flex; gap: 12px; padding: 5px 0;
      border-bottom: 1px solid var(--border-subtle);
      align-items: baseline;
    }
    .info-row:last-child { border-bottom: none; }
    .info-label {
      font-size: 12px; color: var(--text-tertiary); font-weight: 500;
      min-width: 130px; flex-shrink: 0;
    }
    .info-value {
      font-size: 13px; color: var(--text-primary); word-break: break-word;
    }
    .info-value.mono { font-family: monospace; font-size: 12px; }
    .chip {
      font-size: 10px; font-weight: 700; padding: 1px 6px;
      border-radius: 99px; margin-left: 6px; vertical-align: middle;
    }
  `]
})
export class InfoDialogComponent {
  constructor(@Inject(MAT_DIALOG_DATA) public data: InfoDialogData) {}
}
