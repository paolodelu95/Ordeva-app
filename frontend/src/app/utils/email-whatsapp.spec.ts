import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderEmailTemplate } from './email-template.ts';
import { normalizeWhatsAppPhone, buildWhatsAppUrl } from './whatsapp.ts';

describe('renderEmailTemplate', () => {
  it('sostituisce tutti i segnaposto noti e pulisce quelli mancanti', () => {
    const out = renderEmailTemplate(
      'Gentile {{cliente}}, ecco la fattura n. {{numero}} ({{totale}}) — {{azienda}}{{ignoto}}',
      { cliente: 'Alfa S.r.l.', numero: '2026/0012', totale: '1.220,00 €', azienda: 'Ordeva' },
    );
    assert.equal(out, 'Gentile Alfa S.r.l., ecco la fattura n. 2026/0012 (1.220,00 €) — Ordeva');
  });
});

describe('WhatsApp helpers', () => {
  it('normalizza numeri italiani, prefissi +39 e 0039', () => {
    assert.equal(normalizeWhatsAppPhone('333 123-4567'), '393331234567');
    assert.equal(normalizeWhatsAppPhone('+39 333 123 4567'), '393331234567');
    assert.equal(normalizeWhatsAppPhone('0039 02 1234567'), '39021234567');
    assert.equal(normalizeWhatsAppPhone('+41 79 123 45 67'), '41791234567');
    assert.equal(normalizeWhatsAppPhone(''), '');
  });

  it('genera URL wa.me con o senza numero', () => {
    assert.equal(
      buildWhatsAppUrl('333 1234567', 'Ciao! Fattura 2026/1'),
      'https://wa.me/393331234567?text=Ciao!%20Fattura%202026%2F1',
    );
    assert.equal(
      buildWhatsAppUrl('', 'Ciao'),
      'https://wa.me/?text=Ciao',
    );
  });
});
