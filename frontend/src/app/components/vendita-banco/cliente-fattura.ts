import { Component, DestroyRef, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Cliente } from '../../models';
import { DataService } from '../../services/data.service';
import { CityService, CityResult } from '../../services/city.service';
import { CompilatoreComune } from '../../services/compilatore-comune';
import { TPipe } from '../../pipes/t.pipe';
import { clienteMatch } from '../../utils/cliente-match';
import { normalizePiva } from '../../validators/italian-validators';
import { CitySearchDialogComponent } from '../shared/city-search-dialog';
import { OpzioneComuneComponent } from '../shared/opzione-comune';

const VUOTO = { ragioneSociale: '', pIva: '', via: '', cap: '', citta: '', provincia: '', stato: 'IT' };

/** Il cliente a cui intestare la fattura: dall'archivio, dal registro imprese o scritto a mano. */
@Component({
  selector: 'app-cliente-fattura',
  standalone: true,
  imports: [FormsModule, MatIconModule, MatButtonModule, MatAutocompleteModule, MatProgressSpinnerModule, OpzioneComuneComponent, TPipe],
  template: `
    @if (scelto; as c) {
      <div class="scelto">
        <div><b>{{ c.ragioneSociale }}</b>@if (c.pIva) { <span>{{ 'venditaBanco.piva' | t }} {{ c.pIva }}</span> }</div>
        <button mat-button type="button" (click)="azzera()">{{ 'venditaBanco.cambia' | t }}</button>
      </div>
    } @else {
      <mat-autocomplete #elenco="matAutocomplete" [displayWith]="nulla" (optionSelected)="scegli($event.option.value)">
        @for (c of trovati; track c.id) {
          <mat-option [value]="c">{{ c.ragioneSociale }} @if (c.pIva) { <span class="meta">{{ c.pIva }}</span> }</mat-option>
        }
      </mat-autocomplete>
      <input type="text" [placeholder]="'venditaBanco.cercaClientePlaceholder' | t" [attr.aria-label]="'venditaBanco.cercaClientePlaceholder' | t"
             [(ngModel)]="cerca" [matAutocomplete]="elenco" (keydown.enter)="unaPiva && cercaPiva()">
      @if (unaPiva) {
        <button mat-stroked-button type="button" (click)="cercaPiva()" [disabled]="cercando">
          @if (cercando) { <mat-spinner diameter="18" /> } @else { <mat-icon>travel_explore</mat-icon> }
          {{ 'venditaBanco.registroImprese' | t }}
        </button>
      } @else if (!aMano && cerca.trim().length >= 2 && !trovati.length) {
        <p>{{ 'venditaBanco.nessunClienteTrovato' | t }}
          <button mat-button type="button" (click)="inserisci()">{{ 'venditaBanco.inserisciManualmente' | t }}</button></p>
      }
      @if (aMano) {
        <p>{{ (nuovo.ragioneSociale ? 'venditaBanco.datiPrecompilati' : 'venditaBanco.inserisciDatiCliente') | t }}</p>
        <label>{{ 'venditaBanco.ragioneSociale' | t }}<input type="text" [(ngModel)]="nuovo.ragioneSociale"></label>
        <label>{{ 'venditaBanco.piva' | t }}<input type="text" [(ngModel)]="nuovo.pIva" readonly></label>
        <label>{{ 'venditaBanco.via' | t }}<input type="text" [(ngModel)]="nuovo.via"></label>
        <label>{{ 'venditaBanco.citta' | t }}
          <span class="citta">
            <input type="text" [(ngModel)]="nuovo.citta" (ngModelChange)="comune.cittaCambiata($event)" (blur)="comune.completa()" [matAutocomplete]="citta">
            <button mat-icon-button type="button" [title]="'shared.citySearch.tooltip' | t" [attr.aria-label]="'shared.citySearch.tooltip' | t" (click)="cercaComune()"><mat-icon>search</mat-icon></button>
          </span>
          <mat-autocomplete #citta="matAutocomplete" class="ac-comuni">
            @for (c of comune.suggerimenti; track c.name + c.provincia) {
              <mat-option [value]="c.name" (onSelectionChange)="$event.isUserInput && comune.scegli(c)"><app-opzione-comune [c]="c" /></mat-option>
            }
          </mat-autocomplete>
        </label>
        <div class="due">
          <label>{{ 'venditaBanco.cap' | t }}
            <input type="text" maxlength="5" inputmode="numeric" [(ngModel)]="nuovo.cap" (ngModelChange)="comune.capCambiato($event)"
                   [matAutocomplete]="cap" [matAutocompleteDisabled]="!comune.capSuggeriti.length"
                   [placeholder]="comune.capSuggeriti.length ? ('shared.comune.scegliCap' | t) : ''">
            <mat-autocomplete #cap="matAutocomplete">@for (c of comune.capFiltrati(nuovo.cap); track c) { <mat-option [value]="c">{{ c }}</mat-option> }</mat-autocomplete>
          </label>
          <label>{{ 'venditaBanco.prov' | t }}<input class="maiuscolo" type="text" maxlength="2" [(ngModel)]="nuovo.provincia"></label>
        </div>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 10px; margin-top: 10px; }
    input { width: 100%; height: 40px; box-sizing: border-box; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--bg-surface); color: var(--text-primary); font: inherit; font-size: 14px; outline: 0; }
    input:focus { border-color: var(--primary); box-shadow: var(--shadow-focus); }
    input[readonly] { background: var(--bg-subtle); color: var(--text-secondary); }
    label { display: grid; gap: 4px; font-size: 13px; color: var(--text-secondary); }
    p { margin: 0; font-size: 13px; line-height: 1.45; color: var(--text-secondary); }
    .due { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .citta { display: flex; align-items: center; }
    .maiuscolo { text-transform: uppercase; }
    .meta { font-size: 12px; color: var(--text-secondary); }
    .scelto { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .scelto div { display: grid; min-width: 0; font-size: 14px; color: var(--text-primary); }
    .scelto span { font-size: 13px; color: var(--text-secondary); }
  `,
})
export class ClienteFatturaComponent {
  private ds = inject(DataService);
  private dialog = inject(MatDialog);
  readonly clienti = input.required<Cliente[]>();

  cerca = '';
  cercando = false;
  aMano = false;
  scelto: { id?: number; ragioneSociale: string; pIva?: string } | null = null;
  nuovo = { ...VUOTO };
  readonly nulla = () => '';
  /** CAP e provincia compilati dalla città, e viceversa. */
  readonly comune = new CompilatoreComune(inject(CityService), () => this.nuovo,
    // Qui lo stato è il codice ISO ('IT'): il compilatore scriverebbe 'Italia'.
    ({ stato: _stato, ...campi }) => { this.nuovo = { ...this.nuovo, ...campi } as typeof VUOTO; }, inject(DestroyRef));

  get trovati(): Cliente[] {
    const q = (typeof this.cerca === 'string' ? this.cerca : '').trim();
    return q.length < 2 ? [] : this.clienti().filter(c => clienteMatch(c, '', q)).slice(0, 8);
  }
  get unaPiva(): boolean { return normalizePiva(this.cerca).length === 11; }

  scegli(c: Cliente) {
    this.scelto = { id: c.id, ragioneSociale: c.ragioneSociale, pIva: c.pIva };
    this.aMano = false;
  }
  inserisci() { this.compila({ ragioneSociale: this.cerca.trim(), pIva: normalizePiva(this.cerca) }); }
  azzera() { this.cerca = ''; this.scelto = null; this.aMano = false; this.cercando = false; this.nuovo = { ...VUOTO }; }

  cercaPiva() {
    const piva = normalizePiva(this.cerca);
    this.cercando = true;
    this.ds.checkPivaDuplicate(piva, 'clienti').subscribe({
      next: r => {
        if (r.exists && r.id) { this.usaEsistente(r.id, piva); return; }
        this.ds.lookupPiva(piva).subscribe({
          next: d => this.compila({ ...d, pIva: piva }),
          error: () => this.compila({ pIva: piva }),
        });
      },
      error: () => this.compila({ pIva: piva }),
    });
  }

  /** Già in archivio, magari nascosto: mai crearne un doppione. */
  private usaEsistente(id: number, piva: string) {
    // `clienti` non ha quelli nascosti: si cerca nell'elenco completo.
    this.ds.getClienti().subscribe({
      next: tutti => {
        const c = tutti.find(x => x.id === id);
        this.cercando = false;
        if (c) this.scegli(c); else this.compila({ pIva: piva });
      },
      error: () => this.compila({ pIva: piva }),
    });
  }

  private compila(d: { [K in keyof typeof VUOTO]?: string | null }) {
    this.nuovo = {
      ragioneSociale: d.ragioneSociale || '', pIva: d.pIva || '', via: d.via || '', cap: d.cap || '',
      citta: d.citta || '', provincia: d.provincia || '', stato: d.stato || 'IT',
    };
    this.aMano = true;
    this.cercando = false;
  }

  /** Elenco completo dei comuni, per nomi parziali o con più omonimi. */
  cercaComune() {
    this.dialog.open(CitySearchDialogComponent, { width: '480px', maxWidth: '95vw' }).afterClosed()
      .subscribe((r: CityResult | undefined) => { if (r) this.comune.scegli(r); });
  }
}
