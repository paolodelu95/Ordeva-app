import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { fmtEuro } from '../../utils/format';
import { Pagamento, daDividere, resto } from '../../utils/vendita';

export const METODI = [
  { valore: 'CONTANTI', label: 'venditaBanco.metodo.contanti', icon: 'payments' },
  { valore: 'BANCOMAT', label: 'venditaBanco.metodo.bancomat', icon: 'credit_card' },
  { valore: 'CARTA DI CREDITO', label: 'venditaBanco.metodo.cartaCredito', icon: 'contactless' },
  { valore: 'BONIFICO', label: 'venditaBanco.metodo.bonifico', icon: 'account_balance' },
  { valore: 'ASSEGNO', label: 'venditaBanco.metodo.assegno', icon: 'receipt_long' },
] as const;

/** Come paga il cliente: un metodo solo (con il resto, se in contanti) o più d'uno. */
@Component({
  selector: 'app-pagamento-vendita',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatButtonModule, TPipe],
  template: `
    @if (!divisi().length) {
      <div class="metodi" role="radiogroup" [attr.aria-label]="'venditaBanco.metodoPagamento' | t">
        @for (m of metodi; track m.valore) {
          <button type="button" role="radio" [attr.aria-checked]="metodo() === m.valore" [class.scelto]="metodo() === m.valore" (click)="scegli(m.valore)">
            <mat-icon>{{ m.icon }}</mat-icon>{{ m.label | t }}
          </button>
        }
        <button type="button" class="dividi" (click)="dividi()"><mat-icon>call_split</mat-icon>{{ 'venditaBanco.dividi' | t }}</button>
      </div>
      @if (metodo() === 'CONTANTI' && dovuto() > 0) {
        <div class="contanti">
          <label class="ricevuto"><span>{{ 'venditaBanco.importoRicevuto' | t }}</span>
            <input type="number" min="0" step="0.01" inputmode="decimal" placeholder="0,00" [value]="ricevuto() ?? ''" (input)="scriviRicevuto($event)">
          </label>
          <div class="tagli">
            @for (b of banconote; track b) { <button type="button" (click)="aggiungiBanconota(b)">{{ b }} €</button> }
            <button type="button" class="azzera" [disabled]="ricevuto() === null" (click)="ricevuto.set(null)">{{ 'venditaBanco.azzeraTooltip' | t }}</button>
          </div>
          @if (differenza() !== null) {
            <p class="esito" [class.manca]="differenza()! < 0" aria-live="polite">
              <span>{{ (differenza()! < 0 ? 'venditaBanco.mancanoLabel' : 'venditaBanco.restoLabel') | t }}</span><b>{{ euro(differenza()! < 0 ? -differenza()! : differenza()!) }}</b>
            </p>
          }
        </div>
      }
    } @else {
      @for (p of divisi(); track $index; let i = $index) {
        <div class="parte">
          <select [attr.aria-label]="'venditaBanco.metodoPagamento' | t" (change)="cambia(i, { metodo: $any($event.target).value })">
            @for (m of metodi; track m.valore) { <option [value]="m.valore" [selected]="m.valore === p.metodo">{{ m.label | t }}</option> }
          </select>
          <input type="number" min="0" step="0.01" inputmode="decimal" placeholder="0,00" [attr.aria-label]="'venditaBanco.col.importo' | t"
                 [value]="p.importo ?? ''" (input)="cambia(i, { importo: numero($event) })">
          <button mat-icon-button type="button" (click)="togli(i)" [attr.aria-label]="'comune.elimina' | t" [title]="'comune.elimina' | t"><mat-icon>close</mat-icon></button>
        </div>
      }
      @if (mancano() !== 0) {
        <p class="esito manca" aria-live="polite">
          <span>{{ (mancano() > 0 ? 'venditaBanco.mancanoLabel' : 'venditaBanco.troppo') | t }}</span><b>{{ euro(mancano() > 0 ? mancano() : -mancano()) }}</b>
        </p>
      }
      <div class="piede">
        <button mat-button type="button" (click)="aggiungi()" [disabled]="divisi().length >= metodi.length">{{ 'venditaBanco.aggiungiMetodo' | t }}</button>
        <button mat-button type="button" (click)="divisi.set([])">{{ 'venditaBanco.tornaSingolo' | t }}</button>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    button { font: inherit; }
    .metodi { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .metodi button {
      display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; text-align: left; line-height: 1.2;
      border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--bg-surface); color: var(--text-primary); font-size: 14px; font-weight: 500; cursor: pointer;
    }
    .metodi mat-icon { font-size: 20px; width: 20px; height: 20px; flex: none; color: var(--text-secondary); }
    .metodi button:hover { border-color: var(--primary); }
    .metodi .scelto { border-color: var(--primary); background: var(--primary); color: var(--primary-on); }
    .metodi .scelto mat-icon { color: inherit; }
    .metodi .dividi { border-style: dashed; color: var(--text-secondary); }
    .contanti { margin-top: 16px; }
    .ricevuto { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 14px; color: var(--text-primary); }
    input, select { height: 40px; box-sizing: border-box; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--bg-surface); color: var(--text-primary); font: inherit; font-size: 15px; outline: 0; padding: 0 10px; }
    input:focus, select:focus { border-color: var(--primary); box-shadow: var(--shadow-focus); }
    input { width: 120px; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
    .tagli { display: grid; grid-template-columns: repeat(auto-fit, minmax(62px, 1fr)); gap: 6px; margin-top: 8px; }
    .tagli button { min-height: 38px; padding: 0 4px; border: 0; border-radius: var(--radius-sm); background: var(--primary-soft); color: var(--primary-active); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .tagli button:hover:not(:disabled) { background: var(--primary-soft-hover); }
    .tagli .azzera { grid-column: span 2; background: none; color: var(--text-secondary); font-weight: 500; }
    .tagli .azzera:disabled { opacity: .5; cursor: default; }
    :host-context(.dark-mode) .tagli button:not(.azzera) { color: var(--primary); }
    .esito { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 12px 0 0; font-size: 15px; color: var(--success-on); }
    .esito b { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .esito.manca { color: var(--danger-on); }
    .parte { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
    .parte select { flex: 1; min-width: 0; }
    .parte input { width: 104px; }
    .piede { display: flex; flex-wrap: wrap; justify-content: space-between; margin: 8px -12px 0; }
  `,
})
export class PagamentoVenditaComponent {
  private i18n = inject(I18nService);
  readonly metodi = METODI;
  readonly banconote = [5, 10, 20, 50, 100, 200];

  /** Quanto resta da pagare, tolto l'eventuale buono. */
  readonly dovuto = input.required<number>();
  readonly metodo = model.required<string>();
  /** Vuoto = un metodo solo. */
  readonly divisi = model.required<Pagamento[]>();
  readonly ricevuto = signal<number | null>(null);

  readonly differenza = computed(() => resto(this.ricevuto(), this.dovuto()));
  readonly mancano = computed(() => daDividere(this.divisi(), this.dovuto()));

  euro(n: number): string { return fmtEuro(n, this.i18n.lang()); }
  numero(ev: Event): number | null {
    const v = (ev.target as HTMLInputElement).value;
    return v === '' ? null : Math.max(0, +v || 0);
  }

  scegli(m: string) { this.metodo.set(m); this.ricevuto.set(null); }
  scriviRicevuto(ev: Event) { this.ricevuto.set(this.numero(ev)); }
  aggiungiBanconota(b: number) { this.ricevuto.update(r => (r ?? 0) + b); }
  azzera() { this.ricevuto.set(null); }

  dividi() {
    const altro = this.metodi.find(m => m.valore !== this.metodo())!;
    this.ricevuto.set(null);
    this.divisi.set([{ metodo: this.metodo(), importo: null }, { metodo: altro.valore, importo: null }]);
  }
  cambia(i: number, patch: Partial<Pagamento>) {
    this.divisi.update(d => d.map((p, j) => j === i ? { ...p, ...patch } : p));
    // Con due metodi il secondo importo è quello che manca: lo si propone.
    if ('importo' in patch && i === 0 && this.divisi().length === 2) {
      const manca = daDividere([this.divisi()[0]], this.dovuto());
      this.divisi.update(d => [d[0], { ...d[1], importo: manca > 0 ? manca : null }]);
    }
  }
  aggiungi() {
    const usati = new Set(this.divisi().map(p => p.metodo));
    const libero = this.metodi.find(m => !usati.has(m.valore));
    if (!libero) return;
    this.divisi.update(d => [...d, { metodo: libero.valore, importo: this.mancano() > 0 ? this.mancano() : null }]);
  }
  togli(i: number) {
    const rimasti = this.divisi().filter((_, j) => j !== i);
    if (rimasti.length === 1) this.metodo.set(rimasti[0].metodo);
    this.divisi.set(rimasti.length > 1 ? rimasti : []);
  }
}
