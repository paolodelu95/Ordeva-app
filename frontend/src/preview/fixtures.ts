/**
 * Dati finti per la GALLERIA SCHERMATE (harness di anteprima).
 *
 * NON fa parte dell'app di produzione: viene compilato solo dalla configurazione
 * `preview` (vedi angular.json). Serve a rispondere a tutte le chiamate `/api/…`
 * senza backend, così ogni schermata è ispezionabile su qualsiasi macchina.
 *
 * Tre stati, scelti dalla galleria (§3 di docs/UI-UX-QUALITY-WORKFLOW.md):
 *   empty       → tutte le collezioni vuote        (per vedere gli empty state)
 *   full        → ~200 righe con casi limite       (per vedere overflow e lentezze)
 *   error       → dati pieni, ma OGNI scrittura fallisce  (per vedere se l'app lo dice)
 *   error-load  → ogni lettura fallisce            (per vedere la gestione del fetch fallito)
 *
 * I dati sono DETERMINISTICI (PRNG con seed fisso): gli screenshot prima/dopo sono
 * confrontabili perché due esecuzioni producono esattamente le stesse righe.
 */

export type PreviewState = 'empty' | 'full' | 'error' | 'error-load';

/** Quante righe genera lo stato `full`: abbastanza da rendere evidenti i problemi di scroll. */
let N = 200;

/** Casi limite (nomi lunghissimi, importi fuori scala): servono alla galleria, non a chi prova l'app sul sito. */
let casiLimite = true;

/** Dati per la prova online (src/demo): meno righe e senza casi limite. Va chiamata prima di ogni `risolvi`. */
export function preparaDatiProva(): void {
  N = 80;
  casiLimite = false;
}

// ── PRNG deterministico (mulberry32) ─────────────────────────────────────────
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, arr: T[]): T => arr[Math.floor(r() * arr.length)];
/** Dominio inventato: `.example` è riservato, nessuna email finta può arrivare a qualcuno. */
const dominio = (nome: string) => `${nome.toLowerCase().replace(/\s+/g, '')}.example`;
/** Prefisso "000": non esiste, così un numero finto non è mai quello di qualcuno. */
const telefonoFinto = (r: () => number) => `000 ${1000000 + Math.floor(r() * 8999999)}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

// ── Vocabolario realistico (italiano, settore edile/commerciale) ─────────────
const FORME = ['S.r.l.', 'S.p.A.', 'S.n.c.', 'S.a.s.', '& C.', ''];
const COGNOMI = ['Rossi', 'Bianchi', 'Verdi', 'Ferrari', 'Esposito', 'Russo', 'Romano', 'Colombo',
  'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Conti', 'De Luca', 'Costa', 'Giordano', 'Mancini'];
const SETTORI = ['Costruzioni', 'Impianti', 'Servizi', 'Logistica', 'Forniture', 'Edilizia',
  'Termoidraulica', 'Automazioni', 'Arredamenti', 'Manutenzioni'];
const CITTA: [string, string, string][] = [
  ['Milano', 'MI', '20100'], ['Torino', 'TO', '10100'], ['Roma', 'RM', '00100'],
  ['Napoli', 'NA', '80100'], ['Firenze', 'FI', '50100'], ['Bologna', 'BO', '40100'],
  ['Venezia', 'VE', '30100'], ['Bari', 'BA', '70100'], ['Palermo', 'PA', '90100'],
  ['Genova', 'GE', '16100'], ['Verona', 'VR', '37100'], ['Padova', 'PD', '35100'],
];
const MATERIALI = ['Cemento Portland 25kg', 'Mattone forato 8x25x25', 'Rete elettrosaldata 2x3',
  'Trave lamellare abete', 'Pannello isolante EPS 6cm', 'Guaina bituminosa 4mm',
  'Tubo multistrato Ø20', 'Cavo unipolare 2,5mmq', 'Piastrella gres 60x60',
  'Malta cementizia premiscelata', 'Profilo alluminio 40x40', 'Vite autofilettante 4,5x60'];
const SERVIZI = ['Manodopera posa in opera', 'Trasporto e scarico', 'Noleggio ponteggio',
  'Progettazione esecutiva', 'Direzione lavori', 'Smaltimento macerie'];
const CATEGORIE = ['Materiali', 'Servizi', 'Utensili', 'Elettrico', 'Idraulico', 'Ferramenta'];
const UM = ['pz', 'kg', 'm', 'mq', 'h', 'lt'];

/**
 * Casi limite iniettati nelle prime righe di ogni collezione: è lì che si rompono
 * i layout. Sono deliberati — non toglierli "per pulizia".
 */
const NOME_LUNGHISSIMO =
  'Consorzio Nazionale Cooperative Costruzioni e Grandi Opere Infrastrutturali del Mezzogiorno Società Consortile per Azioni';
const IMPORTO_ENORME = 1234567.89;

/**
 * Data relativa a OGGI, in ora locale.
 *
 * Prima partiva da una data fissa (4 settembre 2026) e passava da
 * `toISOString()`: col passare dei mesi "Prossimi 7 giorni", il calendario e
 * lo scadenzario si riempivano di eventi già passati, e il fuso spostava tutto
 * di un giorno. Un'anteprima che mente su quattro schermate non serve a chi ci
 * lavora sopra.
 */
/**
 * P.IVA e codici fiscali con cifra di controllo VALIDA.
 *
 * Dalla 1.3.13 il validatore la verifica: con numeri casuali ogni cliente
 * dell'anteprima risultava non valido e nessuno si poteva più modificare.
 * Un solo `r()` per P.IVA, come prima, così la sequenza casuale — e quindi
 * tutti gli altri dati dell'anteprima — resta identica.
 */
function pivaValida(caso: number): string {
  // Ufficio "000": non esiste, quindi il numero è valido ma non è di nessuno.
  const base = String(Math.floor(caso * 1e7)).padStart(7, '0') + '000';
  let somma = 0;
  for (let i = 0; i < 10; i++) {
    let n = +base[i];
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    somma += n;
  }
  return base + String((10 - (somma % 10)) % 10);
}
const CF_DISPARI_FIX: Record<string, number> = {
  '0': 1, '1': 0, '2': 5, '3': 7, '4': 9, '5': 13, '6': 15, '7': 17, '8': 19, '9': 21,
  A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18,
  N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23,
};
function cfValido(base15: string): string {
  let somma = 0;
  for (let i = 0; i < 15; i++) {
    const c = base15[i];
    somma += i % 2 === 0 ? CF_DISPARI_FIX[c] : (c >= '0' && c <= '9' ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 65);
  }
  return base15 + String.fromCharCode(65 + (somma % 26));
}

/** Configurazione avvisi dell'anteprima (modificabile dalle scritture simulate). */
let notificheAnteprima: any = { avvisoInsolutiDdt: true, avvisoInsolutiFattura: true };

/** Copia "nel database" delle preferenze dell'interfaccia (PreferenzeSyncService). */
let preferenzeAnteprima: Record<string, string> = {};

/**
 * Un backup che arriva da un altro PC: tema scuro e barra in alto, così dopo il
 * ripristino si vede a colpo d'occhio che l'aspetto è tornato quello del backup.
 */
const PREFERENZE_DEL_BACKUP: Record<string, string> = {
  'dark-mode': '1',
  'nav-layout': 'top',
  'ui-density': 'comodo',
};

function iso(daysAgo: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ── Generatori per collezione ────────────────────────────────────────────────

function genClienti(): any[] {
  const r = makeRng(101);
  return Array.from({ length: N }, (_, i) => {
    const [citta, prov, cap] = pick(r, CITTA);
    const nome = casiLimite && i === 0
      ? NOME_LUNGHISSIMO
      : `${pick(r, COGNOMI)} ${pick(r, SETTORI)} ${pick(r, FORME)}`.trim();
    return {
      id: i + 1,
      ragioneSociale: nome,
      // riga 2: anagrafica minima (solo i campi obbligatori) — verifica i fallback "—"
      ...(casiLimite && i === 1 ? {} : {
        email: `info@${dominio(pick(r, COGNOMI))}`,
        telefono: telefonoFinto(r),
        via: `Via ${pick(r, COGNOMI)} ${1 + Math.floor(r() * 180)}`,
        cap, citta, provincia: prov,
        codiceFiscale: cfValido(`RSS${pick(r, COGNOMI).slice(0, 3).toUpperCase()}80A01F205`),
        pec: `pec@${dominio(pick(r, COGNOMI))}`,
        sdi: r() > 0.4 ? 'M5UXCR1' : '0000000',
      }),
      pIva: pivaValida(r()),
      stato: 'IT',
      tipoPagamentoId: 1 + Math.floor(r() * 2),
      aliquotaIvaId: 1,
      listinoId: r() > 0.7 ? 1 : null,
      ultimoAcquisto: r() > 0.2 ? iso(Math.floor(r() * 400)) : null,
      fatturatoAnno: casiLimite && i === 2 ? IMPORTO_ENORME : round2(r() * 90000),
      fattureInsolute: r() > 0.75 ? 1 + Math.floor(r() * 4) : 0,
      ancheFornitore: r() > 0.9,
      agenteId: r() > 0.6 ? 1 : null,
      provvigione: null,
      // righe 4 e 5: anagrafiche nascoste — filtro "Nascosti", badge e ripristino
      nascosto: i === 3 || i === 4,
    };
  });
}

function genFornitori(): any[] {
  const r = makeRng(202);
  return Array.from({ length: N }, (_, i) => {
    const [citta, prov, cap] = pick(r, CITTA);
    return {
      id: i + 1,
      ragioneSociale: casiLimite && i === 0 ? NOME_LUNGHISSIMO : `${pick(r, SETTORI)} ${pick(r, COGNOMI)} ${pick(r, FORME)}`.trim(),
      email: `ordini@${dominio(pick(r, COGNOMI))}`,
      telefono: telefonoFinto(r),
      via: `Via ${pick(r, SETTORI)} ${1 + Math.floor(r() * 90)}`,
      cap, citta, provincia: prov,
      pIva: pivaValida(r()),
      stato: 'IT',
      tipoPagamentoId: 1 + Math.floor(r() * 2),
      // riga 4: fornitore nascosto — filtro "Nascosti", badge e ripristino
      nascosto: i === 3,
    };
  });
}

function genProdotti(): any[] {
  const r = makeRng(303);
  return Array.from({ length: N }, (_, i) => {
    const servizio = r() > 0.78;
    const descrizione = casiLimite && i === 0
      ? 'Pannello sandwich coibentato in lamiera preverniciata con anima in poliuretano espanso — spessore 100 mm, lunghezza su misura'
      : servizio ? pick(r, SERVIZI) : pick(r, MATERIALI);
    // Il prezzo fuori scala sta oltre la finestra da cui `righe()` pesca i prodotti:
    // serve a stressare la colonna prezzo della lista, non a gonfiare ogni documento.
    const prezzo = i === 150 ? IMPORTO_ENORME : round2(0.4 + r() * 240);
    const giacenza = servizio ? 0 : Math.floor(r() * 4000);
    const soglia = servizio ? null : Math.floor(r() * 120);
    return {
      id: i + 1,
      categoria: servizio ? 'Servizi' : pick(r, CATEGORIE),
      descrizione,
      codice: `${servizio ? 'SRV' : 'MAT'}-${String(i + 1).padStart(4, '0')}`,
      prezzo,
      prezzoAcquisto: round2(prezzo * 0.68),
      quantita: giacenza,
      sogliaMinima: soglia,
      // riga 3: sotto soglia, per far comparire l'avviso di scorta
      ...(i === 2 ? { quantita: 2, sogliaMinima: 50 } : {}),
      unitaMisura: servizio ? 'h' : pick(r, UM),
      iva: pick(r, [22, 22, 22, 10, 4]),
      barcode: servizio ? '' : String(8000000000000 + i),
      haVarianti: r() > 0.88,
      haImmagine: r() > 0.7,
      peso: servizio ? null : round2(r() * 25),
    };
  });
}

function righe(r: () => number, prodotti: any[]): any[] {
  const n = 1 + Math.floor(r() * 5);
  const out: any[] = Array.from({ length: n }, () => {
    const p = pick(r, prodotti.slice(0, 40));
    const q = 1 + Math.floor(r() * 40);
    return {
      prodottoId: p.id, codiceProdotto: p.codice, prodottoCodice: p.codice, descrizione: p.descrizione,
      quantita: q, unitaMisura: p.unitaMisura, prezzo: p.prezzo,
      sconto: r() > 0.75 ? 5 * (1 + Math.floor(r() * 3)) : 0,
      iva: p.iva, tipo: 'PRODOTTO', scaricaMagazzino: true,
    };
  });
  if (r() > 0.7) out.push({ descrizione: 'Consegna prevista entro 10 giorni lavorativi dalla conferma.', tipo: 'NOTA', quantita: 0, prezzo: 0, sconto: 0, iva: 0 });
  return out;
}

function totali(rs: any[]): { imponibile: number; totale: number } {
  const imponibile = round2(rs.reduce((s, g) => s + g.quantita * g.prezzo * (1 - (g.sconto || 0) / 100), 0));
  const iva = round2(rs.reduce((s, g) => s + g.quantita * g.prezzo * (1 - (g.sconto || 0) / 100) * (g.iva || 0) / 100, 0));
  return { imponibile, totale: round2(imponibile + iva) };
}

/** Fabbrica generica per i documenti (fatture, ddt, ordini, preventivi, note di credito, acquisti). */
const TIPI_PAGAMENTO = [
  { id: 1, nome: 'Bonifico 30 gg', conto: 'BANCA', immediato: false, giorniScadenza: 30, fineMese: false, attivo: true },
  { id: 2, nome: 'Rimessa diretta', conto: 'CASSA', immediato: true, giorniScadenza: 0, fineMese: false, attivo: true },
  { id: 3, nome: 'RiBa 60 gg f.m.', conto: 'BANCA', immediato: false, giorniScadenza: 60, fineMese: true, attivo: true },
];

function genDocumenti(seed: number, opts: {
  prefissoNumero: string; stati: string[]; controparte: 'cliente' | 'fornitore'; campoData: string; extra?: (r: () => number, i: number) => any;
}): any[] {
  const r = makeRng(seed);
  const prodotti = genProdotti();
  const clienti = opts.controparte === 'cliente' ? genClienti() : genFornitori();
  return Array.from({ length: N }, (_, i) => {
    const rs = righe(r, prodotti);
    const t = totali(rs);
    const c = clienti[Math.floor(r() * 40)];
    const tp = TIPI_PAGAMENTO[Math.floor(r() * TIPI_PAGAMENTO.length)];
    const idKey = opts.controparte === 'cliente' ? 'clienteId' : 'fornitoreId';
    const nomeKey = opts.controparte === 'cliente' ? 'clienteNome' : 'fornitoreNome';
    return {
      id: i + 1,
      numero: `${opts.prefissoNumero}${String(N - i).padStart(4, '0')}`,
      [opts.campoData]: iso(Math.floor(i * 1.7)),
      [idKey]: c.id,
      [nomeKey]: c.ragioneSociale,
      controparteNome: c.ragioneSociale,
      stato: pick(r, opts.stati),
      note: r() > 0.8 ? 'Merce resa franco cantiere. Garanzia 24 mesi.' : '',
      imponibile: casiLimite && i === 1 ? IMPORTO_ENORME : t.imponibile,
      totale: casiLimite && i === 1 ? round2(IMPORTO_ENORME * 1.22) : t.totale,
      tipoPagamentoId: tp.id,
      // Il backend restituisce anche il nome del pagamento (join su tipi_pagamento):
      // senza, la colonna "Pagamento" di Fatture e Acquisti era tutta "—".
      tipoPagamentoNome: tp.nome,
      righe: rs,
      ...(opts.extra ? opts.extra(r, i) : {}),
    };
  });
}

// ── Cache: ogni collezione viene generata una sola volta per sessione ────────
const cache = new Map<string, any[]>();
function coll(name: string, gen: () => any[]): any[] {
  if (!cache.has(name)) cache.set(name, gen());
  return cache.get(name)!;
}

const COLLEZIONI: Record<string, () => any[]> = {
  clienti: () => coll('clienti', genClienti),
  fornitori: () => coll('fornitori', genFornitori),
  prodotti: () => coll('prodotti', genProdotti),
  fatture: () => coll('fatture', () => genDocumenti(401, {
    prefissoNumero: '2026/', stati: ['EMESSA', 'EMESSA', 'PAGATA', 'BOZZA', 'ANNULLATA', 'STORNATA'],
    controparte: 'cliente', campoData: 'dataEmissione',
    extra: (r, i) => {
      // Stati SdI verosimili: la maggior parte consegnate, qualcuna ancora in
      // viaggio e un paio scartate — sono quelle che la pagina deve far notare.
      const x = r();
      const stato = i % 17 === 3 ? 'SCARTATA' : i % 23 === 5 ? 'MANCATA_CONSEGNA'
                  : x > 0.75 ? 'INVIATA' : x > 0.15 ? 'CONSEGNATA' : undefined;
      return {
        statoSdi: stato, dataInvioSdi: stato ? iso(2) : '', ddtIds: [],
        // Righe 6 e 7: storno parziale — la fattura resta EMESSA e solo il badge
        // lo dice, perché lo stato da solo non lo farebbe capire.
        ...(i === 5 || i === 6 ? { stato: 'EMESSA', stornato: 240.5 } : {}),
      };
    },
  })),
  ddt: () => coll('ddt', () => genDocumenti(402, {
    prefissoNumero: 'DDT/', stati: ['EMESSO', 'CONSEGNATO'], controparte: 'cliente', campoData: 'dataEmissione',
    extra: (r, i) => ({
      tipo: 'CLIENTE', fatturaId: r() > 0.5 ? i + 1 : null, fatturaNumero: r() > 0.5 ? `2026/${i}` : null,
      causaleTrasporto: 'Vendita', aspettoBeni: 'Bancali', porto: 'Franco', numeroColli: 1 + Math.floor(r() * 12),
      pesoLordo: round2(r() * 900), vettore: r() > 0.6 ? 'Trasporti Veloci S.r.l.' : '',
    }),
  })),
  // `ordini` è una collezione sola: la schermata "Ordini fornitore" filtra per
  // `tipo === 'FORNITORE'` sullo stesso endpoint, quindi le fixture devono contenerli
  // entrambi — altrimenti quella schermata sembrerebbe vuota per colpa dei dati finti.
  ordini: () => coll('ordini', () => [
    ...genDocumenti(403, {
      prefissoNumero: 'ORD/', stati: ['APERTO', 'EVASO', 'ANNULLATO'], controparte: 'cliente', campoData: 'dataOrdine',
      extra: () => ({ tipo: 'CLIENTE' }),
    }),
    ...genDocumenti(404, {
      prefissoNumero: 'OF/', stati: ['APERTO', 'EVASO'], controparte: 'fornitore', campoData: 'dataOrdine',
      extra: () => ({ tipo: 'FORNITORE' }),
    }).map((o) => ({ ...o, id: o.id + 1000 })),
  ]),
  preventivi: () => coll('preventivi', () => genDocumenti(405, {
    prefissoNumero: 'PRV/', stati: ['EMESSO', 'ACCETTATO', 'RIFIUTATO', 'SCADUTO'],
    controparte: 'cliente', campoData: 'dataEmissione', extra: () => ({ validita: 30, stampaImmagini: true }),
  })),
  'note-credito': () => coll('note-credito', () => genDocumenti(406, {
    prefissoNumero: 'NC/', stati: ['EMESSA', 'STORNATA'], controparte: 'cliente', campoData: 'dataEmissione',
    extra: (r, i) => ({ fatturaId: i + 1, fatturaNumero: `2026/${String(N - i).padStart(4, '0')}` }),
  })),
  acquisti: () => coll('acquisti', () => genDocumenti(407, {
    prefissoNumero: 'ACQ/', stati: ['RICEVUTA', 'PAGATA', 'EMESSA'], controparte: 'fornitore', campoData: 'dataEmissione',
  })),
  autofatture: () => coll('autofatture', () => autofatture()),
  'fatture-ricorrenti': () => coll('ricorrenti', () => {
    const r = makeRng(408); const cl = genClienti();
    return Array.from({ length: 24 }, (_, i) => ({
      id: i + 1, descrizione: `Canone assistenza ${pick(r, SETTORI).toLowerCase()}`,
      clienteId: cl[i].id, clienteNome: cl[i].ragioneSociale,
      frequenza: pick(r, ['MENSILE', 'TRIMESTRALE', 'ANNUALE']),
      giornoEmissione: 1 + Math.floor(r() * 27), prossimaEmissione: iso(-Math.floor(r() * 60)),
      attiva: r() > 0.25, totale: round2(80 + r() * 900), righe: righe(r, genProdotti()),
    }));
  }),
  'arrivi-merce': () => coll('arrivi', () => {
    const r = makeRng(409); const f = genFornitori();
    return Array.from({ length: 60 }, (_, i) => ({
      id: i + 1, numero: `AM/${String(60 - i).padStart(4, '0')}`, data: iso(i * 2),
      fornitoreId: f[i].id, fornitoreNome: f[i].ragioneSociale,
      stato: pick(r, ['APERTO', 'CONFERMATO']), righe: righe(r, genProdotti()),
    }));
  }),
  'vendite-banco': () => coll('vendite-banco', () => {
    const r = makeRng(410);
    return Array.from({ length: 80 }, (_, i) => {
      const rs = righe(r, genProdotti()); const t = totali(rs);
      return { id: i + 1, numero: String(80 - i), data: iso(Math.floor(i / 3)), ...t, metodo: pick(r, ['CONTANTI', 'CARTA', 'BANCOMAT']), righe: rs };
    });
  }),
  pagamenti: () => coll('pagamenti', () => {
    const r = makeRng(411); const cl = genClienti();
    return Array.from({ length: N }, (_, i) => ({
      id: i + 1, fatturaId: i + 1, fatturaNumero: `2026/${String(N - i).padStart(4, '0')}`,
      clienteNome: cl[Math.floor(r() * 40)].ragioneSociale,
      dataPagamento: iso(Math.floor(i * 1.3)), importo: round2(80 + r() * 4000),
      metodo: pick(r, ['BONIFICO', 'CONTANTI', 'CARTA', 'RIBA']), tipo: 'ENTRATA',
      conto: pick(r, ['BANCA', 'CASSA']), tipoPagamentoNome: 'Bonifico 30 gg',
    }));
  }),
  'movimenti-magazzino': () => coll('movimenti', () => {
    const r = makeRng(412); const p = genProdotti();
    return Array.from({ length: N }, (_, i) => {
      const pr = p[Math.floor(r() * 60)];
      return {
        id: i + 1, data: iso(Math.floor(i / 2)), prodottoId: pr.id, prodottoCodice: pr.codice,
        // Tipi che il backend scrive davvero: CARICO/SCARICO (stock.rs) e
        // TRASFERIMENTO fra depositi (routes/magazzini.rs). "RETTIFICA" non è un
        // tipo ma una causale.
        codiceProdotto: pr.codice, tipo: pick(r, ['CARICO', 'SCARICO', 'SCARICO', 'TRASFERIMENTO']),
        quantita: 1 + Math.floor(r() * 120), causale: pick(r, ['Vendita', 'Acquisto', 'RETTIFICA', 'Reso']),
        giacenzaDopo: Math.floor(r() * 3000),
      };
    });
  }),
  listini: () => coll('listini', () => {
    const r = makeRng(413);
    return Array.from({ length: 12 }, (_, i) => ({
      id: i + 1, nome: `Listino ${pick(r, ['Rivenditori', 'Privati', 'Cantieri', 'Estero', 'Promo'])} ${2020 + i}`,
      attivo: r() > 0.2, scontoDefault: Math.floor(r() * 20), dataInizio: iso(300 - i * 20), dataFine: null,
    }));
  }),
  agenti: () => coll('agenti', () => {
    const r = makeRng(414);
    return Array.from({ length: 8 }, (_, i) => ({
      id: i + 1, nome: `${pick(r, COGNOMI)} ${pick(r, ['Marco', 'Luca', 'Anna', 'Giulia', 'Paolo'])}`,
      email: `agente${i + 1}@ordeva.example`, telefono: `000 123450${i}`,
      provvigioneDefault: 3 + Math.floor(r() * 8), attivo: r() > 0.15,
    }));
  }),
  rubrica: () => coll('rubrica', () => {
    const r = makeRng(717);
    const cli = genClienti();
    const forn = genFornitori();
    const tipi = ['AMMINISTRAZIONE', 'CONTABILITA', 'COMMERCIALE', 'ACQUISTI', 'MAGAZZINO', 'DIREZIONE', 'ASSISTENZA', 'ALTRO'];
    const ruoli = ['', 'responsabile acquisti', 'centralino', 'capo reparto', 'referente ordini', ''];
    return Array.from({ length: 24 }, (_, i) => {
      // Un terzo collegati a un cliente, un terzo a un fornitore, un terzo liberi:
      // è il misto che l'elenco deve saper mostrare.
      const q = i % 3;
      const c = q === 0 ? cli[Math.floor(r() * 40)] : null;
      const f = q === 1 ? forn[Math.floor(r() * 30)] : null;
      return {
        id: i + 1,
        nome: `${pick(r, ['Marco', 'Anna', 'Luca', 'Giulia', 'Paolo', 'Sara', 'Davide', 'Chiara'])} ${pick(r, COGNOMI)}`,
        telefono: telefonoFinto(r),
        tipo: pick(r, tipi),
        ruolo: pick(r, ruoli),
        email: i % 4 === 0 ? `contatto${i + 1}@example.it` : '',
        note: '',
        clienteId: c?.id ?? null,
        fornitoreId: f?.id ?? null,
        controparteNome: c?.ragioneSociale ?? f?.ragioneSociale ?? null,
        controparteTipo: c ? 'CLIENTE' : f ? 'FORNITORE' : '',
      };
    });
  }),
  utenti: () => coll('utenti', () => ([
    { id: 1, nome: 'Utente locale', email: 'locale@ordeva.app', ruolo: 'ADMIN', attivo: true },
  ])),
  magazzini: () => coll('magazzini', () => ([
    { id: 1, nome: 'Magazzino centrale', codice: 'MC', principale: true },
    { id: 2, nome: 'Deposito cantiere', codice: 'DC', principale: false },
  ])),
  'categorie-prodotto': () => CATEGORIE.map((c, i) => ({ id: i + 1, nome: c })),
  'unita-misura': () => UM.map((u, i) => ({ id: i + 1, simbolo: u, descrizione: u })),
  'aliquote-iva': () => ([
    { id: 1, valore: 22, codice: '22', categoria: 'Imponibile', descrizione: 'Aliquota ordinaria', attiva: true },
    { id: 2, valore: 10, codice: '10', categoria: 'Imponibile', descrizione: 'Aliquota ridotta', attiva: true },
    { id: 3, valore: 4, codice: '4', categoria: 'Imponibile', descrizione: 'Aliquota minima', attiva: true },
    { id: 4, valore: 0, codice: 'N4', descrizione: 'Esente art. 10', attiva: true },
  ]),
  'tipi-pagamento': () => TIPI_PAGAMENTO,
  causali: () => ([{ id: 1, descrizione: 'Vendita' }, { id: 2, descrizione: 'Conto visione' }, { id: 3, descrizione: 'Reso' }]),
  'note-rapide': () => ([{ id: 1, testo: 'Merce resa franco cantiere' }, { id: 2, testo: 'Garanzia 24 mesi' }]),
  'audit/recent': () => {
    const tipi: { entityType: string; azioni: { action: string; payload: any }[] }[] = [
      { entityType: 'fattura', azioni: [
        { action: 'CREATE', payload: { numero: '2026/0198', stato: 'BOZZA' } },
        { action: 'UPDATE', payload: { numero: '2026/0198', before: { stato: 'BOZZA' }, after: { stato: 'EMESSA' } } },
      ] },
      { entityType: 'cliente', azioni: [
        { action: 'CREATE', payload: { numero: 'Bianchi Impianti S.r.l.' } },
        { action: 'UPDATE', payload: { before: { telefono: '02 1234567' }, after: { telefono: '02 6782542' } } },
      ] },
      { entityType: 'prodotto', azioni: [
        { action: 'UPDATE', payload: { before: { prezzo: 12.5 }, after: { prezzo: 13.9 } } },
        { action: 'DELETE', payload: { numero: 'MAT-0099' } },
      ] },
      { entityType: 'ordine', azioni: [{ action: 'CREATE', payload: { numero: 'RO-42', stato: 'INVIATO' } }] },
    ];
    const rows: any[] = [];
    let id = 1;
    for (let i = 0; i < 40; i++) {
      const g = tipi[i % tipi.length];
      const az = g.azioni[i % g.azioni.length];
      const d = new Date(2026, 8, 4 - Math.floor(i / 2), 9 + (i % 8), (i * 7) % 60);
      rows.push({
        id: id++, entityType: g.entityType, entityId: 100 + i, action: az.action,
        payload: az.payload, createdAt: d.toISOString().slice(0, 19).replace('T', ' '),
      });
    }
    return rows;
  },
};

// ── Statistiche e aggregati ──────────────────────────────────────────────────
function mesiAnno(seed: number, base: number): any[] {
  const r = makeRng(seed);
  return Array.from({ length: 12 }, (_, i) => ({
    mese: `2026-${String(i + 1).padStart(2, '0')}`,
    anno: 2026, numeroMese: i + 1,
    totale: round2(base * (0.6 + r() * 0.9)),
    imponibile: round2(base * 0.82 * (0.6 + r() * 0.9)),
    count: 5 + Math.floor(r() * 40),
  }));
}

const PEC_ESEMPI: { da: string; ind: string; oggetto: string; tipo: string }[] = [
  { da: 'Edil Forniture S.p.A.', ind: 'amministrazione@pec.edilforniture.example', oggetto: 'Sollecito consegna documentazione cantiere via Verdi', tipo: 'messaggio' },
  { da: 'Sistema di Interscambio', ind: 'sdi23@pec.fatturapa.it', oggetto: 'Invio File 9182736455', tipo: 'messaggio' },
  { da: 'Gestore PEC', ind: 'posta-certificata@pec.example.it', oggetto: 'CONSEGNA: Diffida ad adempiere', tipo: 'consegna' },
  { da: 'Gestore PEC', ind: 'posta-certificata@pec.example.it', oggetto: 'ACCETTAZIONE: Diffida ad adempiere', tipo: 'accettazione' },
  { da: 'Comune di Assago', ind: 'protocollo@pec.comune.example', oggetto: 'Autorizzazione occupazione suolo pubblico n. 118/2026', tipo: 'messaggio' },
  { da: 'Gestore PEC', ind: 'posta-certificata@pec.example.it', oggetto: 'AVVISO DI MANCATA CONSEGNA: Offerta commerciale', tipo: 'errore' },
];

const AGGREGATI: Record<string, () => any> = {
  // ── Pagine nate dopo la prima galleria ─────────────────────────────────────
  lavagna: () => ({ note: [
    { id: 'n1', titolo: 'Cantiere Rossi', colore: '#fef3c7', x: 40, y: 40, w: 250, h: 200, tipo: 'testo', testo: 'Richiamare per il preventivo del capannone. Chiedere le misure aggiornate.', voci: [] },
    { id: 'n2', titolo: 'Da ordinare', colore: '#dbeafe', x: 330, y: 70, w: 250, h: 220, tipo: 'todo', testo: '', voci: [{ t: 'Cemento Portland, 40 sacchi' }, { t: 'Profili alluminio', fatto: true }, { t: 'Guaina bituminosa' }] },
  ] }),
  'keychain/stato': () => ({ configurato: true, sbloccato: true }),
  'keychain/entries': () => ['Portale Fatture e Corrispettivi', 'Home banking', 'Portale fornitore Edil Forniture', 'Casella PEC'].map((titolo, i) => ({
    id: i + 1, titolo, username: 'azienda' + (i + 1), url: 'https://esempio.it/accesso', categoria: '', createdAt: iso(90 - i), updatedAt: iso(20 + i),
  })),
  'buoni/storico': () => genClienti().slice(8, 16).map((c, i) => ({
    id: i + 50, codice: `BA-${7100 + i}`, importo: 25 * (i + 1), clienteNome: c.ragioneSociale, dataEmissione: iso(120 - i),
    dataUtilizzo: i % 3 === 2 ? undefined : iso(30 + i), esito: ['REDENTO', 'REDENTO_CON_RESIDUO', 'ANNULLATO'][i % 3],
    buonoResiduoCodice: i % 3 === 1 ? `BA-${7200 + i}` : undefined, importoResiduo: i % 3 === 1 ? 10 : undefined,
  })),
  buoni: () => genClienti().slice(0, 8).map((c, i) => ({
    id: i + 1, codice: `BA-${7300 + i}`, importo: 50 * (i + 1), dataEmissione: iso(i * 6), clienteNome: i % 4 === 3 ? '' : c.ragioneSociale,
    clienteEmail: c.email, stato: 'ATTIVO', origine: i % 4 === 1 ? 'RESIDUO' : 'EMISSIONE',
  })),
  'ddt/conto-vendita': () => {
    const c = genClienti(); const p = genProdotti();
    return Array.from({ length: 9 }, (_, i) => {
      const uscita = 10 + i * 4, fatturata = i % 3, rientrata = i % 2, fuori = uscita - fatturata - rientrata;
      const cl = c[Math.floor(i / 3)]; const pr = p[i + 1];
      return {
        clienteId: cl.id, clienteNome: cl.ragioneSociale, prodottoId: pr.id, codice: pr.codice, descrizione: pr.descrizione,
        variante: '', unitaMisura: pr.unitaMisura, uscita, fatturata, rientrata, fuori, valore: round2(fuori * (pr.prezzo || 0)),
        primaData: iso(20 + i * 9), ddt: [{ id: i + 1, numero: `DDT/${String(180 - i).padStart(4, '0')}`, dataEmissione: iso(20 + i * 9) }],
      };
    });
  },
  commesse: () => {
    const c = genClienti(); const r = makeRng(733);
    const nomi = ['Ristrutturazione capannone via Verdi', 'Impianto elettrico uffici', 'Manutenzione annuale ascensori', 'Ampliamento magazzino', 'Rifacimento tetto condominio', 'Cablaggio sede nuova', 'Posa pavimenti industriali'];
    return nomi.map((nome, i) => {
      const ricavi = round2(4000 + r() * 60000), costiAcquisti = round2(ricavi * (0.3 + r() * 0.5)), costiDiretti = round2(ricavi * r() * 0.3);
      const costiTotali = round2(costiAcquisti + costiDiretti), margine = round2(ricavi - costiTotali);
      return {
        id: i + 1, codice: `COM-2026-${String(i + 1).padStart(3, '0')}`, nome, clienteId: c[i].id, clienteNome: c[i].ragioneSociale,
        stato: ['IN_CORSO', 'APERTA', 'SOSPESA', 'CONCLUSA', 'IN_CORSO', 'ANNULLATA', 'IN_CORSO'][i], dataInizio: iso(100 - i * 9),
        budget: i % 2 ? 0 : 50000, ricavi, costiAcquisti, costiDiretti, costiTotali, margine,
        marginePerc: round2(margine / ricavi * 100), numDocumenti: 2 + i,
      };
    });
  },
  'pec/cartelle': () => ({ indirizzo: 'lamiaazienda@pec.example.it', cartelle: [
    { nome: 'INBOX', etichetta: 'Posta in arrivo', speciale: 'inbox' }, { nome: 'Sent', etichetta: 'Inviata', speciale: 'sent' },
    { nome: 'Drafts', etichetta: 'Bozze', speciale: 'drafts' }, { nome: 'Trash', etichetta: 'Cestino', speciale: 'trash' },
    { nome: 'PEC 2025', etichetta: 'PEC 2025', speciale: '' },
  ] }),
  'pec/messaggi': () => ({ totale: 64, pagina: 1, perPagina: 25, messaggi: Array.from({ length: 25 }, (_, i) => {
    const m = PEC_ESEMPI[i % PEC_ESEMPI.length];
    return { uid: 900 - i, da: m.da, daIndirizzo: m.ind, a: ['lamiaazienda@pec.example.it'], oggetto: m.oggetto, data: `${iso(i)}T0${i % 9}:24:00Z`, letto: i > 2 && i % 5 !== 0, dimensione: 24000 + i * 900, tipo: m.tipo };
  }) }),
  'pec/messaggio': () => ({
    uid: 900, tipo: 'messaggio', mittenteCertificato: 'posta-certificata@pec.example.it', da: 'Edil Forniture S.p.A.', daIndirizzo: 'amministrazione@pec.edilforniture.example',
    a: ['lamiaazienda@pec.example.it'], cc: ['ufficio.acquisti@pec.example.it'], oggetto: 'Sollecito consegna documentazione cantiere via Verdi', data: `${iso(0)}T08:24:00Z`, messageId: '<x@example>',
    html: null, testo: 'Buongiorno,\n\nin allegato trasmettiamo la documentazione richiesta per il cantiere di via Verdi e la fattura del mese.\nRestiamo in attesa di un vostro riscontro entro venerdì.\n\nCordiali saluti\nUfficio amministrativo',
    immaginiEsterne: false, contatto: { tipo: 'fornitore', id: 1, nome: 'Edil Forniture S.p.A.' },
    allegati: [{ indice: 0, nome: 'IT03334445556_00042.xml.p7m', tipo: 'application/pkcs7-mime', dimensione: 18400, fattura: true }, { indice: 1, nome: 'Documentazione cantiere.pdf', tipo: 'application/pdf', dimensione: 842000, fattura: false }],
  }),
  'pec/archivio': () => ({ anni: [{ anno: 2025, arrivo: 412, inviata: 96 }, { anno: 2024, arrivo: 388, inviata: 71 }], cartellaInviata: 'Sent', fuoriRicezione: [] }),
  // Prima nota: la schermata legge { entries, totaleEntrate, totaleUscite, saldo }.
  // Senza questa fixture i tre riquadri KPI restavano vuoti e la lista pure,
  // quindi la schermata non si poteva giudicare (UI-COERENZA C27).
  'prima-nota': () => {
    const r = makeRng(731);
    const causali = ['Incasso contanti', 'Pagamento fornitore', 'Spese bancarie', 'Rimborso spese',
                     'Versamento in banca', 'Acquisto cancelleria', 'Carburante', 'Corrispettivi giornata'];
    const entries = Array.from({ length: 24 }, (_, i) => {
      const tipo = r() < 0.55 ? 'ENTRATA' : 'USCITA';
      return {
        id: i + 1,
        data: iso(i * 2),
        tipo,
        causale: pick(r, causali),
        conto: r() < 0.5 ? 'CASSA' : 'BANCA',
        importo: round2(40 + r() * (tipo === 'ENTRATA' ? 2400 : 900)),
        note: i % 5 === 0 ? 'Registrazione manuale' : '',
      };
    });
    const somma = (t: string) => round2(entries.filter((e) => e.tipo === t).reduce((s2, e) => s2 + e.importo, 0));
    const totaleEntrate = somma('ENTRATA');
    const totaleUscite = somma('USCITA');
    return { entries, totaleEntrate, totaleUscite, saldo: round2(totaleEntrate - totaleUscite) };
  },
  'stats/vendite-mensili': () => mesiAnno(501, 42000),
  'stats/acquisti-mensili': () => mesiAnno(502, 26000),
  'stats/cashflow': () => ({ daIncassare: 42800.6, daPagare: 18900.3 }),
  'stats/cashflow-3060-90': () => ({
    saldoOggi: 32400.8,
    bucket30: { in: 18400.5, out: 9200.25, saldo: 41601.05 },
    bucket60: { in: 12800.4, out: 15300.6, saldo: 39100.85 },
    bucket90: { in: 9600.2, out: 11200.35, saldo: 37500.7 },
  }),
  // Stessi nomi di campo dell'API vera (titolo/categoria/stato/chiave + blocco
  // iva): una fixture con un altro contratto mostrerebbe una pagina che non
  // esiste, ed è quello che faceva prima.
  'scadenze-fiscali': () => ({
    anno: 2026,
    config: { ivaPeriodicita: 'trimestrale', sostitutoImposta: false },
    scadenze: [
      {
        id: 1, chiave: 'iva-trim-2026-4', data: '2026-03-16', categoria: 'IVA', auto: true,
        titolo: 'Versamento IVA saldo (4° trim. anno prec.)', stato: 'fatto',
        iva: { periodo: '4° trimestre 2025', dal: '2025-10-01', al: '2025-12-31', codiceTributo: '6034',
               debito: 18420.5, credito: 12310.2, saldo: 6110.3, interessi: 0, daVersare: 6110.3,
               aCredito: false, scaduta: false, giorniRitardo: 0 },
      },
      {
        id: 2, chiave: 'iva-trim-2026-1', data: '2026-05-16', categoria: 'IVA', auto: true,
        titolo: 'Versamento IVA 1° trimestre', stato: 'pendente',
        iva: { periodo: '1° trimestre 2026', dal: '2026-01-01', al: '2026-03-31', codiceTributo: '6031',
               debito: 24900.8, credito: 15200.1, saldo: 9700.7, interessi: 97.01, daVersare: 9797.71,
               aCredito: false, scaduta: true, giorniRitardo: 118 },
      },
      {
        id: 3, chiave: 'iva-trim-2026-2', data: '2026-08-20', categoria: 'IVA', auto: true,
        titolo: 'Versamento IVA 2° trimestre', stato: 'pendente',
        iva: { periodo: '2° trimestre 2026', dal: '2026-04-01', al: '2026-06-30', codiceTributo: '6032',
               debito: 9100.4, credito: 11840.9, saldo: -2740.5, interessi: 0, daVersare: -2740.5,
               aCredito: true, scaduta: false, giorniRitardo: 0 },
      },
      { id: 4, chiave: 'lipe-2026-1', data: '2026-05-31', categoria: 'LIPE', auto: true,
        titolo: 'Comunicazione LIPE 1° trimestre', stato: 'pendente' },
      { id: 5, chiave: 'imposte-saldo-2026', data: '2026-06-30', categoria: 'Imposte', auto: true,
        titolo: 'Saldo e 1° acconto imposte', stato: 'pendente', importo: 5600 },
      { id: 6, chiave: '', data: '2026-09-30', categoria: 'Altro', auto: false,
        titolo: 'Rinnovo firma digitale', stato: 'pendente', importo: 49 },
    ],
  }),
  'stats/iva-trimestre': () => ({
    ivaDebito: 24900.8, ivaCredito: 15200.1, debito: true, saldo: 9700.7,
    venditePerAliquota: [
      { aliquota: 22, imponibile: 98400.5, iva: 21648.11 },
      { aliquota: 10, imponibile: 12520.9, iva: 1252.09 },
      { aliquota: 4, imponibile: 3000, iva: 120 },
    ],
    acquistiPerAliquota: [
      { aliquota: 22, imponibile: 61200.4, iva: 13464.09 },
      { aliquota: 10, imponibile: 17360.1, iva: 1736.01 },
    ],
    periodo: { from: iso(-90), to: iso(0) },
  }),
  'agenda/imminenti': () => ({
    da: iso(0), a: iso(7),
    eventi: [
      { id: 1, titolo: 'Sopralluogo cantiere via Verdi', inizio: iso(-1) + 'T09:30', tuttoGiorno: false, source: 'APPUNTAMENTO' },
      { id: 2, titolo: 'Scadenza fattura 2026/0180', inizio: iso(-3), tuttoGiorno: true, source: 'SCADENZA_FATTURA' },
    ],
  }),
  'stats/cashflow-forecast': () => {
    const r = makeRng(504);
    let cumulativo = 0;
    const items = Array.from({ length: 60 }, (_, i) => {
      const inn = round2(r() < 0.35 ? 800 + r() * 4000 : 0);
      const out = round2(r() < 0.3 ? 400 + r() * 2500 : 0);
      cumulativo = round2(cumulativo + inn - out);
      return { date: iso(-i), in: inn, out, cumulativo };
    });
    const totEntrate = round2(items.reduce((s, i) => s + i.in, 0));
    const totUscite = round2(items.reduce((s, i) => s + i.out, 0));
    return { items, saldoFinale: cumulativo, totEntrate, totUscite };
  },
  'stats/kpi-anno': () => ({
    fatturato: 486320.44, fatturatoPrec: 421900.1, acquisti: 298110.9, costi: 298110.9,
    margine: 188209.54, insoluti: 24310.8, clientiAttivi: 87, documenti: 642,
  }),
  // Nomi dei campi come li scrive il backend (fatturato, quantitaVenduta):
  // con "totale"/"quantita" il grafico "Top 5 prodotti" leggeva undefined e
  // restava una ciambella vuota sotto la legenda.
  'stats/top-prodotti': () => genProdotti().slice(0, 10).map((p, i) => ({
    prodottoId: p.id, codice: p.codice, quantitaVenduta: 400 - i * 31, fatturato: round2(9000 - i * 640),
  })),
  'stats/top-clienti': () => genClienti().slice(0, 10).map((c, i) => ({
    clienteId: c.id, nome: c.ragioneSociale, ragioneSociale: c.ragioneSociale,
    fatturato: round2(48000 - i * 3700), documenti: 40 - i * 3,
  })),
  'prodotti/count': () => N,
  'clienti/count': () => N,
  'ordini/count-aperti': () => 14,
  'prodotti/valore': () => 184320.55,
  'prodotti/sotto-soglia': () => genProdotti().filter((p) => p.sogliaMinima && p.quantita < p.sogliaMinima).slice(0, 12),
  'ddt/non-fatturati': () => COLLEZIONI['ddt']().filter((d: any) => !d.fatturaId).slice(0, 25),
  'prezzi-recenti': () => [],
  'riordino/proposte': () => genProdotti().slice(0, 8).map((p) => ({
    prodottoId: p.id, descrizione: p.descrizione, codice: p.codice, giacenza: p.quantita,
    sogliaMinima: p.sogliaMinima, daOrdinare: 100, fornitoreNome: 'Edil Forniture S.p.A.',
  })),
  'pagamenti/scadenzario': () => scadenzario(),
  scadenzario: () => scadenzarioFull(),
  'agenda/appuntamenti': () => ([
    { id: 1, titolo: 'Sopralluogo cantiere via Verdi', inizio: iso(1) + 'T09:30', fine: iso(1) + 'T11:00', tuttoGiorno: false, stato: 'PIANIFICATO' },
    { id: 2, titolo: 'Consegna materiale Bianchi', inizio: iso(-4) + 'T14:00', fine: iso(-4) + 'T15:00', tuttoGiorno: false, stato: 'PIANIFICATO' },
    { id: 3, titolo: 'Riunione fornitori', inizio: iso(-6) + 'T11:00', fine: iso(-6) + 'T12:00', tuttoGiorno: false, stato: 'PIANIFICATO' },
    { id: 4, titolo: 'Preventivo Rossi Costruzioni', inizio: iso(-18) + 'T16:00', fine: iso(-18) + 'T17:00', tuttoGiorno: false, stato: 'PIANIFICATO' },
    { id: 5, titolo: 'Collaudo impianto ACME', inizio: iso(-11) + 'T15:30', fine: iso(-11) + 'T17:00', tuttoGiorno: false, stato: 'COMPLETATO' },
  ]),
  // Eventi del calendario mensile: unione di appuntamenti, scadenze incasso/pagamento
  // e ricorrenze. Colori allineati alla legenda della vista Calendario.
  'agenda/calendario': () => ([
    { id: 'app-1', source: 'APPUNTAMENTO', sourceId: 1, titolo: 'Sopralluogo cantiere via Verdi', inizio: iso(1) + 'T09:30', fine: iso(1) + 'T11:00', colore: '#3b82f6', stato: 'PIANIFICATO' },
    { id: 'app-2', source: 'APPUNTAMENTO', sourceId: 2, titolo: 'Consegna materiale Bianchi', inizio: iso(-4) + 'T14:00', colore: '#3b82f6', stato: 'PIANIFICATO' },
    { id: 'app-3', source: 'APPUNTAMENTO', sourceId: 3, titolo: 'Riunione fornitori', inizio: iso(-6) + 'T11:00', colore: '#3b82f6', stato: 'PIANIFICATO' },
    { id: 'app-4', source: 'APPUNTAMENTO', sourceId: 4, titolo: 'Preventivo Rossi Costruzioni', inizio: iso(-18) + 'T16:00', colore: '#3b82f6', stato: 'PIANIFICATO' },
    { id: 'fat-188', source: 'SCADENZA_FATTURA', sourceId: 188, titolo: 'Incasso fattura 2026/0188', inizio: iso(-1), tuttoGiorno: true, colore: '#16a34a', route: '/fatture' },
    { id: 'fat-192', source: 'SCADENZA_FATTURA', sourceId: 192, titolo: 'Incasso fattura 2026/0192', inizio: iso(-11), tuttoGiorno: true, colore: '#16a34a', route: '/fatture' },
    { id: 'acq-71', source: 'SCADENZA_ACQUISTO', sourceId: 71, titolo: 'Pagamento F24', inizio: iso(2), tuttoGiorno: true, colore: '#dc2626', route: '/scadenzario' },
    { id: 'acq-84', source: 'SCADENZA_ACQUISTO', sourceId: 84, titolo: 'Pagamento Edil Forniture S.p.A.', inizio: iso(-14), tuttoGiorno: true, colore: '#dc2626', route: '/scadenzario' },
    { id: 'ric-3', source: 'RICORRENTE', sourceId: 3, titolo: 'Canone noleggio muletto', inizio: iso(-8), tuttoGiorno: true, colore: '#f59e0b', route: '/fatture-ricorrenti' },
    { id: 'ric-7', source: 'RICORRENTE', sourceId: 7, titolo: 'Rata leasing furgone', inizio: iso(-21), tuttoGiorno: true, colore: '#f59e0b', route: '/fatture-ricorrenti' },
  ]),
  // Il campo è `titolo` (vedi schema tenant.sql e routes/agenda.rs): con `testo`
  // il widget "Da fare" della dashboard mostrava righe senza testo.
  'agenda/todo': () => ([
    { id: 1, titolo: 'Inviare preventivo a Rossi Costruzioni', stato: 'DA_FARE', priorita: 'ALTA', categoria: 'Vendite', scadenza: iso(-2) },
    { id: 2, titolo: 'Verificare giacenza cemento', stato: 'FATTA', priorita: 'MEDIA', categoria: '', scadenza: null },
  ]),
  'marketplace/configs': () => ({
    canali: [
      { canale: 'EBAY', connesso: true, accountLabel: 'negozio-demo', attivo: true, ultimaSync: iso(-1) + 'T08:15:00' },
      { canale: 'SHOPIFY', connesso: false, accountLabel: null, attivo: false, ultimaSync: null },
      { canale: 'AMAZON', connesso: true, accountLabel: 'A1B2C3DEMO', attivo: true, ultimaSync: iso(0) + 'T07:40:00' },
    ],
    amazonDisponibile: true,
  }),
  'marketplace/statistiche': () => {
    const r = makeRng(430); const canali = ['EBAY', 'AMAZON', 'SHOPIFY'];
    return Array.from({ length: 24 }, (_, i) => ({
      data: iso(Math.floor(i / 3) * 2), canale: canali[i % 3],
      numeroVendite: 1 + Math.floor(r() * 9), totale: round2(120 + r() * 1800),
    }));
  },
  'magazzini/giacenze': () => genProdotti().slice(0, 60).map((p) => ({
    prodottoId: p.id, prodottoCodice: p.codice, codice: p.codice, magazzinoId: 1, magazzinoNome: 'Magazzino centrale',
    quantita: p.quantita, sogliaMinima: p.sogliaMinima, unitaMisura: p.unitaMisura, valore: round2((p.prezzoAcquisto || 0) * (p.quantita || 0)),
  })),
  'magazzini/scadenze': () => genProdotti().slice(0, 10).map((p, i) => ({
    prodottoId: p.id, prodottoCodice: p.codice, codice: p.codice, lotto: `L-2026-${100 + i}`,
    scadenza: iso(-15 + i * 9), quantita: 10 + i * 3, magazzinoNome: 'Magazzino centrale',
  })),
  'stats/margini': () => {
    const conMargine = (base: any, ricavo: number, costo: number) => {
      ricavo = round2(ricavo); costo = round2(costo);
      const margine = round2(ricavo - costo);
      return { ...base, ricavo, costo, margine, marginePct: ricavo > 0 ? round2((margine / ricavo) * 100) : null };
    };
    const prodotti = genProdotti().slice(0, 15).map((p) => conMargine(
      { id: p.id, codice: p.codice, categoria: p.categoria || '—', quantita: 40 },
      (p.prezzo || 0) * 40, (p.prezzoAcquisto || 0) * 40,
    ));
    const clienti = genClienti().slice(0, 10).map((c, i) => conMargine(
      { id: c.id, nome: c.ragioneSociale }, 48000 - i * 3700, (48000 - i * 3700) * 0.63,
    ));
    const totRicavo = prodotti.reduce((s, p) => s + p.ricavo, 0);
    const totCosto = prodotti.reduce((s, p) => s + p.costo, 0);
    return { anno: 2026, prodotti, clienti, totali: conMargine({}, totRicavo, totCosto) };
  },
  'stats/bi': () => {
    const anno = 2026, annoPrec = 2025;
    const rFat = makeRng(507), rAcq = makeRng(508);
    const fatturaMensile: any[] = [];
    const acquistiMensili: any[] = [];
    for (const y of [annoPrec, anno]) {
      for (let m = 1; m <= 12; m++) {
        const mese = `${y}-${String(m).padStart(2, '0')}`;
        const fatturato = round2(30000 + rFat() * 25000);
        fatturaMensile.push({ mese, fatturato, imponibile: round2(fatturato / 1.22) });
        acquistiMensili.push({ mese, costi: round2(18000 + rAcq() * 15000) });
      }
    }
    const totFatturato = fatturaMensile.filter(r => r.mese.startsWith(String(anno))).reduce((s, r) => s + r.fatturato, 0);
    let cum = 0;
    const abcClienti = genClienti().slice(0, 8).map((c, i) => {
      const fatturato = round2(totFatturato * 0.28 * Math.pow(0.62, i));
      cum += fatturato;
      const pctCumulativa = round2(Math.min(100, (cum / totFatturato) * 100));
      return {
        nome: c.ragioneSociale, fatturato, numFatture: 12 - i,
        pct: round2((fatturato / totFatturato) * 100), pctCumulativa,
        classe: pctCumulativa <= 80 ? 'A' : pctCumulativa <= 95 ? 'B' : 'C',
      };
    });
    const categorie = ['Ferramenta', 'Elettrico', 'Idraulico', 'Edilizia'].map((categoria, i) => ({
      categoria, imponibile: round2(80000 - i * 15000), quantita: 900 - i * 180,
    }));
    const prodottiMargini = genProdotti().slice(0, 10).map((p, i) => {
      const ricavi = round2(9000 - i * 640);
      const costiStimati = round2(ricavi * 0.6);
      return {
        codice: p.codice, ricavi, costiStimati, margine: round2(ricavi - costiStimati),
        marginePerc: round2((1 - costiStimati / ricavi) * 100), qtaVenduta: 400 - i * 31,
      };
    });
    const stagionalita = Array.from({ length: 12 }, (_, i) => ({
      mese_num: String(i + 1).padStart(2, '0'), media: round2(35000 + Math.sin(i / 1.8) * 12000),
    }));
    return {
      anno: String(anno), annoPrec: String(annoPrec),
      fatturaMensile, acquistiMensili, abcClienti, categorie,
      dsoMedio: 34.5,
      incassoStats: { emesso: round2(totFatturato), incassato: round2(totFatturato * 0.87), tassoIncasso: 87 },
      prodottiMargini, stagionalita,
    };
  },
  // Validazione XML prima dell'invio SDI. Di default passa con un avviso: il caso
  // "non inviabile" si prova mettendo `ok: false` qui, oppure dallo stato "Letture KO".
  'fattura-xml': () => ({ ok: true, errors: [], warnings: ['Il codice destinatario del cliente è generico (0000000): la fattura sarà recapitata via PEC.'] }),
  'agenda/promemoria': () => ([{ id: 1, titolo: 'Rinnovo polizza assicurativa', inizio: iso(-9) + 'T09:00', data: iso(-9) }]),
  'notifications/badges': () => ({ scadenze: 3, insoluti: 25, riordini: 4, sdi: 0 }),
  me: () => ({ id: 1, nome: 'Utente locale', email: 'locale@ordeva.app', ruolo: 'ADMIN' }),
  'agenti/provvigioni': () => COLLEZIONI['agenti']().map((a: any) => ({
    agenteId: a.id, agenteNome: a.nome, fatturato: round2(20000 + a.id * 7300),
    provvigione: round2((20000 + a.id * 7300) * a.provvigioneDefault / 100), documenti: 12 + a.id,
  })),
  azienda: () => ({
    // Letta da `notificheAnteprima`: così spegnere l'avviso "per tutti" dal
    // dialog si vede anche riaprendo Impostazioni, come nell'app vera.
    notificheConfig: { ...notificheAnteprima },
    id: 1, ragioneSociale: 'La Mia Azienda S.r.l.', indirizzo: 'Via dell\'Industria 42',
    cap: '20090', citta: 'Assago', provincia: 'MI', stato: 'IT',
    // P.IVA con cifra di controllo valida: dalla 1.3.13 il validatore la verifica
    // davvero, e la vecchia 02233445566 risultava (giustamente) non valida.
    pIva: '00743110157', codFiscale: '00743110157', email: 'info@lamiaazienda.it',
    telefono: '02 1234567', pec: 'lamiaazienda@legalmail.it', sdi: 'M5UXCR1',
    banca: 'Banca Popolare', iban: 'IT60X0542811101000000123456',
    regimeFiscale: 'RF01', emailMode: 'MAILTO', riordinoAutomatico: false,
  }),
  'setup/status': () => ({ aziendaConfigurata: true, hasDati: true }),
  'sistema/lock': () => ({ locked: false }),
  'sistema/percorsi': () => ({
    dataDir: 'C:\\Users\\demo\\Documents\\Ordeva', configPath: 'C:\\Users\\demo\\Documents\\Ordeva\\config.json',
    files: [{ nome: 'ordeva.db', esiste: true, bytes: 8452096 }],
  }),
  'backup/config': () => ({ attivo: true, cartella: 'C:\\Users\\demo\\Dropbox\\Ordeva', frequenza: 'GIORNALIERA', ultimoBackup: iso(1), cifrato: true }),
  'backup/list': () => ({ files: Array.from({ length: 7 }, (_, i) => ({ name: `ordeva-2026-09-0${i + 1}.db.enc`, encrypted: true, size: 8400000 + i * 1000, mtime: iso(i) })) }),
  archivi: () => ({ archivi: [{ slug: 'principale', nome: 'Archivio principale', cifrato: false }, { slug: 'prova', nome: 'Prova 2025', cifrato: true }], corrente: 'principale' }),
  moduli: () => [],
  'sdi-passive/providers': () => ([{ id: 'FIC', nome: 'Fatture in Cloud' }, { id: 'ARUBA', nome: 'Aruba' }]),
  // La vista SdI passive legge numRighe e i due flag di lavorazione: senza,
  // l'anteprima mostrava "—" righe e tutte le fatture nello stesso stato.
  'sdi-passive/ricevute': () => COLLEZIONI['acquisti']().slice(0, 30).map((d: any, i: number) => ({
    ...d,
    numRighe: d.righe?.length ?? 0,
    caricatoMagazzino: i % 3 === 0,
    pagato: i % 4 === 1,
  })),
  // Esiti dello SdI, ricavati dalle fatture stesse: il motivo dello scarto deve
  // stare sulla riga che è davvero scartata, altrimenti l'anteprima mente.
  'sdi-esiti': () => {
    const inviate = COLLEZIONI['fatture']().filter((f: any) => f.statoSdi);
    const motivi: Record<string, string> = {
      SCARTATA: '00305: Codice destinatario non valido',
      MANCATA_CONSEGNA: 'Casella PEC del destinatario non raggiungibile',
    };
    const documenti = inviate.map((f: any) => ({
      documentoTipo: 'FATTURA', id: f.id, numero: f.numero, data: f.dataEmissione,
      statoSdi: f.statoSdi, dataInvioSdi: f.dataInvioSdi,
      ...(motivi[f.statoSdi] ? { ultimaNotifica: { tipo: f.statoSdi === 'SCARTATA' ? 'NS' : 'MC', descrizione: motivi[f.statoSdi], data: f.dataInvioSdi } } : {}),
    }));
    return {
      documenti,
      daSistemare: documenti.filter((d: any) => ['SCARTATA', 'RIFIUTATA', 'MANCATA_CONSEGNA'].includes(d.statoSdi)),
      senzaRisposta: documenti.filter((d: any) => d.statoSdi === 'INVIATA'),
      oggi: iso(0),
    };
  },
  'admin/stats': () => ({ tenants: 3, utenti: 7, documenti: 642 }),
  reports: () => [],
  // La ricerca globale si aspetta un OGGETTO per collezione, non un array: con
  // `[]` il pannello rispondeva sempre "nessun risultato".
  search: () => ({
    clienti: genClienti().slice(0, 4),
    fornitori: genFornitori().slice(0, 3),
    prodotti: genProdotti().slice(0, 5),
    fatture: COLLEZIONI['fatture']().slice(0, 4),
    ddt: COLLEZIONI['ddt']().slice(0, 2),
    ordini: COLLEZIONI['ordini']().slice(0, 2),
    preventivi: COLLEZIONI['preventivi']().slice(0, 2),
  }),
};

/** Shape richiesta dalla pagina Scadenzario (getScadenzarioFull → `ScadenzarioItem`).
 *  Diversa da `scadenzario()`, che serve il vecchio endpoint `pagamenti/scadenzario`. */
function scadenzarioFull(): any[] {
  const r = makeRng(506);
  const cl = genClienti();
  return Array.from({ length: 42 }, (_, i) => {
    const isFattura = r() > 0.42;
    const tipo = isFattura ? 'fattura' : 'acquisto';
    const direzione = isFattura ? 'ENTRATA' : 'USCITA';
    // Scadenze distribuite: ~1/3 scadute, ~1/3 entro 30 giorni, ~1/3 oltre.
    const bucket = r();
    const offset = bucket < 0.34 ? Math.ceil(r() * 40)
                 : bucket < 0.68 ? -Math.ceil(r() * 30)
                 : -(31 + Math.ceil(r() * 60));
    const scaduto = offset > 0;
    const parziale = !scaduto && r() > 0.8;
    return {
      id: i + 1,
      numero: `2026/${String(N - i).padStart(4, '0')}`,
      tipo, direzione,
      dataEmissione: iso(offset + 30),
      dataScadenza: iso(offset),
      totale: round2(180 + r() * 7200),
      stato: parziale ? 'PARZIALE' : scaduto ? 'SCADUTA' : 'EMESSA',
      controparte: cl[Math.floor(r() * 40)].ragioneSociale,
      giorniMancanti: scaduto ? offset : -offset,
      scaduto,
    };
  });
}

function scadenzario(): any[] {
  const r = makeRng(505);
  const cl = genClienti();
  return Array.from({ length: 80 }, (_, i) => {
    const tot = round2(200 + r() * 6000);
    const pagato = r() > 0.6 ? round2(tot * r()) : 0;
    return {
      id: i + 1, numero: `2026/${String(N - i).padStart(4, '0')}`,
      dataEmissione: iso(60 + i), dataScadenza: iso(30 - i),
      controparte: cl[Math.floor(r() * 40)].ragioneSociale,
      tipoPagamentoNome: 'Bonifico 30 gg', conto: 'BANCA',
      importoTotale: tot, importoPagato: pagato, rimanente: round2(tot - pagato),
      tipoEntry: r() > 0.35 ? 'FATTURA' : 'ACQUISTO',
    };
  });
}

/** Autofatture per acquisti dall'estero: una per ciascuno dei tre casi tipici. */
function autofatture(): any[] {
  const base = [
    { tipoDocumento: 'TD18', fornitoreNome: 'Bauer GmbH', fornitorePaese: 'DE', fatturaEsteraNumero: 'R-778', valuta: 'EUR', cambio: 1, stato: 'CONFERMATA',
      righe: [{ id: 1, descrizione: 'Batterie 12V 60Ah', codice: 'B12-60', quantita: 10, unitaMisura: 'PZ', prezzo: 20, prezzoValuta: null, iva: 22 }] },
    { tipoDocumento: 'TD17', fornitoreNome: 'Nordic Software AB', fornitorePaese: 'SE', fatturaEsteraNumero: 'INV-2291', valuta: 'SEK', cambio: 0.088, stato: 'BOZZA',
      righe: [{ id: 2, descrizione: 'Licenza annuale piattaforma', codice: '', quantita: 1, unitaMisura: '', prezzo: 880, prezzoValuta: 10000, iva: 22 }] },
    { tipoDocumento: 'TD19', fornitoreNome: 'Pacific Trading Ltd', fornitorePaese: 'HK', fatturaEsteraNumero: 'HK-0042', valuta: 'USD', cambio: 0.92, stato: 'BOZZA',
      righe: [{ id: 3, descrizione: 'Caricabatterie 24V', codice: 'CB-24', quantita: 50, unitaMisura: 'PZ', prezzo: 11.04, prezzoValuta: 12, iva: 22 }] },
  ];
  return base.map((a, i) => {
    const imponibile = round2(a.righe.reduce((t, r) => t + r.quantita * r.prezzo, 0));
    const imposta = round2(imponibile * 0.22);
    return {
      id: i + 1,
      numero: `AF/2026/000${i + 1}`,
      data: iso(20 - i * 7),
      fornitoreId: i + 1,
      fatturaEsteraData: iso(28 - i * 7),
      totaleEstero: round2(a.righe.reduce((t, r) => t + r.quantita * (r.prezzoValuta ?? r.prezzo), 0)),
      acquistoId: a.stato === 'CONFERMATA' ? 12 : null,
      statoSdi: a.stato === 'CONFERMATA' ? 'INVIATA' : '',
      dataInvioSdi: a.stato === 'CONFERMATA' ? iso(18) : '',
      note: '',
      verifiche: {},
      imponibile, imposta, totale: round2(imponibile + imposta),
      ...a,
    };
  });
}

/** Checklist di una bozza: un paio di cose da sistemare e le conferme da spuntare. */
function verificheAutofattura(vuoto: boolean): any {
  const conferme = ['righe-uguali', 'importi', 'tipo-documento', 'aliquote', 'fornitore-dati', 'termini', 'cambio']
    .map((id) => ({ id, fatta: false, quando: null }));
  if (vuoto) return { controlli: [], conferme, bloccanti: 0, conferme_mancanti: [], puoConfermare: false, stato: 'BOZZA' };
  return {
    controlli: [
      { id: 'totale-non-quadra', esito: 'errore', params: { righe: 552, documento: 600, differenza: -48 } },
      { id: 'iva-zero', esito: 'attenzione', params: {} },
    ],
    conferme,
    bloccanti: 1,
    conferme_mancanti: conferme.map((c) => c.id),
    puoConfermare: false,
    stato: 'BOZZA',
  };
}

// ── Risoluzione della richiesta ──────────────────────────────────────────────

/** Toglie prefisso `/api/`, query string e slash finale: resta il path logico. */
function normalizza(url: string): string {
  const senzaQuery = url.split('?')[0];
  const i = senzaQuery.indexOf('/api/');
  const p = i >= 0 ? senzaQuery.slice(i + 5) : senzaQuery.replace(/^\/+/, '');
  return p.replace(/\/+$/, '');
}

/** `true` per i path che chiedono un singolo elemento di una collezione nota. */
function dettaglio(path: string): { nome: string; id: number } | null {
  const m = /^([a-z-]+)\/(\d+)$/.exec(path);
  if (!m || !COLLEZIONI[m[1]]) return null;
  return { nome: m[1], id: Number(m[2]) };
}

/**
 * Risposta finta per una richiesta. Ritorna sempre qualcosa: una schermata non
 * deve mai fallire per un endpoint che non abbiamo ancora modellato — se manca,
 * si degrada a lista vuota / oggetto vuoto, che è renderizzabile.
 */
export function risolvi(method: string, url: string, body: any, state: PreviewState): any {
  const path = normalizza(url);
  const vuoto = state === 'empty';

  // Rubrica: filtra davvero su `q` e `tipo`, come fa la query SQL del backend.
  // `normalizza` butta via la query string, quindi si legge dall'URL grezzo:
  // senza questo l'anteprima mostrerebbe sempre l'elenco intero e i filtri
  // sembrerebbero rotti proprio a chi ci sta lavorando sopra.
  if (method === 'GET' && path === 'rubrica') {
    if (vuoto) return [];
    const qs = new URLSearchParams(url.split('?')[1] || '');
    const q = (qs.get('q') || '').trim().toLowerCase();
    const tipo = (qs.get('tipo') || '').trim().toUpperCase();
    return COLLEZIONI['rubrica']().filter((c: any) => {
      if (tipo && c.tipo !== tipo) return false;
      if (!q) return true;
      return [c.nome, c.telefono, c.email, c.ruolo, c.controparteNome]
        .some((v) => (v || '').toLowerCase().includes(q));
    });
  }

  if (method === 'GET' && path === 'preferenze') return { ...preferenzeAnteprima };

  // Scritture: eco del payload con un id, così le liste ottimistiche funzionano.
  if (method !== 'GET') {
    // Preferenze: stringa = salva, null = elimina, come il backend.
    if (path === 'preferenze') {
      for (const [k, v] of Object.entries(body || {})) {
        if (v === null) delete preferenzeAnteprima[k];
        else if (typeof v === 'string') preferenzeAnteprima[k] = v;
      }
      return { ok: true };
    }
    // Ripristino: il database ora è quello del backup, con le sue preferenze;
    // la cartella di backup del PC di provenienza qui non esiste.
    if (path === 'backup/restore') {
      preferenzeAnteprima = { ...PREFERENZE_DEL_BACKUP };
      return { success: true, allegati: 14, cartellaBackupMancante: true };
    }
    // Avviso fatture da saldare: le due scritture devono "restare", altrimenti
    // in anteprima l'avviso spento ricomparirebbe alla scelta successiva.
    if (path === 'azienda/notifiche') {
      notificheAnteprima = { ...(body || {}) };
      return { ok: true };
    }
    if (/^clienti\/\d+\/avviso-insoluti$/.test(path)) {
      const idCliente = Number(path.split('/')[1]);
      const c = COLLEZIONI['clienti']().find((x: any) => x.id === idCliente);
      if (c) c.avvisoInsoluti = body?.attivo === true;
      return { success: true, avvisoInsoluti: body?.attivo === true };
    }
    // Canale PEC: la prova riesce, il controllo non trova esiti nuovi.
    if (path === 'sdi-pec/test') return { ok: true, smtp: '', imap: '', destinatario: 'sdi01@pec.fatturapa.it' };
    if (path === 'sdi-pec/controlla') return { ok: true, messaggiLetti: 0, aggiornati: [], inAttesa: 0 };
    if (path.endsWith('/print') || path.includes('xml')) return { ok: true };
    // Lettura documenti: l'eco generico non basta, la schermata si aspetta i
    // campi riconosciuti. Qui si finge un documento letto bene.
    if (path === 'ocr/fattura/testo') {
      // L'anteprima riconosce il tipo come fa il backend: dal testo del documento.
      const testo = String(body?.testo ?? '');
      const tipo = body?.tipo ?? (/documento di trasporto|d\.d\.t|ddt/i.test(testo.slice(0, 400)) ? 'DDT' : 'FATTURA');
      if (tipo === 'DDT') {
        return {
          ok: true,
          tipo: 'DDT',
          affidabilita: 0.8,
          riferimentiDdt: [],
          arriviCandidati: [],
          layoutRighe: ['codice', 'descrizione', 'quantita', 'ignora'],
          suggerito: {
            fornitore: 'Forniture Nord S.p.A.',
            pIvaFornitore: '00743110157',
            dataDoc: iso(8),
            numero: '445',
            totaleLordo: 0, totaleNetto: 0, totaleIva: 0,
            // Un DDT tipico: codice e quantità, nessun prezzo.
            righe: [
              { descrizione: 'Toner nero HP 26A', codice: 'ART-1234', quantita: 2, prezzo: 0, iva: 22, celle: ['ART-1234', 'Toner nero HP 26A', '2', 'PZ'] },
              { descrizione: 'Risma carta A4 80gr', codice: '7788990011', quantita: 10, prezzo: 0, iva: 22, celle: ['7788990011', 'Risma carta A4 80gr', '10', 'PZ'] },
              { descrizione: 'Nastro adesivo 50mm', codice: 'ART-9000', quantita: 24, prezzo: 0, iva: 22, celle: ['ART-9000', 'Nastro adesivo 50mm', '24', 'PZ'] },
            ],
          },
        };
      }
      return {
        ok: true,
        tipo: 'FATTURA',
        affidabilita: 1,
        riferimentiDdt: [{ numero: '445', data: iso(8) }],
        // Un arrivo merce corrispondente al DDT citato: è il caso da mostrare.
        arriviCandidati: vuoto ? [] : [
          { id: 31, numero: 'AM-31', data: iso(8), numeroDocumentoFornitore: '445', righe: 3 },
        ],
        layoutRighe: ['codice', 'descrizione', 'quantita', 'prezzo', 'iva', 'totale'],
        suggerito: {
          fornitore: 'ACME Forniture S.r.l.',
          pIvaFornitore: '00743110157',
          dataDoc: iso(3),
          numero: '2026/145',
          totaleLordo: 239.12,
          totaleNetto: 196,
          totaleIva: 43.12,
          righe: [
            { descrizione: 'Toner nero HP 26A', codice: 'ART-1234', quantita: 2, prezzo: 78.5, iva: 22, celle: ['ART-1234', 'Toner nero HP 26A', '2', '78,50', '22', '157,00'] },
            { descrizione: 'Risma carta A4 80gr', codice: '', quantita: 10, prezzo: 3.9, iva: 22, celle: ['', 'Risma carta A4 80gr', '10', '3,90', '22', '39,00'] },
          ],
        },
      };
    }
    if (path === 'ocr/ddt/conferma') {
      return { arrivoId: 77, numero: 'AM-77', fornitoreId: 1, righe: 3, abbinate: 2, caricateInMagazzino: 2 };
    }
    if (path === 'ocr/layout') {
      return { ok: true };
    }
    if (path === 'ocr/scontrino/testo') {
      return { ok: true, suggerito: { data: iso(1), importo: 24.9, negozio: 'Cartoleria Centrale', categoria: '', causale: '' } };
    }
    if (path === 'ocr/fattura/analizza-righe') {
      const righe = Array.isArray(body?.righe) ? body.righe : [];
      return {
        fornitoreId: vuoto ? null : 1,
        fornitoreNome: vuoto ? '' : 'ACME Forniture S.r.l.',
        duplicato: null,
        righe: righe.map((r: any) => ({ descrizione: r?.descrizione ?? '', candidati: [] })),
      };
    }
    return { success: true, ok: true, id: Math.floor(Math.random() * 9000) + 1000, ...(body && typeof body === 'object' ? body : {}) };
  }

  // Numerazione automatica dei documenti
  if (path.startsWith('next-number')) return { numero: vuoto ? 1 : N + 1 };

  // Prezzo di listino per cliente: non era mockato, quindi cadeva sull'array
  // vuoto e il componente leggeva `sorgente` undefined — cioè "non BASE" —
  // finendo per azzerare il prezzo della riga appena scelto il prodotto.
  if (/^listini\/resolve\/\d+\/\d+$/.test(path)) {
    const idProdotto = Number(path.split('/')[3]);
    const p = genProdotti().find((x) => x.id === idProdotto);
    return { prezzo: p?.prezzo ?? 0, sconto: 0, iva: p?.iva ?? 22, sorgente: 'BASE' };
  }

  // Stampa di una fattura: due DDT collegati, con le righe che sanno da quale
  // consegna arrivano. È il caso che la stampa deve raggruppare.
  if (/^fatture\/\d+\/print$/.test(path)) {
    const base: any = COLLEZIONI['fatture']()[0] ?? {};
    return {
      ...base,
      numero: base.numero ?? '2026/145',
      dataEmissione: iso(2),
      cliente: { ragioneSociale: 'Studio Rossi S.n.c.', via: 'Via Verdi 3', cap: '20100', citta: 'Milano', provincia: 'MI', pIva: '00950501007' },
      ddtCollegati: [
        { id: 31, numero: 'DDT/0031', data: iso(20) },
        { id: 32, numero: 'DDT/0032', data: iso(9) },
      ],
      righe: [
        { descrizione: 'Batteria 12V 60Ah', quantita: 4, prezzo: 78.5, iva: 22, sconto: 0, unitaMisura: 'PZ', tipo: 'PRODOTTO', ddtId: 31 },
        { descrizione: 'Batteria 12V 90Ah', quantita: 2, prezzo: 129, iva: 22, sconto: 0, unitaMisura: 'PZ', tipo: 'PRODOTTO', ddtId: 31 },
        { descrizione: 'Batteria moto 12V 9Ah', quantita: 6, prezzo: 41.9, iva: 22, sconto: 0, unitaMisura: 'PZ', tipo: 'PRODOTTO', ddtId: 32 },
        { descrizione: 'Trasporto', quantita: 1, prezzo: 15, iva: 22, sconto: 0, unitaMisura: '', tipo: 'PRODOTTO' },
      ],
      riferimenti: [],
      pagamenti: [],
    };
  }

  // Autofattura estero: bozza pronta e checklist delle verifiche.
  if (path === 'autofatture/nuovo') {
    return { numero: 'AF/2026/0004', data: iso(0), tipoDocumento: 'TD17', valuta: 'EUR', cambio: 1, stato: 'BOZZA', righe: [] };
  }
  if (/^autofatture\/\d+\/verifiche$/.test(path)) return verificheAutofattura(vuoto);

  // Dettaglio di un elemento
  const det = dettaglio(path);
  if (det) {
    const lista = COLLEZIONI[det.nome]();
    return lista.find((x: any) => x.id === det.id) ?? lista[0] ?? {};
  }

  // Sotto-risorse note del dettaglio (indirizzi, varianti, prezzi, …)
  if (/^clienti\/\d+\/indirizzi$/.test(path)) {
    return vuoto ? [] : [{ id: 1, nome: 'Cantiere via Verdi', via: 'Via Verdi 5', cap: '20121', citta: 'Milano', provincia: 'MI' }];
  }
  // Fatture da saldare nella forma del backend (residuo, scadenza, scaduta).
  // Solo i clienti con id dispari ne hanno: serve vedere anche il caso "nessun
  // avviso" scegliendo un altro cliente.
  if (/^clienti\/\d+\/fatture-insolute$/.test(path)) {
    const idCliente = Number(path.split('/')[1]);
    if (vuoto || idCliente % 2 === 0) return [];
    return [
      { id: 901, numero: '2026/0142', dataEmissione: iso(75), dataScadenza: iso(45), scaduta: true, totale: 1830.4, stato: 'EMESSA' },
      { id: 902, numero: '2026/0171', dataEmissione: iso(40), dataScadenza: iso(10), scaduta: true, totale: 612.0, stato: 'EMESSA' },
      { id: 903, numero: '2026/0196', dataEmissione: iso(12), dataScadenza: iso(-18), scaduta: false, totale: 2745.95, stato: 'EMESSA' },
    ];
  }
  if (/^clienti\/\d+\/top-prodotti$/.test(path)) {
    return vuoto ? [] : genProdotti().slice(0, 5).map((p) => ({ ...p, occorrenze: 7, quantitaTotale: 1200, ultimaVendita: iso(30) }));
  }
  if (/^prodotti\/\d+\/(fornitori|codici-alias)$/.test(path) || /^prodotto-varianti\//.test(path)) return [];

  // Aggregati e singoletti
  const agg = Object.keys(AGGREGATI).find((k) => path === k || path.startsWith(k + '?') || path.startsWith(k + '/'));
  if (agg) {
    const v = AGGREGATI[agg]();
    if (!vuoto) return v;
    return Array.isArray(v) ? [] : svuota(v);
  }

  // Collezioni
  const c = COLLEZIONI[path];
  if (c) return vuoto ? [] : c();

  // Sconosciuto: qualcosa di renderizzabile, mai un errore. Il path viene però
  // annotato: `window.__fixtureMancanti` elenca gli endpoint ancora senza dati
  // finti, cioè le schermate che l'audit vedrebbe più vuote del vero.
  segnalaMancante(path);
  return path.includes('count') || path.includes('status') || path.includes('config') ? {} : [];
}

/** Endpoint serviti dal fallback generico: da colmare man mano che si auditano le schermate. */
export const fixtureMancanti = new Set<string>();
function segnalaMancante(path: string) {
  fixtureMancanti.add(path);
  try { (window as any).__fixtureMancanti = [...fixtureMancanti].sort(); } catch { /* non in browser */ }
}

/** Azzera i numeri di un aggregato mantenendone la forma (stato "empty"). */
function svuota(v: any): any {
  if (v === null || typeof v !== 'object') return typeof v === 'number' ? 0 : v;
  // Un array annidato si svuota davvero: prima se ne copiavano gli elementi
  // azzerati, così lo stato "dati vuoti" mostrava N righe bianche invece
  // dell'elenco vuoto (si vedeva in Prima nota: 24 righe senza valori).
  if (Array.isArray(v)) return [];
  const out: any = {};
  for (const k of Object.keys(v)) out[k] = svuota(v[k]);
  return out;
}
