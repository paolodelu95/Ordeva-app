import type { AliquotaIva, Cliente, Prodotto } from '../models';

/**
 * Aliquota IVA delle righe, uguale in tutti i documenti di vendita: preventivi,
 * ordini cliente, DDT, fatture, note di credito e fatture ricorrenti.
 *
 * La regola era scritta solo nella fattura, dove l'aliquota del cliente vinceva
 * sempre: un prodotto al 10% diventava al 22% e lo stesso preventivo, fatturato,
 * costava di più; al contrario un cliente esente riceveva preventivi con l'IVA.
 *
 *  - di base vale l'aliquota del prodotto (22% per le righe scritte a mano);
 *  - quella del cliente serve per esenzioni, reverse charge e agevolazioni: si
 *    applica se non alza quella del prodotto;
 *  - con lo split payment la percentuale resta quella del prodotto e cambia il
 *    codice, che dice allo SdI chi versa l'imposta.
 */

const ORDINARIA = 22;

export interface IvaRiga { iva: number; codiceIva: string }

type ClienteIva = Pick<Cliente, 'aliquotaIvaId'>;
type ProdottoIva = Pick<Prodotto, 'id' | 'iva'>;
interface RigaConIva {
  tipo?: string;
  prodottoId?: number | null;
  quantita?: number;
  iva: number;
  codiceIva?: string;
}

/** Codice da proporre per una percentuale: l'imponibile ordinario, se c'è. */
export function codiceAliquota(aliquote: readonly AliquotaIva[], iva: number): string {
  const stesse = aliquote.filter(a => a.valore === iva);
  return (stesse.find(a => a.categoria === 'Imponibile') ?? stesse[0])?.codice ?? '';
}

export class IvaDocumento {
  private aliquote: readonly AliquotaIva[] = [];
  private cliente: ClienteIva | null = null;

  /** Aliquota da mettere su una riga, dato il cliente del documento. */
  perProdotto(ivaProdotto?: number | null): IvaRiga {
    const base = ivaProdotto ?? ORDINARIA;
    const delCliente = this.aliquote.find(a => a.id === this.cliente?.aliquotaIvaId);
    const scelta = delCliente && this.perCliente(delCliente, base);
    return scelta
      ? { iva: scelta.valore, codiceIva: scelta.codice ?? '' }
      : { iva: base, codiceIva: codiceAliquota(this.aliquote, base) };
  }

  /** Aliquota di un prodotto creato da una riga: l'esenzione è del cliente, in
   *  catalogo non ci deve finire. */
  perCatalogo(riga: Pick<RigaConIva, 'iva' | 'codiceIva'>): number {
    return this.automatica(riga, this.perProdotto(ORDINARIA)) ? ORDINARIA : riga.iva;
  }

  /**
   * Cambia cliente o elenco aliquote. Se riceve le righe aggiorna sul posto
   * quelle con l'aliquota automatica; quelle ritoccate a mano restano così. Le
   * righe non si sostituiscono con copie: listino e scorte vi scrivono in ritardo.
   */
  cambia(
    nuovo: { aliquote?: readonly AliquotaIva[]; cliente?: ClienteIva | null },
    righe: RigaConIva[] = [],
    prodotti: readonly ProdottoIva[] = [],
  ): void {
    const basi = righe.map(r => this.baseSeAutomatica(r, prodotti));
    if (nuovo.aliquote) this.aliquote = nuovo.aliquote;
    if (nuovo.cliente !== undefined) this.cliente = nuovo.cliente;
    righe.forEach((r, i) => {
      const base = basi[i];
      if (base !== null) Object.assign(r, this.perProdotto(base));
    });
  }

  private perCliente(delCliente: AliquotaIva, base: number): AliquotaIva | null {
    if (delCliente.categoria === 'Split payment') {
      const gemella = this.aliquote.find(a => a.categoria === 'Split payment' && a.valore === base);
      if (gemella) return gemella;
    }
    return delCliente.valore <= base ? delCliente : null;
  }

  /** Aliquota di partenza della riga, o null se la riga non va toccata. */
  private baseSeAutomatica(r: RigaConIva, prodotti: readonly ProdottoIva[]): number | null {
    if (r.tipo === 'NOTA' || r.quantita === 0) return null;
    const prodotto = r.prodottoId ? prodotti.find(p => p.id === r.prodottoId) : null;
    if (r.prodottoId && !prodotto) return null;
    const base = prodotto?.iva ?? ORDINARIA;
    return this.automatica(r, this.perProdotto(base)) ? base : null;
  }

  private automatica(r: Pick<RigaConIva, 'iva' | 'codiceIva'>, attesa: IvaRiga): boolean {
    return Number(r.iva) === attesa.iva && (!r.codiceIva || !attesa.codiceIva || r.codiceIva === attesa.codiceIva);
  }
}
