import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  byteDaBase64,
  citaTesto,
  costruisciSrcdoc,
  destinatariRispondiTutti,
  dividiIndirizzi,
  emailValida,
  estraiIndirizzo,
  formatDimensione,
  leggiMailto,
  oggettoInoltro,
  oggettoRisposta,
  senzaDoppioni,
} from './pec-posta.ts';

describe('casella PEC: indirizzi', () => {
  it('valida gli indirizzi in modo essenziale', () => {
    assert.equal(emailValida('mario.rossi@pec.it'), true);
    assert.equal(emailValida('  a@b.it '), true);
    assert.equal(emailValida('mario@pec'), false);
    assert.equal(emailValida('Mario <m@x.it>'), false);
    assert.equal(emailValida('m @x.it'), false);
    assert.equal(emailValida(''), false);
  });

  it('estrae e divide gli indirizzi, togliendo i doppioni', () => {
    assert.equal(estraiIndirizzo('Mario Rossi <Mario@X.it>'), 'mario@x.it');
    assert.equal(estraiIndirizzo(' a@b.it '), 'a@b.it');
    assert.deepEqual(dividiIndirizzi('a@b.it, c@d.it;e@f.it  '), ['a@b.it', 'c@d.it', 'e@f.it']);
    assert.deepEqual(senzaDoppioni(['A@b.it', 'a@b.it', 'c@d.it'], ['c@d.it']), ['a@b.it']);
  });

  it('rispondi a tutti: mittente in A, gli altri in Cc, senza il nostro indirizzo', () => {
    const r = destinatariRispondiTutti(
      {
        da: 'Fornitore <forn@pec.it>',
        daIndirizzo: 'forn@pec.it',
        a: ['Noi <noi@pec.it>', 'altro@pec.it', 'FORN@pec.it'],
        cc: ['terzo@pec.it', 'altro@pec.it'],
      },
      'NOI@pec.it',
    );
    assert.deepEqual(r, { a: ['forn@pec.it'], cc: ['altro@pec.it', 'terzo@pec.it'] });
  });
});

describe('casella PEC: oggetti e citazioni', () => {
  it('non raddoppia Re: e I:', () => {
    assert.equal(oggettoRisposta('Fattura 12'), 'Re: Fattura 12');
    assert.equal(oggettoRisposta('RE: Fattura 12'), 'RE: Fattura 12');
    assert.equal(oggettoRisposta('R: Fattura'), 'R: Fattura');
    assert.equal(oggettoInoltro('Fattura 12'), 'I: Fattura 12');
    assert.equal(oggettoInoltro('Fwd: Fattura'), 'Fwd: Fattura');
    assert.equal(oggettoInoltro('i: x'), 'i: x');
  });

  it('cita ogni riga con "> "', () => {
    assert.equal(citaTesto('uno\r\n\ndue'), '> uno\n>\n> due');
  });
});

describe('casella PEC: allegati e mailto', () => {
  it('calcola i byte da base64 e li formatta', () => {
    assert.equal(byteDaBase64('YWJj'), 3);
    assert.equal(byteDaBase64('YWI='), 2);
    assert.equal(byteDaBase64('YQ=='), 1);
    assert.equal(byteDaBase64(''), 0);
    assert.equal(formatDimensione(500), '500 B');
    assert.equal(formatDimensione(2048), '2 KB');
    assert.equal(formatDimensione(1.5 * 1024 * 1024, 'it-IT'), '1,5 MB');
  });

  it('legge un mailto con destinatari, cc, oggetto e corpo', () => {
    assert.deepEqual(leggiMailto('mailto:a@b.it?cc=c@d.it&subject=Ciao%20a%20te&body=riga1%0Ariga2'), {
      a: ['a@b.it'],
      cc: ['c@d.it'],
      oggetto: 'Ciao a te',
      testo: 'riga1\nriga2',
    });
    assert.equal(leggiMailto('https://x.it'), null);
  });
});

describe('casella PEC: documento isolato', () => {
  it('mette la CSP prima del contenuto e apre le immagini esterne solo su richiesta', () => {
    const chiuso = costruisciSrcdoc('<html><head><meta http-equiv="x"></head><body>ciao</body></html>');
    assert.ok(chiuso.startsWith('<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"'));
    assert.ok(chiuso.indexOf('Content-Security-Policy') < chiuso.indexOf('ciao'));
    assert.match(chiuso, /default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:/);
    assert.doesNotMatch(chiuso, /https:/);
  });
});
