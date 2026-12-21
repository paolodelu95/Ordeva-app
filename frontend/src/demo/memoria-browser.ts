/**
 * Nella PROVA ONLINE niente deve sopravvivere alla scheda: `localStorage` diventa la
 * memoria di sessione (tema, lingua e filtri reggono un ricaricamento, poi spariscono)
 * e le bozze dei documenti, che contengono quello che si è scritto, non si salvano.
 *
 * Va importato PRIMA dell'app: la lingua viene letta già al caricamento dei moduli.
 */
const BOZZE = 'ordeva:draft:';

class MemoriaProva implements Storage {
  constructor(private sessione: Storage) {}
  get length() { return this.sessione.length; }
  key(i: number) { return this.sessione.key(i); }
  getItem(k: string) { return this.sessione.getItem(k); }
  setItem(k: string, v: string) { if (!k.startsWith(BOZZE)) this.sessione.setItem(k, v); }
  removeItem(k: string) { this.sessione.removeItem(k); }
  clear() { this.sessione.clear(); }
}

try {
  Object.defineProperty(window, 'localStorage', { configurable: true, value: new MemoriaProva(window.sessionStorage) });
} catch {
  /* memoria del browser bloccata: l'app sa già farne a meno */
}
