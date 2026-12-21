/**
 * Prende il posto della rete nella PROVA ONLINE: ogni `/api/…` trova risposta nel
 * browser (memoria.ts), tutto il resto — file dell'app — passa al backend HTTP vero.
 */
import { HttpBackend, HttpErrorResponse, HttpEvent, HttpRequest, HttpResponse, HttpXhrBackend } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, delay, of, throwError, timer, switchMap } from 'rxjs';
import { avvisaSpenta } from './barra';
import { ErroreProva, NonDisponibileInProva } from './dati';
import { rispondi } from './memoria';

const ATTESA_MS = 60;
const perApi = (url: string) => /^(https?:\/\/[^/]+)?\/?api\//.test(url);

const messaggioDi = (e: unknown) => (e as Error).message;

@Injectable()
export class BackendProva implements HttpBackend {
  private rete = inject(HttpXhrBackend);

  handle(req: HttpRequest<unknown>): Observable<HttpEvent<unknown>> {
    if (!perApi(req.url)) return this.rete.handle(req);
    try {
      const body = rispondi(req.method, req.urlWithParams, req.body);
      return of(new HttpResponse({ status: 200, url: req.url, body })).pipe(delay(ATTESA_MS));
    } catch (e) {
      const spenta = e instanceof NonDisponibileInProva;
      const previsto = spenta || e instanceof ErroreProva;
      if (spenta) avvisaSpenta(messaggioDi(e));
      if (!previsto) console.error(e);
      const messaggio = previsto ? messaggioDi(e) : 'Questa operazione non è riuscita nella prova online.';
      const errore = new HttpErrorResponse({ status: 400, statusText: 'Prova online', url: req.url, error: { error: messaggio } });
      // Alcune schermate mostrano `message` invece del testo del server.
      Object.defineProperty(errore, 'message', { value: messaggio });
      return timer(ATTESA_MS).pipe(switchMap(() => throwError(() => errore)));
    }
  }
}

/** I pochi punti dell'app che usano `fetch` al posto di HttpClient. */
export function installaFetchProva(): void {
  const vera = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/healthz')) return Response.json({ ok: true, version: '' });
    if (!perApi(url)) return vera(input, init);
    try {
      return Response.json(rispondi(init?.method ?? 'GET', url, null));
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 400 });
    }
  };
}
