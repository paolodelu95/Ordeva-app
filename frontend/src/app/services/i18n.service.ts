import { Injectable, signal } from '@angular/core';
import { lsGet, lsSet } from '../utils/safe-storage';

export type Lang = 'it' | 'en' | 'fr' | 'de' | 'es';
export const LANGS: Lang[] = ['it', 'en', 'fr', 'de', 'es'];

type Dict = Record<string, string>;

const LOADERS: Record<Lang, () => Promise<Dict>> = {
  it: () => import('../i18n/it').then(m => m.IT),
  en: () => import('../i18n/en').then(m => m.EN),
  fr: () => import('../i18n/fr').then(m => m.FR),
  de: () => import('../i18n/de').then(m => m.DE),
  es: () => import('../i18n/es').then(m => m.ES),
};

/**
 * Traduzioni dell'interfaccia, cambiabili a runtime e caricate **on-demand**:
 * all'avvio (via `provideAppInitializer`) si scarica solo il chunk della lingua
 * attiva (~280 KB invece di 1,5 MB per tutte e cinque insieme); le altre vengono
 * caricate solo quando l'utente cambia lingua da Impostazioni.
 *
 * La parità delle chiavi fra le cinque lingue è garantita da `scripts/ui-guard.sh`.
 * Scelta persistita in localStorage; `lang()` è `null` finché l'utente non ha
 * mai scelto (usato dal primo avvio per capire se mostrare il selettore).
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly KEY = 'ui-lang';
  private readonly cache = new Map<Lang, Dict>();
  private readonly inFlight = new Map<Lang, Promise<Dict>>();

  readonly lang = signal<Lang | null>(this.read());
  /** Dizionario della lingua corrente; aggiornato appena il chunk termina il caricamento. */
  readonly dict = signal<Dict>({});

  constructor() {
    this.applicaLangAlDocumento();
  }

  /** Precarica la lingua attiva prima del primo render (chiamato da `provideAppInitializer`). */
  async init(): Promise<void> {
    await this.load(this.effective());
  }

  private async load(l: Lang): Promise<Dict> {
    const cached = this.cache.get(l);
    if (cached) {
      if (this.effective() === l) this.dict.set(cached);
      return cached;
    }
    let pending = this.inFlight.get(l);
    if (!pending) {
      pending = LOADERS[l]()
        .then(d => {
          this.cache.set(l, d);
          this.inFlight.delete(l);
          return d;
        })
        .catch(err => {
          this.inFlight.delete(l);
          throw err;
        });
      this.inFlight.set(l, pending);
    }
    const loaded = await pending;
    if (this.effective() === l) this.dict.set(loaded);
    return loaded;
  }

  private read(): Lang | null {
    const saved = lsGet(this.KEY);
    return (LANGS as string[]).includes(saved || '') ? (saved as Lang) : null;
  }

  /**
   * Allinea `<html lang>` alla lingua scelta: era fisso a "it" anche con
   * l'interfaccia in tedesco o spagnolo. Lo leggono le tecnologie assistive e la
   * sillabazione del browser.
   *
   * Non cambia il formato dei campi `<input type="date">`: quelli seguono la
   * lingua del browser (nel desktop, quella del sistema operativo), non questa.
   */
  private applicaLangAlDocumento() {
    try {
      document.documentElement.lang = this.effective();
    } catch { /* fuori dal browser (test, SSR): irrilevante */ }
  }

  /** Lingua effettiva per le traduzioni: quella scelta, o italiano finché non si sceglie. */
  private effective(): Lang {
    return this.lang() ?? 'it';
  }

  setLang(v: Lang) {
    lsSet(this.KEY, v);
    this.lang.set(v);
    this.applicaLangAlDocumento();
    void this.load(v);
  }

  /**
   * Traduce `key`; interpola eventuali `{{param}}` con `params`. Se la lingua
   * corrente non ha quella chiave, ricade sull'italiano se già in cache; se
   * manca anche lì, ritorna la chiave stessa (così una stringa non tradotta si
   * nota subito invece di sparire silenziosamente).
   */
  t(key: string, params?: Record<string, string | number>): string {
    const l = this.effective();
    const cur = this.dict();
    const active = this.cache.get(l) ?? cur;
    let str = active[key] ?? this.cache.get('it')?.[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        str = str.replace(new RegExp(`{{\\s*${k}\\s*}}`, 'g'), String(v));
      }
    }
    return str;
  }

  /**
   * Variante pluralizzata di `t()`: sceglie `${key}.one` per n===1, altrimenti
   * `${key}.other`, e passa `n` come parametro `{{n}}` oltre a `params`.
   */
  tn(key: string, n: number, params?: Record<string, string | number>): string {
    const suffix = n === 1 ? 'one' : 'other';
    return this.t(`${key}.${suffix}`, { n, ...params });
  }
}
