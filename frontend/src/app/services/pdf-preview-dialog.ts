import { Component, Inject, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import jsPDF from 'jspdf';
import { DesktopService } from './desktop.service';
import { I18nService } from './i18n.service';
import { environment } from '../../environments/environment';

@Component({
  selector: 'app-pdf-preview',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatButtonModule, MatIconModule, MatSnackBarModule],
  styles: [`
    .pdf-frame-wrap { height: 76vh; }
    .pdf-frame { width: 100%; height: 100%; border: none; }
    .pdf-bozza-chip {
      display: inline-flex; align-items: center; gap: 4px;
      margin-left: 8px; padding: 2px 8px; border-radius: 999px;
      font-size: 11px; font-weight: 700; letter-spacing: 0.03em;
      background: var(--warning-soft); color: var(--warning-on);
      vertical-align: middle;
    }
    .pdf-footer {
      display: flex; justify-content: flex-end; gap: 8px;
      padding: 12px 20px; border-top: 1px solid var(--border-subtle);
    }
  `],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon"><mat-icon>picture_as_pdf</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">
          {{ data.filename }}
          @if (data.isBozza) {
            <span class="pdf-bozza-chip">{{ i18n.t('stampa.anteprima.bozza') }}</span>
          }
        </span>
        <span class="dialog-hero-sub">{{ i18n.t(data.isBozza ? 'stampa.anteprima.subBozza' : 'stampa.anteprima.titolo') }}</span>
      </div>
      <button mat-icon-button type="button" mat-dialog-close [attr.aria-label]="i18n.t('comune.chiudi')"><mat-icon>close</mat-icon></button>
    </div>
    <div class="pdf-frame-wrap">
      <iframe [src]="safeUrl" class="pdf-frame" [title]="i18n.t('stampa.anteprima.titolo')"></iframe>
    </div>
    <div class="pdf-footer">
      <button mat-button type="button" mat-dialog-close>{{ i18n.t('stampa.anteprima.chiudi') }}</button>
      <button mat-stroked-button type="button" (click)="save()">
        <mat-icon>download</mat-icon> {{ i18n.t('stampa.anteprima.salvaPdf') }}
      </button>
      <button mat-flat-button color="primary" type="button" [disabled]="stampando" (click)="stampa()">
        <mat-icon>print</mat-icon> {{ i18n.t('stampa.anteprima.stampa') }}
      </button>
    </div>
  `
})
export class PdfPreviewDialogComponent {
  safeUrl: SafeResourceUrl;
  i18n = inject(I18nService);
  private readonly desktop = inject(DesktopService);
  private readonly http = inject(HttpClient);
  private readonly snack = inject(MatSnackBar);
  stampando = false;

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: { pdf: jsPDF; filename: string; isBozza?: boolean },
    sanitizer: DomSanitizer
  ) {
    this.safeUrl = sanitizer.bypassSecurityTrustResourceUrl(data.pdf.output('bloburl') as unknown as string);
  }

  save() { this.data.pdf.save(this.data.filename); }

  /**
   * Porta al dialogo di stampa del sistema.
   *
   * Nell'app desktop il PDF viene scritto in un file temporaneo e aperto con il
   * lettore predefinito, da cui si stampa. Sembra un giro lungo, ma è l'unico
   * che funziona ovunque: su Windows la WebView mostra il PDF con la sua barra
   * degli strumenti (e il pulsante di stampa), mentre su macOS quella barra non
   * c'è e dall'anteprima non si arriva in nessun modo alla stampa.
   */
  async stampa() {
    if (this.stampando) return;
    this.stampando = true;
    try {
      if (this.desktop.isDesktop) {
        const contenuto = (this.data.pdf.output('datauristring') as string).split(',')[1] ?? '';
        const r = await firstValueFrom(
          this.http.post<{ path: string }>(`${environment.apiUrl}/sistema/file-temporaneo`, {
            nome: this.data.filename,
            contenuto,
          }),
        );
        await this.desktop.openPath(r.path);
      } else {
        // Nel browser il visualizzatore integrato sa stampare da sé.
        const iframe = document.querySelector('app-pdf-preview iframe') as HTMLIFrameElement | null;
        iframe?.contentWindow?.focus();
        iframe?.contentWindow?.print();
      }
    } catch {
      this.snack.open(this.i18n.t('stampa.anteprima.erroreStampa'), '', { duration: 4000 });
    } finally {
      this.stampando = false;
    }
  }
}
