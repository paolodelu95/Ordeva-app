import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodificaTesto, isFileTesto } from './testo-file.ts';

const enc = new TextEncoder();

describe('decodificaTesto', () => {
  it('legge UTF-8 con accenti', () => {
    assert.equal(decodificaTesto(enc.encode('Caffè;Città')), 'Caffè;Città');
  });
  it('toglie il BOM UTF-8 così la prima colonna resta "Codice"', () => {
    const conBom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('Codice;Prezzo')]);
    assert.equal(decodificaTesto(conBom), 'Codice;Prezzo');
  });
  it('ripiega su Windows-1252 per i CSV salvati da Excel', () => {
    // "Caffè €" in Windows-1252: è = 0xE8, € = 0x80 (non è UTF-8 valido)
    const cp1252 = new Uint8Array([0x43, 0x61, 0x66, 0x66, 0xe8, 0x20, 0x80]);
    assert.equal(decodificaTesto(cp1252), 'Caffè €');
  });
});

describe('isFileTesto', () => {
  it('riconosce CSV/TSV per estensione o tipo, non gli Excel', () => {
    assert.equal(isFileTesto('listino.CSV', ''), true);
    assert.equal(isFileTesto('dati.tsv', ''), true);
    assert.equal(isFileTesto('senza-estensione', 'text/csv'), true);
    assert.equal(isFileTesto('prodotti.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), false);
    assert.equal(isFileTesto('vecchio.xls', 'application/vnd.ms-excel'), false);
  });
});
