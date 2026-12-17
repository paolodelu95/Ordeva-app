import { Component, Inject, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { I18nService } from '../../services/i18n.service';
import { DataService } from '../../services/data.service';
import { DesktopService } from '../../services/desktop.service';
import { EmailTemplatePreset, EmailTemplateTipo, getEmailTemplatePresets, renderEmailTemplate } from '../../utils/email-template';
import { openWhatsApp } from '../../utils/whatsapp';
import { TPipe } from '../../pipes/t.pipe';

export interface EmailDialogData {
  title?: string;
  subtitle?: string;
  destinatario: string;
  testo: string;
  /** Tipo documento per precompilare automaticamente il template personalizzato. */
  tipo?: EmailTemplateTipo;
  /** Variabili per la sostituzione dei segnaposto {{...}}. */
  vars?: Record<string, string | number | null | undefined>;
  /** Telefono/cellulare controparte per l'invio rapido su WhatsApp. */
  telefono?: string;
}

export interface EmailDialogResult {
  destinatario: string;
  testo: string;
}

@Component({
  selector: 'app-email-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule,
    MatFormFieldModule, MatInputModule, MatButtonModule, MatIconModule, MatTooltipModule, TPipe,
  ],
  template: `
    <mat-dialog-content style="min-width:420px;max-width:580px">
      <div class="dialog-hero">
        <div class="dialog-hero-icon is-info"><mat-icon>mail</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ data.title || ('shared.email.titleDefault' | t) }}</span>
          <span class="dialog-hero-sub">{{ data.subtitle || ('shared.email.sub' | t) }}</span>
        </div>
      </div>

      <div class="form-row" style="margin-top:8px">
        <mat-form-field style="flex:1.4" appearance="outline">
          <mat-label>{{ 'shared.email.destinatario' | t }}</mat-label>
          <input matInput type="email" [(ngModel)]="destinatario" [placeholder]="'shared.email.destinatarioPh' | t" required>
        </mat-form-field>
        <mat-form-field style="flex:1" appearance="outline">
          <mat-label>{{ 'shared.email.whatsappTelefono' | t }}</mat-label>
          <input matInput type="tel" [(ngModel)]="telefono" placeholder="+39 333 ...">
          <mat-icon matSuffix>chat</mat-icon>
        </mat-form-field>
      </div>

      @if (presets.length) {
        <div class="tpl-tone-strip">
          <span class="tpl-tone-lbl">{{ 'impostazioni.email.esempiPronti' | t }}</span>
          <button type="button" class="tpl-tone-chip" [class.is-active]="activePresetId === 'salvato'" (click)="applySavedTemplate()">
            <mat-icon>bookmark_border</mat-icon> {{ 'impostazioni.email.preset.salvato' | t }}
          </button>
          @for (p of presets; track p.id) {
            <button type="button" class="tpl-tone-chip" [class.is-active]="activePresetId === p.id" (click)="applyPreset(p)">
              <mat-icon>{{ p.icon }}</mat-icon> {{ p.labelKey | t }}
            </button>
          }
        </div>
      }

      @if (oggettoPreview) {
        <div class="tpl-subject-bar">
          <span class="tpl-subj-lbl">{{ 'impostazioni.email.oggetto' | t }}:</span>
          <span class="tpl-subj-val">{{ oggettoPreview }}</span>
        </div>
      }

      <mat-form-field style="width:100%" appearance="outline">
        <mat-label>{{ 'shared.email.testo' | t }}</mat-label>
        <textarea matInput [(ngModel)]="testo" rows="7"
          [placeholder]="'shared.email.testoPh' | t"></textarea>
        <mat-hint>{{ 'shared.email.hint' | t }}</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button type="button" class="wa-btn" (click)="sendWhatsApp()"
              [disabled]="!testo.trim()"
              [matTooltip]="'shared.email.whatsappTooltip' | t">
        <mat-icon>chat</mat-icon> WhatsApp
      </button>
      <span style="flex:1"></span>
      <button mat-button mat-dialog-close>{{ 'shared.email.annulla' | t }}</button>
      <button mat-flat-button color="primary" (click)="send()" [disabled]="!isValid()">
        <mat-icon>send</mat-icon> {{ 'shared.email.invia' | t }}
      </button>
    </mat-dialog-actions>`,
  styles: [`
    .tpl-tone-strip {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
      margin-bottom: 10px;
    }
    .tpl-tone-lbl {
      font-size: 11px; font-weight: 700; text-transform: uppercase;
      letter-spacing: 0.04em; color: var(--text-tertiary);
    }
    .tpl-tone-chip {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 10px; border-radius: var(--radius-full);
      border: 1px solid var(--border); background: var(--bg-surface);
      color: var(--text-secondary); font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
    .tpl-tone-chip mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .tpl-tone-chip:hover { border-color: var(--primary); color: var(--primary); }
    .tpl-tone-chip.is-active {
      background: var(--primary); border-color: var(--primary); color: var(--primary-on);
    }
    .tpl-subject-bar {
      display: flex; align-items: baseline; gap: 6px;
      padding: 6px 10px; margin-bottom: 10px;
      border-radius: var(--radius-sm); background: var(--bg-subtle);
      border: 1px solid var(--border-subtle); font-size: 12px;
    }
    .tpl-subj-lbl { font-weight: 700; color: var(--text-tertiary); text-transform: uppercase; font-size: 11px; }
    .tpl-subj-val { color: var(--text-primary); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wa-btn {
      color: var(--success-on) !important;
      border-color: color-mix(in srgb, var(--success) 45%, var(--border)) !important;
      background: var(--success-soft) !important;
    }
  `],
})
export class EmailDialogComponent implements OnInit {
  i18n = inject(I18nService);
  private ds = inject(DataService);
  private desktop = inject(DesktopService);
  destinatario = '';
  telefono = '';
  testo = '';
  oggettoPreview = '';
  presets: EmailTemplatePreset[] = [];
  activePresetId: string = 'salvato';
  private savedOggetto = '';
  private savedTesto = '';

  constructor(
    public dialogRef: MatDialogRef<EmailDialogComponent, EmailDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: EmailDialogData,
  ) {
    this.destinatario = data.destinatario || '';
    this.telefono = data.telefono || '';
    this.testo = data.testo || '';
    this.savedTesto = this.testo;
    if (data.tipo) {
      this.presets = getEmailTemplatePresets(data.tipo);
    }
  }

  ngOnInit() {
    if (!this.data.tipo) return;
    this.ds.getEmailTemplates().subscribe({
      next: list => {
        const tpl = list.find(t => t.tipo === this.data.tipo);
        if (!tpl) return;
        const vars = this.data.vars || {};
        this.oggettoPreview = renderEmailTemplate(tpl.oggetto, vars);
        this.savedOggetto = this.oggettoPreview;
        if (tpl.personalizzato || !this.testo.trim()) {
          this.testo = renderEmailTemplate(tpl.corpo, vars);
        }
        this.savedTesto = this.testo;
        this.activePresetId = 'salvato';
      },
      error: () => {},
    });
  }

  applySavedTemplate() {
    this.activePresetId = 'salvato';
    this.oggettoPreview = this.savedOggetto;
    this.testo = this.savedTesto;
  }

  applyPreset(p: EmailTemplatePreset) {
    const vars = this.data.vars || {};
    this.activePresetId = p.id;
    this.oggettoPreview = renderEmailTemplate(p.oggetto, vars);
    this.testo = renderEmailTemplate(p.corpo, vars);
  }

  isValid(): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.destinatario.trim());
  }

  sendWhatsApp() {
    if (!this.testo.trim()) return;
    void openWhatsApp(this.desktop, this.telefono, this.testo);
  }

  send() {
    if (!this.isValid()) return;
    this.dialogRef.close({ destinatario: this.destinatario.trim(), testo: this.testo });
  }
}
