import { ChangeDetectionStrategy, Component, Input, signal } from '@angular/core';
import { DataService } from '../../services/data.service';
import { TPipe } from '../../pipes/t.pipe';
import { RigaSintesi } from '../../models';

type TipoDocumento = 'fatture' | 'ddt' | 'preventivi' | 'note-credito' | 'ordini';

/** Righe oltre le quali l'elenco sotto al documento si accorcia in "+N altri". */
const MAX_RIGHE = 6;

/**
 * Cosa c'è dentro un documento, in piccolo sotto al cliente, nelle liste
 * filtrate per cliente: "3 pz  VAS-1 Vaso grande · L". Con il filtro attivo la
 * lista è di un cliente solo, e senza aprire i documenti uno a uno si capisce
 * dove sta un certo prodotto.
 */
@Component({
  selector: 'app-righe-sintesi',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TPipe],
  template: `
    @if (righe.length) {
      <ul class="righe-sintesi">
        @for (r of visibili; track $index) {
          <li>
            <span class="rs-q">{{ quantita(r) }}</span>
            @if (r.codice) { <span class="rs-cod">{{ r.codice }}</span> }
            <span class="rs-desc">{{ r.descrizione }}@if (r.variante) { · {{ r.variante }} }</span>
          </li>
        }
        @if (altre > 0) { <li class="rs-altre">{{ 'documenti.righeAltre' | t: { n: altre } }}</li> }
      </ul>
    }
  `,
  styles: [`
    .righe-sintesi { list-style: none; margin: 4px 0 0; padding: 0; font-size: 11.5px; line-height: 1.45; color: var(--text-tertiary); }
    .righe-sintesi li { display: flex; gap: 6px; align-items: baseline; max-width: 420px; }
    .rs-q { flex: none; min-width: 34px; text-align: right; font-variant-numeric: tabular-nums; color: var(--text-secondary); white-space: nowrap; }
    .rs-cod { flex: none; font-family: var(--font-mono, monospace); font-size: 11px; }
    .rs-desc { min-width: 0; overflow-wrap: anywhere; }
    .rs-altre { padding-left: 40px; font-style: italic; }
  `],
})
export class RigheSintesiComponent {
  @Input() righe: RigaSintesi[] = [];

  get visibili(): RigaSintesi[] {
    return this.righe.length > MAX_RIGHE ? this.righe.slice(0, MAX_RIGHE - 1) : this.righe;
  }
  get altre(): number { return this.righe.length - this.visibili.length; }

  quantita(r: RigaSintesi): string {
    const q = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3 }).format(r.quantita);
    return r.unitaMisura ? `${q} ${r.unitaMisura}` : q;
  }
}

/**
 * Le righe dei documenti dei clienti filtrati, per le liste. Si scaricano solo
 * quando il filtro clienti è attivo, e di nuovo solo se cambia (o se la lista
 * si ricarica dopo un salvataggio).
 */
export class RigheDocumenti {
  private readonly mappa = signal<Record<string, RigaSintesi[]>>({});
  private chiave = '';

  constructor(private ds: DataService, private tipo: TipoDocumento) {}

  /** Da chiamare quando la lista si ricarica: i documenti possono essere cambiati. */
  invalida() { this.chiave = '\u0000'; }

  aggiorna(clienti: number[]) {
    const k = [...clienti].sort((a, b) => a - b).join(',');
    if (k === this.chiave) return;
    this.chiave = k;
    if (!k) { this.mappa.set({}); return; }
    this.ds.getRigheDocumenti(this.tipo, clienti).subscribe({
      next: m => { if (this.chiave === k) this.mappa.set(m); },
      error: () => { if (this.chiave === k) this.mappa.set({}); },
    });
  }

  di(id: number | undefined | null): RigaSintesi[] {
    return id != null ? this.mappa()[String(id)] ?? [] : [];
  }
}
