import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { catchError, firstValueFrom, of, take } from 'rxjs';
import { GuadagnoDialogComponent, SceltaGuadagno } from '../components/shared/guadagno-dialog';
import { NotificheConfig, RigaDocumento } from '../models';
import { RigaSenzaGuadagno, righeSenzaGuadagno } from '../utils/guadagno';
import { AvvisoInsolutiService, normalizzaNotifiche } from './avviso-insoluti.service';
import { CostiService } from './costi.service';
import { DataService } from './data.service';
import { I18nService } from './i18n.service';

/**
 * Avviso prima di salvare o stampare un documento di vendita con righe sotto il
 * costo d'acquisto o senza guadagno. Si spegne dall'avviso stesso e si riaccende
 * da Impostazioni → Avvisi documenti; il triangolo accanto al prezzo resta.
 */
@Injectable({ providedIn: 'root' })
export class AvvisoGuadagnoService {
  private costi = inject(CostiService);
  private notifiche = inject(AvvisoInsolutiService);
  private ds = inject(DataService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  private i18n = inject(I18nService);

  /** Per finestra di documento: le righe già accettate, o `null` mentre si aspetta la risposta. */
  private risposte = new WeakMap<object, string | null>();

  /**
   * Vero se si può proseguire. `documento` è la finestra che chiede: finché resta
   * aperta, le stesse righe già accettate non fanno ripetere la domanda
   * ("Salva e stampa" e poi "Salva").
   */
  async prosegui(righe: readonly RigaDocumento[], documento: object = {}): Promise<boolean> {
    const problemi = righeSenzaGuadagno(righe, id => this.costi.costo(id));
    if (!problemi.length) return true;
    const accettate = this.risposte.get(documento);
    if (accettate === null) return false;
    const chiave = JSON.stringify(problemi);
    if (accettate === chiave) return true;

    this.risposte.set(documento, null);
    const continua = await this.chiedi(problemi);
    if (continua) this.risposte.set(documento, chiave); else this.risposte.delete(documento);
    return continua;
  }

  private async chiedi(problemi: RigaSenzaGuadagno[]): Promise<boolean> {
    // Se la configurazione non si legge vale il default: avviso acceso.
    const cfg = await firstValueFrom(this.notifiche.config().pipe(take(1), catchError(() => of(normalizzaNotifiche(null)))));
    if (!cfg.avvisoGuadagno) return true;
    const scelta = await firstValueFrom(this.dialog
      .open<GuadagnoDialogComponent, RigaSenzaGuadagno[], SceltaGuadagno>(GuadagnoDialogComponent, {
        data: problemi, width: '560px', maxWidth: '95vw', panelClass: 'dialog-compact', autoFocus: '[cdkFocusInitial]',
      }).afterClosed());
    if (scelta?.spegni) this.spegni(cfg);
    return scelta?.continua === true;
  }

  private spegni(cfg: NotificheConfig) {
    const nuovo = { ...cfg, avvisoGuadagno: false };
    this.ds.saveNotificheConfig(nuovo).subscribe({
      next: () => this.notifiche.aggiornaCache(nuovo),
      error: () => this.snack.open(this.i18n.t('shared.fattureInsolute.msg.errore'), '', { duration: 3500 }),
    });
  }
}
