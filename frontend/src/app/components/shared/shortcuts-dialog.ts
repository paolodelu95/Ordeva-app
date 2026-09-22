import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { I18nService } from '../../services/i18n.service';
import { isMac as isMacOS, tastoModificatore } from '../../utils/scorciatoie';
import { TPipe } from '../../pipes/t.pipe';

/** Cheat-sheet delle scorciatoie da tastiera. Si apre con "?". */
@Component({
  selector: 'app-shortcuts-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatButtonModule, MatIconModule, TPipe],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon"><mat-icon>keyboard</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ 'shortcutsDialog.title' | t }}</span>
        <span class="dialog-hero-sub">{{ 'shortcutsDialog.sub' | t }}</span>
      </div>
      <button mat-icon-button (click)="dialogRef.close()" [attr.aria-label]="'shared.docInfo.chiudi' | t"><mat-icon>close</mat-icon></button>
    </div>
    <div class="sh-body">
      @for (sez of sezioni; track sez.titolo) {
        <div class="sh-sezione">{{ sez.titolo }}</div>
        @for (s of sez.voci; track s.desc) {
          <div class="sh-row">
            <span class="sh-desc">{{ s.desc }}</span>
            <span class="sh-keys">
              @for (k of s.keys; track k) { <kbd>{{ k }}</kbd> }
            </span>
          </div>
        }
      }
      <p class="sh-note">{{ 'shortcutsDialog.notePart1' | t }} <kbd>?</kbd> {{ 'shortcutsDialog.notePart2' | t }}</p>
    </div>
  `,
  styles: [`
    :host { display:block; width:440px; max-width:100%; }
    // Colori dai token, non scritti a mano: in tema scuro gli esadecimali
    // lasciavano il testo grigio su fondo grigio.
    .sh-body { padding: 4px 22px 18px; }
    .sh-sezione { font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.04em;
                  color:var(--text-tertiary); margin:14px 0 2px; }
    .sh-sezione:first-of-type { margin-top:6px; }
    .sh-row { display:flex; align-items:center; justify-content:space-between; gap:16px;
              padding:7px 0; border-bottom:1px solid var(--border-subtle); }
    .sh-row:last-of-type { border-bottom:0; }
    .sh-desc { font-size:13px; color:var(--text-primary); }
    .sh-keys { display:flex; gap:5px; flex:none; }
    kbd { font-family:inherit; font-size:12px; font-weight:600; color:var(--text-secondary);
      background:var(--bg-subtle); border:1px solid var(--border); border-bottom-width:2px;
      border-radius:var(--radius-sm); padding:2px 8px; white-space:nowrap; }
    .sh-note { color:var(--text-tertiary); font-size:12px; margin:12px 0 0; }
  `]
})
export class ShortcutsDialogComponent {
  private i18n = inject(I18nService);
  readonly isMac = isMacOS();
  private readonly mod = tastoModificatore();

  /**
   * Le scorciatoie dei documenti esistono da sempre (vedi `risolviCodiceRiga`,
   * `focusNextCodice`, `onDialogKeydown` nei dialog di fattura, DDT, preventivo,
   * ordine, nota di credito e acquisto) ma non erano scritte da nessuna parte:
   * chi non le scopriva per caso tornava al mouse a ogni riga.
   */
  get sezioni(): { titolo: string; voci: { desc: string; keys: string[] }[] }[] {
    return [
      { titolo: this.i18n.t('shortcutsDialog.sezioneOvunque'), voci: this.scorciatoie },
      {
        titolo: this.i18n.t('shortcutsDialog.sezioneDocumento'),
        voci: [
          { desc: this.i18n.t('shortcutsDialog.rigaSuccessiva'), keys: [this.i18n.t('shortcutsDialog.invio')] },
          { desc: this.i18n.t('shortcutsDialog.cercaProdotto'), keys: ['F2'] },
          { desc: this.i18n.t('shortcutsDialog.muoversiRighe'), keys: ['↑', '↓'] },
          { desc: this.i18n.t('shortcutsDialog.eliminaRiga'), keys: ['⌫'] },
          { desc: this.i18n.t('shortcutsDialog.salvaDocumento'), keys: [this.mod, this.i18n.t('shortcutsDialog.invio')] },
        ],
      },
    ];
  }

  get scorciatoie(): { desc: string; keys: string[] }[] {
    return [
      { desc: this.i18n.t('shortcutsDialog.ricercaRapida'), keys: [this.mod, 'K'] },
      { desc: this.i18n.t('shortcutsDialog.nuovoElemento'), keys: [this.mod, 'N'] },
      { desc: this.i18n.t('shortcutsDialog.apriModifica'), keys: [this.i18n.t('shortcutsDialog.doppioClic')] },
      { desc: this.i18n.t('shortcutsDialog.mostraScorciatoie'), keys: ['?'] },
      { desc: this.i18n.t('shortcutsDialog.chiudiRicerca'), keys: ['Esc'] },
    ];
  }

  constructor(public dialogRef: MatDialogRef<ShortcutsDialogComponent>) {}
}
