/** Tipi e helper leggeri per evitare `any` ripetitivi su errori HTTP, bulk e filtri vista. */

export interface HttpLikeError {
  message?: string;
  error?: { error?: string; message?: string } | string;
}

/** Estrae un messaggio leggibile da un errore HttpClient / RxJS / Error. */
export function httpErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.trim() || fallback;
  const e = err as HttpLikeError;
  if (typeof e.error === 'string' && e.error.trim()) return e.error.trim();
  if (e.error && typeof e.error === 'object') {
    const nested = e.error.error || e.error.message;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  if (typeof e.message === 'string' && e.message.trim()) return e.message.trim();
  return fallback;
}

export interface BulkErrorItem<T = unknown> {
  __error: unknown;
  item?: T;
}

export function isBulkError(v: unknown): v is BulkErrorItem {
  return !!v && typeof v === 'object' && '__error' in v;
}

export interface DocumentViewState {
  filtroAnni?: number[];
  filtroMesi?: number[];
  filtroClienti?: number[];
  filtroStati?: string[];
  filtroDaPagare?: boolean;
  filtroDaFatturare?: boolean;
  sortActive?: string | null;
  sortDir?: 'asc' | 'desc' | '';
}
