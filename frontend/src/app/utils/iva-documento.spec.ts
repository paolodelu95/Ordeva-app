import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IvaDocumento } from './iva-documento.ts';

const aliquote = [
  { id: 1, nome: 'Esente', valore: 0, codice: 'E10', categoria: 'N4: Esente', attiva: true },
  { id: 3, nome: '10%', valore: 10, codice: '10', categoria: 'Imponibile', attiva: true },
  { id: 4, nome: '22%', valore: 22, codice: '22', categoria: 'Imponibile', attiva: true },
  { id: 17, nome: '22% split', valore: 22, codice: '22sp', categoria: 'Split payment', attiva: true },
  { id: 18, nome: '10% split', valore: 10, codice: '10sp', categoria: 'Split payment', attiva: true },
  { id: 42, nome: 'Rev. charge', valore: 0, codice: 'R17a', categoria: 'N6.3', attiva: true },
];
const prodotti = [{ id: 7, iva: 10 }, { id: 8, iva: 22 }];
const documento = (aliquotaIvaId?: number | null) => {
  const iva = new IvaDocumento();
  iva.cambia({ aliquote, cliente: aliquotaIvaId === undefined ? null : { aliquotaIvaId } });
  return iva;
};

describe('aliquota di una riga', () => {
  it('senza aliquota del cliente vale quella del prodotto', () => {
    assert.deepEqual(documento().perProdotto(10), { iva: 10, codiceIva: '10' });
    assert.deepEqual(documento(null).perProdotto(22), { iva: 22, codiceIva: '22' });
    assert.deepEqual(documento().perProdotto(undefined), { iva: 22, codiceIva: '22' });
  });

  it("il 22% del cliente non alza un prodotto al 10% o esente", () => {
    assert.deepEqual(documento(4).perProdotto(10), { iva: 10, codiceIva: '10' });
    assert.equal(documento(4).perProdotto(0).iva, 0);
  });

  it('reverse charge e aliquote agevolate del cliente valgono su tutti i prodotti', () => {
    assert.deepEqual(documento(42).perProdotto(22), { iva: 0, codiceIva: 'R17a' });
    assert.deepEqual(documento(42).perProdotto(10), { iva: 0, codiceIva: 'R17a' });
    assert.deepEqual(documento(3).perProdotto(22), { iva: 10, codiceIva: '10' });
  });

  it('split payment: la percentuale è del prodotto, il codice della scissione', () => {
    assert.deepEqual(documento(17).perProdotto(10), { iva: 10, codiceIva: '10sp' });
    assert.deepEqual(documento(17).perProdotto(22), { iva: 22, codiceIva: '22sp' });
    assert.deepEqual(documento(17).perProdotto(0), { iva: 0, codiceIva: 'E10' });
  });

  it('aliquota del cliente non più attiva: si torna a quella del prodotto', () => {
    assert.equal(documento(999).perProdotto(10).iva, 10);
  });
});

describe('cambio di cliente a righe già scritte', () => {
  const riga = (extra: object) => ({ descrizione: 'x', quantita: 1, prezzo: 1, iva: 22, ...extra });

  it('aggiorna le righe automatiche, col prodotto e senza', () => {
    const righe = [riga({ prodottoId: 7, iva: 10 }), riga({}), riga({ prodottoId: 8, codiceIva: '22' })];
    const iva = documento();
    iva.cambia({ cliente: { aliquotaIvaId: 42 } }, righe, prodotti);
    assert.deepEqual(righe.map(r => [r.iva, (r as { codiceIva?: string }).codiceIva]), [[0, 'R17a'], [0, 'R17a'], [0, 'R17a']]);
    iva.cambia({ cliente: null }, righe, prodotti);
    assert.deepEqual(righe.map(r => r.iva), [10, 22, 22]);
  });

  it('non tocca le aliquote cambiate a mano, le note e i prodotti sconosciuti', () => {
    const righe = [riga({ prodottoId: 8, iva: 4 }), riga({ tipo: 'NOTA', quantita: 0, iva: 0 }), riga({ prodottoId: 99 })];
    documento().cambia({ cliente: { aliquotaIvaId: 42 } }, righe, prodotti);
    assert.deepEqual(righe.map(r => r.iva), [4, 0, 22]);
  });

  it("vale anche quando le aliquote arrivano dopo il cliente", () => {
    const righe = [riga({})];
    const iva = new IvaDocumento();
    iva.cambia({ cliente: { aliquotaIvaId: 42 } }, righe, prodotti);
    assert.equal(righe[0].iva, 22);
    iva.cambia({ aliquote }, righe, prodotti);
    assert.equal(righe[0].iva, 0);
  });
});

describe('prodotto creato da una riga', () => {
  it("in catalogo va l'aliquota ordinaria, non l'esenzione del cliente", () => {
    assert.equal(documento(42).perCatalogo({ iva: 0, codiceIva: 'R17a' }), 22);
    assert.equal(documento(42).perCatalogo({ iva: 4 }), 4);
    assert.equal(documento().perCatalogo({ iva: 0 }), 0);
  });
});
