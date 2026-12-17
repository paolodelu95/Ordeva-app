import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderEmailTemplate, getEmailTemplatePresets, type EmailTemplateTipo } from './email-template.ts';
import { normalizeWhatsAppPhone, buildWhatsAppUrl } from './whatsapp.ts';

describe('renderEmailTemplate', () => {
  it('sostituisce tutti i segnaposto noti e pulisce quelli mancanti', () => {
    const out = renderEmailTemplate(
      'Gentile {{cliente}}, ecco la fattura n. {{numero}} ({{totale}}) — {{azienda}}{{ignoto}}',
      { cliente: 'Alfa S.r.l.', numero: '2026/0012', totale: '1.220,00 €', azienda: 'Ordeva' },
    );
    assert.equal(out, 'Gentile Alfa S.r.l., ecco la fattura n. 2026/0012 (1.220,00 €) — Ordeva');
  });

  it('fornisce almeno 3 esempi precompilati (formale, cordiale, breve) per ogni tipo documento', () => {
    const tipi: EmailTemplateTipo[] = ['fattura', 'preventivo', 'ddt', 'ordine', 'nota_credito', 'sollecito'];
    const vars = {
      cliente: 'Alfa S.r.l.',
      numero: '2026/0012',
      data: '17/12/2026',
      totale: '1.220,00 €',
      scadenza: '16/01/2027',
      residuo: '610,00 €',
      azienda: 'Ordeva S.r.l.',
    };
    for (const tipo of tipi) {
      const presets = getEmailTemplatePresets(tipo);
      assert.ok(presets.length >= 3, `attesi >=3 preset per ${tipo}`);
      for (const p of presets) {
        const subj = renderEmailTemplate(p.oggetto, vars);
        const body = renderEmailTemplate(p.corpo, vars);
        assert.ok(!subj.includes('{{'), `segnaposto non risolto in oggetto ${tipo}/${p.id}: ${subj}`);
        assert.ok(!body.includes('{{'), `segnaposto non risolto in corpo ${tipo}/${p.id}: ${body}`);
        assert.ok(body.includes('Alfa S.r.l.'));
      }
    }
    assert.equal(getEmailTemplatePresets('sollecito').length, 4);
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
