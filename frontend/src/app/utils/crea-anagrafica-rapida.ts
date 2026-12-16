import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { Cliente, ClienteIndirizzo, Fornitore } from '../models';
import { DataService } from '../services/data.service';
import { I18nService } from '../services/i18n.service';
import { ClienteDialogComponent } from '../components/clienti/clienti';
import { FornitoreDialogComponent } from '../components/fornitori/fornitori';

/**
 * Apre il dialog Nuovo Cliente precompilato con il testo cercato nel documento,
 * salva il nuovo cliente (inclusi eventuali indirizzi e flag) e restituisce
 * il Cliente pronto per essere selezionato subito nel documento.
 */
export function creaClienteRapido(
  dialog: MatDialog,
  ds: DataService,
  snack: MatSnackBar,
  i18n: I18nService,
  ragioneSocialeIniziale = '',
): Observable<Cliente | null> {
  const prefill = ragioneSocialeIniziale.trim()
    ? ({ ragioneSociale: ragioneSocialeIniziale.trim() } as Cliente)
    : null;
  const ref = dialog.open(ClienteDialogComponent, {
    data: prefill,
    width: '95vw',
    maxWidth: '860px',
  });
  return ref.afterClosed().pipe(
    switchMap((result: (Cliente & { _pendingIndirizzi?: ClienteIndirizzo[] }) | undefined) => {
      if (!result) return of(null);
      const pendingIndirizzi = result._pendingIndirizzi ?? [];
      const payload: Cliente = { ...result };
      delete (payload as { _pendingIndirizzi?: ClienteIndirizzo[] })._pendingIndirizzi;
      return ds.createCliente(payload).pipe(
        switchMap((res: { id?: number }) => {
          const id = res?.id;
          const saved: Cliente = { ...payload, id };
          const extra: Observable<unknown>[] = [];
          if (id && payload.avvisoInsoluti === false) {
            extra.push(ds.setAvvisoInsolutiCliente(id, false).pipe(catchError(() => of(null))));
          }
          if (id && payload.ddtPrezzi != null) {
            extra.push(ds.setDdtPrezziCliente(id, payload.ddtPrezzi).pipe(catchError(() => of(null))));
          }
          if (id && pendingIndirizzi.length) {
            for (const addr of pendingIndirizzi) {
              extra.push(ds.createClienteIndirizzo(id, addr).pipe(catchError(() => of(null))));
            }
          }
          snack.open(i18n.t('clienti.msg.salvato'), '', { duration: 2000 });
          return extra.length ? forkJoin(extra).pipe(map(() => saved)) : of(saved);
        }),
        catchError(e => {
          snack.open(e?.error?.error || e?.message || i18n.t('comune.erroreOperazione'), 'OK', {
            duration: 4000,
            panelClass: 'snack-error',
          });
          return of(null);
        }),
      );
    }),
  );
}

/**
 * Apre il dialog Nuovo Fornitore precompilato, salva il nuovo fornitore
 * e lo restituisce pronto per essere selezionato subito nel documento.
 */
export function creaFornitoreRapido(
  dialog: MatDialog,
  ds: DataService,
  snack: MatSnackBar,
  i18n: I18nService,
  ragioneSocialeIniziale = '',
): Observable<Fornitore | null> {
  const prefill = ragioneSocialeIniziale.trim()
    ? ({ ragioneSociale: ragioneSocialeIniziale.trim() } as Fornitore)
    : null;
  const ref = dialog.open(FornitoreDialogComponent, {
    data: prefill,
    width: '95vw',
    maxWidth: '860px',
  });
  return ref.afterClosed().pipe(
    switchMap((result: Fornitore | undefined) => {
      if (!result) return of(null);
      return ds.createFornitore(result).pipe(
        map((res: { id?: number }) => {
          snack.open(i18n.t('fornitori.msg.salvato'), '', { duration: 2000 });
          return { ...result, id: res?.id } as Fornitore;
        }),
        catchError(e => {
          snack.open(e?.error?.error || e?.message || i18n.t('comune.erroreOperazione'), 'OK', {
            duration: 4000,
            panelClass: 'snack-error',
          });
          return of(null);
        }),
      );
    }),
  );
}
