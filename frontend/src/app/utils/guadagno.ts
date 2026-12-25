/** Cosa non va nel prezzo di vendita di una riga rispetto al suo costo d'acquisto. */
export type EsitoGuadagno = 'perdita' | 'nullo' | null;

/** Mezzo centesimo, meno sugli articoli da pochi centesimi: è lo scarto di un prezzo ivato scorporato. */
const tolleranza = (costo: number) => Math.min(0.005, costo * 0.001);

/**
 * Confronta costo e prezzo unitario, entrambi senza IVA e a sconto già tolto.
 * Senza un costo registrato non si può dire nulla; un prezzo a zero è una riga
 * ancora da compilare o un omaggio voluto, non una svista sul prezzo.
 */
export function esitoGuadagno(costo: number | null | undefined, netto: number): EsitoGuadagno {
  if (!costo || costo <= 0 || !(netto > 0)) return null;
  const guadagno = netto - costo;
  if (Math.abs(guadagno) <= tolleranza(costo)) return 'nullo';
  return guadagno < 0 ? 'perdita' : null;
}
