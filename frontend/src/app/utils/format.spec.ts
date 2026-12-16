import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fmtDataOra, fmtEuro, fmtImporto, localeForLang } from './format.ts';

describe('format utilities', () => {
  it('mappa correttamente tutte le 5 lingue con fallback a it-IT', () => {
    assert.equal(localeForLang('it'), 'it-IT');
    assert.equal(localeForLang('en'), 'en-US');
    assert.equal(localeForLang('fr'), 'fr-FR');
    assert.equal(localeForLang('de'), 'de-DE');
    assert.equal(localeForLang('es'), 'es-ES');
    assert.equal(localeForLang(undefined), 'it-IT');
    assert.equal(localeForLang('xx'), 'it-IT');
  });

  it('formatta importi numerici e valute gestendo NaN e 0', () => {
    assert.match(fmtImporto(1234.5, 'it'), /1\.?234,50/);
    assert.equal(fmtImporto(1234.5, 'en'), '1,234.50');
    assert.equal(fmtImporto(Number.NaN, 'en'), '0.00');

    const eurIt = fmtEuro(42.5, 'it');
    assert.ok(eurIt.includes('42,50') && eurIt.includes('€'), `atteso formato Euro IT, ottenuto: ${eurIt}`);
    const eurZeroDec = fmtEuro(1500, 'en', 0);
    assert.ok(eurZeroDec.includes('1,500') && eurZeroDec.includes('€'), `atteso €1,500, ottenuto: ${eurZeroDec}`);
  });

  it('formatta date ISO, timestamp SQLite e valori vuoti', () => {
    assert.equal(fmtDataOra(null), '');
    assert.equal(fmtDataOra(''), '');
    assert.equal(fmtDataOra('non-una-data'), 'non-una-data');
    const sqlite = fmtDataOra('2026-09-22 14:30:00', 'it', true);
    assert.match(sqlite, /\d{2}\/\d{2}\/26/);
    const iso = fmtDataOra('2026-09-22T14:30:00Z', 'it', false);
    assert.match(iso, /\d{2}\/\d{2}\/2026/);
  });
});
