import { MatDialogConfig } from '@angular/material/dialog';

/**
 * Apertura a pagina intera dei documenti (fatture, DDT, ordini, preventivi,
 * acquisti, note di credito). In una finestra le righe restavano in un riquadro
 * di pochi centimetri. Lo stile sta in `styles-documento.scss`.
 */
export const PAGINA_DOCUMENTO: Readonly<MatDialogConfig> = {
  panelClass: 'pagina-documento',
  width: '100vw', maxWidth: '100vw', height: '100dvh', maxHeight: '100dvh',
};
