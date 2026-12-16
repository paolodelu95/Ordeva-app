import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { httpErrorMessage, isBulkError } from './http-error.ts';

describe('http-error utilities', () => {
  it('estrae il messaggio più specifico da errori annidati o ricade sul fallback', () => {
    assert.equal(httpErrorMessage({ error: { error: 'Numero duplicato' } }, 'Fallback'), 'Numero duplicato');
    assert.equal(httpErrorMessage({ error: { message: 'Validazione fallita' } }, 'Fallback'), 'Validazione fallita');
    assert.equal(httpErrorMessage({ error: 'Testo diretto' }, 'Fallback'), 'Testo diretto');
    assert.equal(httpErrorMessage(new Error('Rete assente'), 'Fallback'), 'Rete assente');
    assert.equal(httpErrorMessage(null, 'Fallback'), 'Fallback');
    assert.equal(httpErrorMessage({}, 'Fallback'), 'Fallback');
  });

  it('distingue gli esiti bulk falliti da quelli riusciti', () => {
    assert.equal(isBulkError({ __error: new Error('ko') }), true);
    assert.equal(isBulkError({ id: 1 }), false);
    assert.equal(isBulkError(null), false);
  });
});
