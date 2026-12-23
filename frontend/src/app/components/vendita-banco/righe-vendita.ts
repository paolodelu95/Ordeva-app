import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CostiService } from '../../services/costi.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { AliquotaIva, UnitaMisura } from '../../models';
import { fmtEuro, fmtImporto } from '../../utils/format';
import { RigaVendita, importoRiga, quantitaValida } from '../../utils/vendita';

/** Le righe dello scontrino. IVA e unità stanno sotto il nome: si aprono solo se servono. */
@Component({
  selector: 'app-righe-vendita',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatButtonModule, MatTooltipModule, TPipe],
  template: `
    @for (r of righe(); track $index; let i = $index) {
      <div class="riga">
        <div class="cosa">
          <input class="nome" type="text" [value]="r.descrizione" [title]="r.descrizione" [attr.aria-label]="'venditaBanco.col.descrizione' | t"
                 (change)="cambia(i, { descrizione: testo($event) })">
          <div class="sotto">
            @if (r.varianti?.length) {
              <select [attr.aria-label]="'venditaBanco.col.variante' | t" [class.manca]="!r.varianteId" (change)="variante(i, +testo($event))">
                <option value="0" [selected]="!r.varianteId">{{ 'venditaBanco.scegliVariante' | t }}</option>
                @for (v of r.varianti; track v.id) { <option [value]="v.id" [selected]="v.id === r.varianteId">{{ nomeVariante(v) }}</option> }
              </select>
            } @else if (r.varianteTaglia || r.varianteColore) { <span>{{ r.varianteTaglia }} {{ r.varianteColore }}</span> }
            @if (aperta() === i) {
              <select [attr.aria-label]="'venditaBanco.col.iva' | t" (change)="cambia(i, { iva: +testo($event) })">
                @for (a of aliquote(); track a.id) { <option [value]="a.valore" [selected]="+a.valore === +r.iva">{{ 'venditaBanco.col.iva' | t }} {{ a.valore }}%</option> }
              </select>
              <select [attr.aria-label]="'venditaBanco.col.um' | t" (change)="cambia(i, { unitaMisura: testo($event) })">
                <option value="" [selected]="!r.unitaMisura">—</option>
                @for (u of unita(); track u.id) { <option [value]="u.simbolo" [selected]="u.simbolo === r.unitaMisura">{{ u.simbolo }}</option> }
              </select>
            } @else {
              <button type="button" class="dettagli" [title]="'venditaBanco.modificaIva' | t" (click)="aperta.set(i)">
                {{ 'venditaBanco.col.iva' | t }} {{ r.iva }}%{{ r.unitaMisura ? ', ' + r.unitaMisura : '' }}
              </button>
            }
            @if (sottocosto(r)) {
              <span class="sottocosto" [matTooltip]="perdita(r)"><mat-icon>warning</mat-icon>{{ 'comune.sottocosto' | t }}</span>
            }
          </div>
        </div>
        <div class="qta">
          <button type="button" (click)="passo(i, -1)" [disabled]="r.quantita <= 1" [attr.aria-label]="'venditaBanco.menoUno' | t"><mat-icon>remove</mat-icon></button>
          <input type="number" min="0" [step]="r.unitaMisura === 'pz' ? 1 : 0.01" [value]="r.quantita" [attr.aria-label]="'venditaBanco.dataLabel.qta' | t"
                 (change)="quantita(i, $event)">
          <button type="button" (click)="passo(i, 1)" [attr.aria-label]="'venditaBanco.piuUno' | t"><mat-icon>add</mat-icon></button>
        </div>
        <label class="valore"><span>{{ 'venditaBanco.prezzoIvato' | t }}</span>
          <input type="number" min="0" step="0.01" [value]="prezzoIvato(r)" (change)="prezzo(i, $event)"></label>
        <label class="valore sconto"><span>{{ 'venditaBanco.dataLabel.sconto' | t }}</span>
          <input type="number" min="0" max="100" step="1" [value]="r.sconto || 0" (change)="sconto(i, $event)"></label>
        <b class="importo">{{ euro(r) }}</b>
        <button mat-icon-button type="button" class="togli" (click)="togli(i)" [attr.aria-label]="'comune.elimina' | t" [title]="'comune.elimina' | t"><mat-icon>close</mat-icon></button>
      </div>
    } @empty {
      <div class="vuoto">
        <mat-icon aria-hidden="true">qr_code_scanner</mat-icon>
        <p>{{ 'venditaBanco.vuoto' | t }}</p>
      </div>
    }
  `,
  styleUrl: './righe-vendita.scss',
})
export class RigheVenditaComponent {
  private i18n = inject(I18nService);
  private costi = inject(CostiService);

  readonly righe = input.required<RigaVendita[]>();
  readonly aliquote = input.required<AliquotaIva[]>();
  readonly unita = input.required<UnitaMisura[]>();
  readonly righeCambiate = output<RigaVendita[]>();
  /** Riga con IVA e unità aperte da modificare. */
  readonly aperta = signal(-1);

  testo(ev: Event): string { return (ev.target as HTMLInputElement | HTMLSelectElement).value; }
  euro(r: RigaVendita): string { return fmtEuro(importoRiga(r), this.i18n.lang()); }
  prezzoIvato(r: RigaVendita): string { return ((r.prezzo || 0) * (1 + (r.iva || 0) / 100)).toFixed(2); }

  cambia(i: number, patch: Partial<RigaVendita>) {
    this.righeCambiate.emit(this.righe().map((r, j) => j === i ? { ...r, ...patch } : r));
  }
  togli(i: number) {
    this.aperta.set(-1);
    this.righeCambiate.emit(this.righe().filter((_, j) => j !== i));
  }
  passo(i: number, di: number) {
    const r = this.righe()[i];
    this.cambia(i, { quantita: quantitaValida(+(r.quantita + di).toFixed(3), r.unitaMisura) });
  }

  // Il campo viene riscritto col valore accettato: se è uguale a prima Angular
  // non lo ridisegna e resterebbe visibile il numero sbagliato.
  private accetta(ev: Event, valore: number | string) { (ev.target as HTMLInputElement).value = String(valore); }

  quantita(i: number, ev: Event) {
    const q = quantitaValida(+this.testo(ev), this.righe()[i].unitaMisura);
    this.accetta(ev, q);
    this.cambia(i, { quantita: q });
  }
  sconto(i: number, ev: Event) {
    const s = Math.min(100, Math.max(0, +this.testo(ev) || 0));
    this.accetta(ev, s);
    this.cambia(i, { sconto: s });
  }
  /** Al banco si ragiona col prezzo al pubblico: qui si scrive ivato e si salva netto. */
  prezzo(i: number, ev: Event) {
    const lordo = Math.max(0, +this.testo(ev) || 0);
    this.accetta(ev, lordo.toFixed(2));
    this.cambia(i, { prezzo: +(lordo / (1 + (this.righe()[i].iva || 0) / 100)).toFixed(6) });
  }

  variante(i: number, id: number) {
    const v = this.righe()[i].varianti?.find(x => x.id === id);
    this.cambia(i, { varianteId: v?.id ?? null, varianteTaglia: v?.taglia ?? '', varianteColore: v?.colore ?? '' });
  }
  nomeVariante(v: { id?: number; taglia: string; colore: string; quantita: number }): string {
    const nome = [v.taglia, v.colore].filter(Boolean).join(' / ');
    return nome ? `${nome} ${this.i18n.t('venditaBanco.varianteQta', { n: v.quantita })}` : this.i18n.t('venditaBanco.varianteNumero', { n: v.id ?? '' });
  }

  private netto(r: RigaVendita): number { return (r.prezzo || 0) * (1 - (r.sconto || 0) / 100); }
  sottocosto(r: RigaVendita): boolean { return this.costi.sottocosto(r.prodottoId, this.netto(r)); }
  perdita(r: RigaVendita): string {
    const lang = this.i18n.lang();
    return this.i18n.t('comune.sottocostoDettaglio', {
      costo: fmtImporto(this.costi.costo(r.prodottoId) ?? 0, lang),
      perdita: fmtImporto(this.costi.perdita(r.prodottoId, this.netto(r)), lang),
    });
  }
}
