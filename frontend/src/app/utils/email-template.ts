/**
 * Sostituisce i segnaposto `{{chiave}}` in un template email o WhatsApp.
 * I segnaposto sconosciuti o vuoti vengono lasciati puliti (stringa vuota).
 */
export const EMAIL_TEMPLATE_PLACEHOLDERS = [
  '{{cliente}}',
  '{{numero}}',
  '{{data}}',
  '{{totale}}',
  '{{scadenza}}',
  '{{residuo}}',
  '{{azienda}}',
] as const;

export type EmailTemplateTipo =
  | 'fattura'
  | 'preventivo'
  | 'ddt'
  | 'ordine'
  | 'nota_credito'
  | 'sollecito';

export type EmailPresetTone = 'formale' | 'cordiale' | 'breve' | 'fermo';

export interface EmailTemplatePreset {
  id: EmailPresetTone;
  labelKey: string;
  icon: string;
  oggetto: string;
  corpo: string;
}

const PRESETS: Record<EmailTemplateTipo, EmailTemplatePreset[]> = {
  fattura: [
    {
      id: 'formale',
      labelKey: 'impostazioni.email.preset.formale',
      icon: 'business_center',
      oggetto: 'Trasmissione Fattura n. {{numero}} del {{data}} – {{azienda}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'con la presente trasmettiamo in allegato copia di cortesia della Fattura n. {{numero}}, emessa in data {{data}}, per un importo complessivo pari a {{totale}}.\n' +
        'Restiamo a completa disposizione per eventuali chiarimenti amministrativi.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'cordiale',
      labelKey: 'impostazioni.email.preset.cordiale',
      icon: 'handshake',
      oggetto: 'Fattura n. {{numero}} del {{data}} – {{azienda}}',
      corpo:
        'Buongiorno {{cliente}},\n' +
        'in allegato trovi la Fattura n. {{numero}} del {{data}} per un totale di {{totale}}.\n' +
        'Grazie come sempre per la collaborazione, restiamo a disposizione per qualsiasi necessità.\n\n' +
        'Un cordiale saluto,\n{{azienda}}',
    },
    {
      id: 'breve',
      labelKey: 'impostazioni.email.preset.breve',
      icon: 'bolt',
      oggetto: 'Fattura {{numero}} – {{azienda}}',
      corpo:
        'Ciao {{cliente}}, ecco la Fattura n. {{numero}} del {{data}} ({{totale}}). ' +
        'Per qualsiasi dubbio scrivici pure!\n{{azienda}}',
    },
  ],
  preventivo: [
    {
      id: 'formale',
      labelKey: 'impostazioni.email.preset.formale',
      icon: 'business_center',
      oggetto: 'Offerta commerciale / Preventivo n. {{numero}} – {{azienda}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'facendo seguito alla Vs. cortese richiesta, trasmettiamo in allegato il Preventivo n. {{numero}} del {{data}} per un importo complessivo di {{totale}}.\n' +
        'Restiamo a disposizione per ogni approfondimento tecnico o commerciale e per eventuale conferma d\'ordine.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'cordiale',
      labelKey: 'impostazioni.email.preset.cordiale',
      icon: 'handshake',
      oggetto: 'Preventivo n. {{numero}} – {{azienda}}',
      corpo:
        'Buongiorno {{cliente}},\n' +
        'come d\'accordo ti inviamo il Preventivo n. {{numero}} del {{data}} (totale {{totale}}).\n' +
        'Dacci pure un riscontro se desideri apportare modifiche o procedere con l\'ordine: siamo a disposizione!\n\n' +
        'Un cordiale saluto,\n{{azienda}}',
    },
    {
      id: 'breve',
      labelKey: 'impostazioni.email.preset.breve',
      icon: 'bolt',
      oggetto: 'Preventivo {{numero}} – {{azienda}}',
      corpo:
        'Ciao {{cliente}}, ti giro il Preventivo n. {{numero}} ({{totale}}). ' +
        'Fammi sapere cosa ne pensi o se vuoi modificarlo!\n{{azienda}}',
    },
  ],
  ddt: [
    {
      id: 'formale',
      labelKey: 'impostazioni.email.preset.formale',
      icon: 'business_center',
      oggetto: 'Documento di trasporto n. {{numero}} del {{data}} – {{azienda}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'trasmettiamo in allegato il Documento di trasporto n. {{numero}} del {{data}}, relativo alla merce in consegna.\n' +
        'Vi preghiamo di verificare l\'integrità dei colli al momento del ricevimento.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'cordiale',
      labelKey: 'impostazioni.email.preset.cordiale',
      icon: 'handshake',
      oggetto: 'DDT n. {{numero}} del {{data}} – {{azienda}}',
      corpo:
        'Buongiorno {{cliente}},\n' +
        'ti inviamo il Documento di trasporto n. {{numero}} del {{data}} per la consegna in partenza.\n' +
        'Per qualsiasi informazione sulla spedizione scrivici pure.\n\n' +
        'Un cordiale saluto,\n{{azienda}}',
    },
    {
      id: 'breve',
      labelKey: 'impostazioni.email.preset.breve',
      icon: 'bolt',
      oggetto: 'DDT {{numero}} – {{azienda}}',
      corpo:
        'Ciao {{cliente}}, la merce è pronta / in consegna: ecco il DDT n. {{numero}} del {{data}}.\n{{azienda}}',
    },
  ],
  ordine: [
    {
      id: 'formale',
      labelKey: 'impostazioni.email.preset.formale',
      icon: 'business_center',
      oggetto: 'Conferma d\'ordine n. {{numero}} del {{data}} – {{azienda}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'con la presente confermiamo il ricevimento dell\'Ordine n. {{numero}} del {{data}} per un totale di {{totale}}.\n' +
        'Sarà nostra cura aggiornarVi tempestivamente sulle tempistiche di evasione.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'cordiale',
      labelKey: 'impostazioni.email.preset.cordiale',
      icon: 'handshake',
      oggetto: 'Ordine n. {{numero}} confermato – {{azienda}}',
      corpo:
        'Buongiorno {{cliente}},\n' +
        'grazie per il tuo Ordine n. {{numero}} del {{data}} ({{totale}})!\n' +
        'Lo abbiamo preso in carico e ti avviseremo appena pronto per la consegna.\n\n' +
        'Un cordiale saluto,\n{{azienda}}',
    },
    {
      id: 'breve',
      labelKey: 'impostazioni.email.preset.breve',
      icon: 'bolt',
      oggetto: 'Ordine {{numero}} – {{azienda}}',
      corpo:
        'Ciao {{cliente}}, ordine n. {{numero}} ({{totale}}) confermato e in lavorazione! Ti aggiorniamo appena pronto.\n{{azienda}}',
    },
  ],
  nota_credito: [
    {
      id: 'formale',
      labelKey: 'impostazioni.email.preset.formale',
      icon: 'business_center',
      oggetto: 'Trasmissione Nota di credito n. {{numero}} del {{data}} – {{azienda}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'trasmettiamo in allegato copia di cortesia della Nota di credito n. {{numero}} del {{data}}, per un importo pari a {{totale}}.\n' +
        'Restiamo a disposizione per qualsiasi chiarimento contabile.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'cordiale',
      labelKey: 'impostazioni.email.preset.cordiale',
      icon: 'handshake',
      oggetto: 'Nota di credito n. {{numero}} – {{azienda}}',
      corpo:
        'Buongiorno {{cliente}},\n' +
        'come concordato ti inviamo la Nota di credito n. {{numero}} del {{data}} (importo {{totale}}).\n' +
        'Restiamo a disposizione per qualsiasi necessità.\n\n' +
        'Un cordiale saluto,\n{{azienda}}',
    },
    {
      id: 'breve',
      labelKey: 'impostazioni.email.preset.breve',
      icon: 'bolt',
      oggetto: 'Nota di credito {{numero}} – {{azienda}}',
      corpo:
        'Ciao {{cliente}}, ecco la Nota di credito n. {{numero}} del {{data}} ({{totale}}). Per dubbi scrivici pure!\n{{azienda}}',
    },
  ],
  sollecito: [
    {
      id: 'cordiale',
      labelKey: 'impostazioni.email.preset.cordiale',
      icon: 'handshake',
      oggetto: 'Promemoria pagamento – Fattura n. {{numero}}',
      corpo:
        'Buongiorno {{cliente}},\n' +
        'ti scriviamo un breve promemoria per la Fattura n. {{numero}} del {{data}} (scadenza {{scadenza}}), con un importo residuo di {{residuo}}.\n' +
        'Se hai già disposto il pagamento ignora pure questo messaggio, altrimenti appena riesci dacci un riscontro. Grazie mille!\n\n' +
        'Un cordiale saluto,\n{{azienda}}',
    },
    {
      id: 'formale',
      labelKey: 'impostazioni.email.preset.formale',
      icon: 'business_center',
      oggetto: 'Sollecito di pagamento – Fattura n. {{numero}} del {{data}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'da una verifica contabile risulta ancora scoperto l\'importo di {{residuo}} relativo alla Fattura n. {{numero}} del {{data}} (scadenza {{scadenza}}).\n' +
        'Qualora il saldo fosse già stato effettuato, Vi preghiamo di non tenere conto della presente e di inviarci cortesemente copia della contabile; in caso contrario, Vi invitiamo a provvedere quanto prima.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'fermo',
      labelKey: 'impostazioni.email.preset.fermo',
      icon: 'priority_high',
      oggetto: 'Secondo sollecito di pagamento – Fattura n. {{numero}}',
      corpo:
        'Spett.le {{cliente}},\n' +
        'nonostante il nostro precedente avviso, la Fattura n. {{numero}} del {{data}} (scaduta il {{scadenza}}) risulta tuttora insoluta per un importo residuo di {{residuo}}.\n' +
        'Vi invitiamo pertanto a regolarizzare la posizione entro 5 giorni lavorativi dal ricevimento della presente, trasmettendo copia del bonifico.\n\n' +
        'Distinti saluti,\n{{azienda}}',
    },
    {
      id: 'breve',
      labelKey: 'impostazioni.email.preset.breve',
      icon: 'bolt',
      oggetto: 'Promemoria Fattura {{numero}} – {{azienda}}',
      corpo:
        'Ciao {{cliente}}, piccolo promemoria per la Fattura n. {{numero}} del {{data}} (residuo {{residuo}}). ' +
        'Se hai già saldato, grazie e scusa il disturbo!\n{{azienda}}',
    },
  ],
};

export function getEmailTemplatePresets(tipo: EmailTemplateTipo): EmailTemplatePreset[] {
  return PRESETS[tipo] ?? [];
}

export function renderEmailTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    const v = vars[key];
    return v == null ? '' : String(v);
  });
}
