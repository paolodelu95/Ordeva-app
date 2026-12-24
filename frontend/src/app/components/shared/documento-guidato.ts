import { ChangeDetectionStrategy, Component, ElementRef, QueryList, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TPipe } from '../../pipes/t.pipe';

/** Quel che serve di un cliente o fornitore per riconoscerlo sul documento. */
export interface SoggettoDocumento {
  via?: string;
  cap?: string;
  citta?: string;
  provincia?: string;
  pIva?: string;
  codiceFiscale?: string;
}

/** L'ultimo campo cliente/fornitore a schermo: sopra un documento se ne può aprire un altro. */
const campoSoggetto = () =>
  [...document.querySelectorAll<HTMLInputElement>('.pagina-documento .campo-soggetto input')].at(-1);

type Codici = QueryList<ElementRef<HTMLInputElement>> | undefined;

/** Documento nuovo: si parte dal cliente. Già intestato: dal codice della prima riga. */
export function fuocoIniziale(daIntestare: boolean, codici: () => Codici): void {
  setTimeout(() => {
    const soggetto = daIntestare ? campoSoggetto() : undefined;
    if (soggetto) fuocoSenzaElenco(soggetto);
    else codici()?.first?.nativeElement.focus();
  }, 0);
}

/**
 * L'autocomplete si apre appena il campo prende il fuoco: mentre il documento si sta
 * ancora aprendo si piazzava storto e copriva le righe. Un campo di sola lettura non lo
 * apre; da lì in poi basta scrivere, un clic o la freccia giù.
 */
function fuocoSenzaElenco(campo: HTMLInputElement): void {
  campo.readOnly = true;
  campo.focus();
  campo.readOnly = false;
}

const ATTESA_FUOCO_MS = 50;
const ATTESA_AVVISO_MS = 200;

/** Vero se sopra il documento c'è un'altra finestra (es. l'avviso "Fatture da saldare"). */
const coperto = (campo: HTMLElement) =>
  [...document.querySelectorAll('mat-dialog-container')].at(-1)?.contains(campo) === false;

/** Scelto il cliente si passa alle righe, senza toccare il mouse. */
export function fuocoSulleRighe(codici: () => Codici): void {
  const vai = () => {
    const campi = codici()?.toArray().map(c => c.nativeElement) ?? [];
    const campo = campi.find(c => !c.value) ?? campi[0];
    if (!campo?.isConnected) return;
    // Un avviso aperto ha la precedenza: il fuoco resta lì finché non lo si chiude.
    if (coperto(campo)) setTimeout(vai, ATTESA_AVVISO_MS);
    else campo.focus();
  };
  // L'autocomplete, chiudendosi, si riprende il fuoco: si aspetta che abbia finito.
  setTimeout(vai, ATTESA_FUOCO_MS);
}

/** Indirizzo e partita IVA sotto il nome: conferma a colpo d'occhio di aver scelto quello giusto. */
@Component({
  selector: 'app-doc-soggetto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TPipe],
  template: `
    @if (soggetto(); as s) {
      @if (s.via || s.citta) {
        <span>{{ s.via }}{{ s.via && s.citta ? ', ' : '' }}{{ s.cap }} {{ s.citta }}{{ s.provincia ? ' (' + s.provincia + ')' : '' }}</span>
      }
      @if (s.pIva) { <span>{{ 'documento.soggetto.piva' | t }} {{ s.pIva }}</span> }
      @else if (s.codiceFiscale) { <span>{{ 'documento.soggetto.cf' | t }} {{ s.codiceFiscale }}</span> }
    }`,
  styles: [`
    :host { display: flex; flex-wrap: wrap; gap: 2px 18px; padding: 0 16px; font-size: 13px; line-height: 1.45; color: var(--text-secondary); }
    :host:empty { display: none; }
  `],
})
export class DocSoggettoComponent {
  soggetto = input<SoggettoDocumento | null>(null);
}

/** Il prossimo passo per poter salvare, accanto a "Salva". Un clic porta al campo. */
@Component({
  selector: 'app-doc-prossimo-passo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TPipe],
  template: `
    @if (!intestato()) {
      <button mat-button type="button" (click)="alSoggetto()">
        <mat-icon>arrow_upward</mat-icon>{{ testoSoggetto() | t }}
      </button>
    } @else if (!conRighe()) {
      <button mat-button type="button" (click)="alleRighe()">
        <mat-icon>arrow_upward</mat-icon>{{ 'fatture.dialog.aggiungiRigaAlmeno' | t }}
      </button>
    }`,
  styles: [`
    :host { display: contents; }
    button { color: var(--warning-on) !important; background: var(--warning-soft) !important; }
  `],
})
export class DocProssimoPassoComponent {
  intestato = input.required<boolean>();
  conRighe = input.required<boolean>();
  testoSoggetto = input('fatture.dialog.selezionaCliente');
  codici = input<Codici>();

  alSoggetto() {
    const campo = campoSoggetto();
    campo?.scrollIntoView({ block: 'center' });
    campo?.focus();
  }

  alleRighe() { fuocoSulleRighe(() => this.codici()); }
}
