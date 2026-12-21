/**
 * Avvio della PROVA ONLINE pubblicata su ordeva.it/prova (configurazione `demo`).
 *
 * È l'app di produzione (`appConfig`) con tre sole differenze: le chiamate al motore
 * trovano risposta nel browser, gli indirizzi stanno dopo il `#` (il sito è statico e
 * non sa reindirizzare /prova/fatture), niente service worker.
 */
import './demo/memoria-browser';
import 'zone.js';
import { ApplicationConfig, mergeApplicationConfig } from '@angular/core';
import { HashLocationStrategy, LocationStrategy } from '@angular/common';
import { HttpBackend } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideServiceWorker } from '@angular/service-worker';
import { App } from './app/app';
import { appConfig } from './app/app.config';
import { BackendProva, installaFetchProva } from './demo/backend-prova';
import { chiudiUscite } from './demo/esterni';

installaFetchProva();
chiudiUscite();

const prova: ApplicationConfig = {
  providers: [
    { provide: HttpBackend, useClass: BackendProva },
    { provide: LocationStrategy, useClass: HashLocationStrategy },
    provideServiceWorker('ngsw-worker.js', { enabled: false }),
  ],
};

document.getElementById('prova-ricomincia')?.addEventListener('click', () => {
  sessionStorage.clear();
  history.replaceState(null, '', location.pathname);
  location.reload();
});

bootstrapApplication(App, mergeApplicationConfig(appConfig, prova)).catch((err) => console.error(err));
