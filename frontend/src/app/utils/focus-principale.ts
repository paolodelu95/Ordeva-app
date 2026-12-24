import { MatDialog } from '@angular/material/dialog';

const PRINCIPALE = '.campo-principale :is(input, textarea):not([readonly]):not(:disabled)';

/**
 * Le finestre si aprivano senza cursore in nessun campo: per scrivere il nome o
 * l'importo serviva prima un clic. Chi ha un campo principale lo riceve subito.
 * Sul touch no: si aprirebbe la tastiera sopra la finestra appena comparsa.
 */
export function avviaFuocoPrincipale(dialog: MatDialog): void {
  dialog.afterOpened.subscribe(ref => ref.afterOpened().subscribe(() => {
    if (matchMedia('(pointer: coarse)').matches) return;
    const finestra = document.getElementById(ref.id);
    const attivo = document.activeElement;
    // Qualcuno ha già scelto dove mettere il cursore.
    if (!finestra || (attivo !== finestra && finestra.contains(attivo))) return;
    const campo = finestra.querySelector<HTMLInputElement>(PRINCIPALE);
    campo?.focus();
    // "0" va sostituito, non completato.
    if (campo?.type === 'number') campo.select();
  }));
}
