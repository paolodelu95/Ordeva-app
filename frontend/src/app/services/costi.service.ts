import { Injectable, signal } from '@angular/core';
import { Prodotto } from '../models';

/**
 * Costo d'acquisto dei prodotti, per accorgersi di una vendita in perdita
 * mentre la si sta scrivendo.
 *
 * Il margine complessivo di un documento può restare positivo mentre una singola
 * riga è sottocosto — succede con gli sconti fatti a mente su un articolo solo.
 * Qui il confronto è per riga, che è dove nasce l'errore.
 *
 * I costi arrivano dall'elenco prodotti che ogni documento carica aprendosi: così
 * un prezzo d'acquisto appena cambiato vale subito, senza una chiamata in più.
 */
@Injectable({ providedIn: 'root' })
export class CostiService {
  private readonly costi = signal<ReadonlyMap<number, number>>(new Map());

  aggiorna(prodotti: Prodotto[]): void {
    this.costi.set(new Map(prodotti
      .filter(p => p.id != null && (p.prezzoAcquisto ?? 0) > 0)
      .map(p => [p.id!, p.prezzoAcquisto!])));
  }

  /** Costo d'acquisto registrato, o null se il prodotto non ce l'ha. */
  costo(prodottoId: number | null | undefined): number | null {
    return prodottoId == null ? null : this.costi().get(prodottoId) ?? null;
  }
}
