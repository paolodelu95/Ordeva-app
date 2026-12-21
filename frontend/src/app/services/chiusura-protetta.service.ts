import { Injectable, inject } from '@angular/core';
import { hasModifierKey } from '@angular/cdk/keycodes';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { filter, merge } from 'rxjs';
import { ConfirmService } from '../components/shared/confirm-dialog';
import { I18nService } from './i18n.service';

/**
 * Esc e il clic fuori dalla finestra chiudevano subito anche una fattura mezza
 * compilata o un cliente in modifica, senza chiedere niente. Qui, per TUTTE le
 * finestre in un punto solo: se l'utente ha scritto qualcosa, prima si conferma.
 *
 * Non tocca:
 *  - "Annulla", che è una scelta esplicita e chiude come sempre;
 *  - le finestre che gestiscono da sé la chiusura (`disableClose`);
 *  - quelle senza un pulsante principale (scelta prodotto, anteprime): lì si è
 *    scritto al massimo un filtro di ricerca;
 *  - le conferme piccole (`dialog-compact`) e i campi di ricerca.
 *
 * Riconosce ciò che si scrive o si spunta, non le righe aggiunte con un pulsante.
 */
@Injectable({ providedIn: 'root' })
export class ChiusuraProtettaService {
  private dialog = inject(MatDialog);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);
  private avviato = false;

  /** Finestre (id) in cui l'utente ha scritto qualcosa. */
  private scritte = new Set<string>();

  avvia(): void {
    if (this.avviato) return;
    this.avviato = true;
    // Un solo ascolto per tutta la pagina: all'apertura la finestra non ha ancora
    // il suo id nel documento. Solo gesti dell'utente (isTrusted): i valori messi
    // dal programma non contano.
    const segna = (e: Event) => {
      const campo = e.target as HTMLElement;
      if (!e.isTrusted || campo.closest?.('.search-field, [type=search], .dialog-compact')) return;
      const id = campo.closest?.('mat-dialog-container')?.id;
      if (id) this.scritte.add(id);
    };
    document.addEventListener('input', segna, true);
    document.addEventListener('change', segna, true);
    this.dialog.afterOpened.subscribe(ref => this.proteggi(ref));
  }

  /** Salvato senza chiudere la finestra ("Salva e stampa"): non c'è più niente da perdere. */
  salvato(ref: MatDialogRef<unknown>): void { this.scritte.delete(ref.id); }

  private proteggi(ref: MatDialogRef<unknown>): void {
    if (ref.disableClose) return;
    let chiede = false;
    ref.afterClosed().subscribe(() => this.scritte.delete(ref.id));
    ref.disableClose = true;
    merge(
      ref.backdropClick(),
      ref.keydownEvents().pipe(filter(e => e.key === 'Escape' && !hasModifierKey(e) && !e.defaultPrevented)),
    ).subscribe(async () => {
      if (chiede) return;
      const daSalvare = this.scritte.has(ref.id)
        && !!document.getElementById(ref.id)?.querySelector('mat-dialog-actions button.mat-mdc-unelevated-button');
      if (!daSalvare) { ref.close(); return; }
      chiede = true;
      const esci = await this.confirm.ask({
        title: this.i18n.t('shared.chiusura.titolo'),
        message: this.i18n.t('shared.chiusura.messaggio'),
        confirmText: this.i18n.t('shared.chiusura.esci'),
        cancelText: this.i18n.t('shared.chiusura.continua'),
        icon: 'edit_note',
        danger: true,
      });
      chiede = false;
      if (esci) ref.close();
    });
  }
}
