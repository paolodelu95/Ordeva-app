/**
 * USO CONTINUO — usa il software come lo userebbe un'azienda, e controlla che i
 * conti tornino. Non è un test di regressione sui casi noti: fa lavorare l'app
 * vera (Rust + SQLite + interfaccia Angular) su dati nuovi ogni volta e verifica
 * che le cose che DEVONO essere sempre vere restino vere.
 *
 * Perché serve: i test unitari coprono ciò a cui abbiamo già pensato. Qui il
 * software viene messo sotto stress con combinazioni che nessuno ha previsto —
 * sconti sopra il 100%, quantità a zero, clienti senza P.IVA, fatture pagate due
 * volte — e gli invarianti fanno da giudice.
 *
 * COME FUNZIONA
 *   1. avvia il backend vero in modalità diagnostica (ORDEVA_DIAG_PORT) su una
 *      cartella dati usa e getta: i tuoi archivi non vengono mai toccati;
 *   2. esegue cicli di lavoro casuali ma sensati (anagrafiche, fatture,
 *      pagamenti, note di credito), con un seme: stesso seme = stessa sequenza;
 *   3. dopo ogni azione verifica gli INVARIANTI (sotto);
 *   4. ogni tanto apre le pagine nel browser vero e raccoglie errori di console,
 *      richieste fallite e numeri a video che non coincidono con l'API;
 *   5. se trova qualcosa salva tutto (seme, richiesta, risposta, screenshot, il
 *      file SQLite) in docs/audit/uso-continuo/<data> ed esce con codice 1.
 *
 * INVARIANTI
 *   I1  il totale di un documento = somma delle righe (imponibile + IVA)
 *   I2  quel che salvi è quel che rileggi (numero, totale, numero di righe)
 *   I3  niente numeri di documento duplicati nello stesso anno
 *   I4  scadenzario: residuo = totale − pagato
 *   I5  ogni fattura emessa produce un XML che il backend stesso dichiara valido
 *   I6  nessuna risposta 5xx e nessun errore JavaScript in pagina
 *
 * USO
 *   node scripts/uso-continuo.mjs                    # 30 cicli, seme casuale
 *   node scripts/uso-continuo.mjs --cicli 200        # più a lungo
 *   node scripts/uso-continuo.mjs --minuti 30        # a tempo
 *   node scripts/uso-continuo.mjs --seme 12345       # ripete una sequenza
 *   node scripts/uso-continuo.mjs --visibile         # col browser a vista
 *   node scripts/uso-continuo.mjs --tieni-dati       # non cancella l'archivio
 *
 * PREREQUISITI
 *   frontend buildato (npm run build in frontend/) e binario compilato
 *   (cargo build in src-tauri/).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SPA = join(RADICE, 'frontend/dist/frontend/browser');
const BINARI = ['src-tauri/target/debug/ordeva-desktop', 'src-tauri/target/release/ordeva-desktop']
  .map(p => join(RADICE, p));

// ── Argomenti ────────────────────────────────────────────────────────────────
const arg = (nome, def) => {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
};
const flag = (nome) => process.argv.includes(`--${nome}`);
const CICLI = Number(arg('cicli', 30));
const MINUTI = Number(arg('minuti', 0));
const SEME = Number(arg('seme', Math.floor(Math.random() * 1e9)));
const VISIBILE = flag('visibile');
const TIENI_DATI = flag('tieni-dati');
const OGNI_QUANTI_UI = Number(arg('giro-ui', 10));

// ── Caso riproducibile: stesso seme, stessa sequenza ─────────────────────────
let stato = SEME >>> 0;
const rnd = () => {
  stato |= 0; stato = (stato + 0x6D2B79F5) | 0;
  let t = Math.imul(stato ^ (stato >>> 15), 1 | stato);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const fra = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const scegli = (arr) => arr[Math.floor(rnd() * arr.length)];
const soldi = (n) => Math.round(n * 100) / 100;

const COGNOMI = ['Rossi', 'Bianchi', 'Verdi', 'Ferrari', 'Costa', 'Greco', 'Russo', 'Marino', 'Gallo', 'Conti'];
const FORME = ['S.r.l.', 'S.p.A.', 'S.n.c.', '& C.', 'S.a.s.'];
const ARTICOLI = ['Pannello isolante', 'Tubo multistrato', 'Cemento 25kg', 'Profilo alluminio', 'Guaina bituminosa',
                  'Consulenza tecnica', 'Noleggio ponteggio', 'Smaltimento macerie'];
// Lo 0% da solo non basta per la fattura elettronica: serve una natura (N1…N7).
// Finché l'automatismo non sa scegliere il codice IVA giusto resta fuori, altrimenti
// segnalerebbe come difetto una nostra dimenticanza.
const IVE = [22, 10, 4];

// ── Raccolta dei problemi ────────────────────────────────────────────────────
const problemi = [];
const segnala = (invariante, cosa, dettagli) => {
  problemi.push({ invariante, cosa, dettagli, ciclo: cicloCorrente });
  console.log(`\n  ✗ [${invariante}] ${cosa}`);
  if (dettagli) console.log('    ' + JSON.stringify(dettagli).slice(0, 400));
};
let cicloCorrente = 0;

// ── Avvio del backend vero ───────────────────────────────────────────────────
const portaLibera = () => new Promise((ris) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ris(p)); });
});

async function avviaBackend(cartella, porta) {
  const bin = BINARI.find(existsSync);
  if (!bin) throw new Error('binario non trovato: lancia `cargo build` in src-tauri/');
  if (!existsSync(SPA)) throw new Error('SPA non trovata: lancia `npm run build` in frontend/');
  const proc = spawn(bin, [], {
    env: { ...process.env, DATA_DIR: cartella, ORDEVA_DIAG_PORT: String(porta), ORDEVA_SPA_DIR: SPA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  proc.stdout.on('data', d => log.push(String(d)));
  proc.stderr.on('data', d => log.push(String(d)));
  const pronto = await new Promise((ris) => {
    const scadenza = setTimeout(() => ris(false), 30000);
    const guarda = () => {
      if (log.join('').includes('DIAGNOSTICA PRONTA')) { clearTimeout(scadenza); ris(true); }
    };
    proc.stdout.on('data', guarda); proc.stderr.on('data', guarda);
  });
  if (!pronto) { proc.kill(); throw new Error('il backend non è partito:\n' + log.join('').slice(-2000)); }
  return { proc, log };
}

// ── Chiamate API, con registrazione degli errori del server ──────────────────
let base = '';
const chiamate = [];
// I 4xx non sono difetti (il server che dice di no è il suo mestiere), ma se sono
// tanti l'automatismo sta girando a vuoto e va sistemato lui, non il software.
const rifiuti = new Map();
const ultimiRifiuti = [];
async function api(metodo, percorso, corpo) {
  const url = `${base}/api/${percorso}`;
  const r = await fetch(url, {
    method: metodo,
    headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const testo = await r.text();
  let dati = null;
  try { dati = testo ? JSON.parse(testo) : null; } catch { dati = testo; }
  chiamate.push({ metodo, percorso, stato: r.status });
  if (r.status >= 400 && r.status < 500) {
    const chiave = `${metodo} ${percorso.split('/')[0]} → ${r.status}`;
    rifiuti.set(chiave, (rifiuti.get(chiave) ?? 0) + 1);
    ultimiRifiuti.push({ chiave, inviato: corpo, risposta: String(testo).slice(0, 200) });
    if (ultimiRifiuti.length > 20) ultimiRifiuti.shift();
  }
  if (r.status >= 500) {
    segnala('I6', `${metodo} ${percorso} → ${r.status}`, { inviato: corpo, risposta: String(testo).slice(0, 300) });
  }
  return { ok: r.ok, stato: r.status, dati };
}

/** Dati dell'azienda: senza, nessun XML può essere valido e I5 sparerebbe a salve. */
async function preparaAzienda() {
  await api('PUT', 'azienda', {
    ragioneSociale: 'Collaudo Continuo S.r.l.',
    pIva: '00743110157', codiceFiscale: '00743110157',
    // Il campo si chiama `indirizzo`, non `via` (quello è dei clienti).
    indirizzo: 'Via della Prova 12', cap: '20090', citta: 'Assago', provincia: 'MI', stato: 'Italia',
    regimeFiscale: 'RF01', email: 'amministrazione@collaudo.test',
  });
  const r = await api('GET', 'azienda');
  const mancanti = ['ragioneSociale', 'pIva', 'indirizzo', 'cap', 'citta'].filter(k => !r.dati?.[k]);
  if (mancanti.length) segnala('I2', `dati azienda non salvati (${mancanti.join(', ')}): il resto del giro non ha senso`);
}

/** Il numero lo chiede al backend, esattamente come fa l'interfaccia. */
async function prossimoNumero(tipo) {
  const r = await api('GET', `next-number/${tipo}`);
  return r.dati?.numero ?? r.dati?.next ?? null;
}

// ── Le azioni: quello che farebbe una persona in una giornata ────────────────
const creaCliente = async () => {
  const nome = `${scegli(COGNOMI)} ${scegli(['Impianti', 'Costruzioni', 'Servizi', 'Forniture'])} ${scegli(FORME)}`;
  // Chi è senza P.IVA (privato) ha il codice fiscale: per lo SdI serve uno dei due.
  const privato = rnd() < 0.25;
  const citta = scegli([['Milano', 'MI', '20100'], ['Roma', 'RM', '00100'],
                        ['Torino', 'TO', '10100'], ['Napoli', 'NA', '80100']]);
  const r = await api('POST', 'clienti', {
    ragioneSociale: nome,
    pIva: privato ? '' : String(fra(10000000000, 99999999999)),
    codiceFiscale: privato ? `RSS${scegli(COGNOMI).slice(0, 3).toUpperCase()}80A01F205X` : '',
    email: rnd() > 0.5 ? `info@${scegli(COGNOMI).toLowerCase()}.it` : '',
    via: `Via ${scegli(COGNOMI)} ${fra(1, 180)}`,
    cap: citta[2], citta: citta[0], provincia: citta[1], stato: 'Italia',
    sdi: privato ? '0000000' : 'M5UXCR1',
  });
  return r.dati?.id ?? null;
};

const creaProdotto = async () => {
  const r = await api('POST', 'prodotti', {
    codice: `ART-${fra(1000, 9999)}-${fra(10, 99)}`,
    descrizione: `${scegli(ARTICOLI)} ${fra(10, 200)}`,
    prezzo: soldi(fra(1, 4000) + rnd()),
    iva: scegli(IVE),
    unitaMisura: scegli(['pz', 'mq', 'kg', 'h']),
    quantita: fra(0, 500),
  });
  return r.dati?.id ?? null;
};

const creaFattura = async (clienti, prodotti) => {
  if (!clienti.length) return null;
  const n = fra(1, 5);
  const righe = Array.from({ length: n }, () => {
    const p = prodotti.length && rnd() > 0.3 ? scegli(prodotti) : null;
    return {
      prodottoId: p?.id ?? null,
      descrizione: p?.descrizione ?? `${scegli(ARTICOLI)} a misura`,
      quantita: rnd() > 0.08 ? fra(1, 30) : 0,           // qualche riga a zero, apposta
      prezzo: soldi(fra(1, 3000) + rnd()),
      sconto: rnd() > 0.7 ? fra(0, 40) : 0,
      iva: p?.iva ?? scegli(IVE),
      unitaMisura: 'pz',
    };
  });
  const r = await api('POST', 'fatture', {
    clienteId: scegli(clienti).id,
    numero: await prossimoNumero('fatture'),
    dataEmissione: dataCasuale(),
    stato: 'EMESSA',
    righe,
    note: '',
  });
  return r.dati?.id ?? null;
};

const registraPagamento = async (fattura) => {
  const totale = Number(fattura.totale ?? 0);
  if (!(totale > 0)) return;
  // Metà volte saldo pieno, metà un acconto: il residuo dev'essere sempre coerente.
  const importo = rnd() > 0.5 ? totale : soldi(totale * (0.2 + rnd() * 0.5));
  await api('POST', 'pagamenti', {
    fatturaId: fattura.id, dataPagamento: dataCasuale(), importo,
    tipo: 'ENTRATA', metodo: scegli(['BONIFICO', 'CONTANTI', 'ASSEGNO']), saldato: true,
  });
};

const creaNotaCredito = async (fattura) => {
  const r = await api('GET', `fatture/${fattura.id}`);
  const righe = (r.dati?.righe ?? []).slice(0, 1).map(x => ({
    descrizione: x.descrizione, quantita: x.quantita, prezzo: x.prezzo, iva: x.iva,
  }));
  if (!righe.length) return;
  await api('POST', 'note-credito', {
    clienteId: fattura.clienteId, fatturaId: fattura.id,
    numero: await prossimoNumero('note-credito'),
    dataEmissione: dataCasuale(), stato: 'EMESSA', righe,
  });
};

/** DDT al cliente: la merce esce dal magazzino prima della fattura. */
const creaDdt = async (clienti, prodotti) => {
  if (!clienti.length || !prodotti.length) return null;
  const righe = Array.from({ length: fra(1, 3) }, () => {
    const p = scegli(prodotti);
    return {
      prodottoId: p.id, descrizione: p.descrizione, quantita: fra(1, 10),
      prezzo: soldi(fra(1, 900) + rnd()), iva: p.iva ?? 22, unitaMisura: 'pz',
      scaricaMagazzino: true,
    };
  });
  const r = await api('POST', 'ddt', {
    clienteId: scegli(clienti).id, tipo: 'CLIENTE',
    numero: await prossimoNumero('ddt'),
    dataEmissione: dataCasuale(), stato: 'EMESSO',
    causaleTrasporto: 'Vendita', aspettoBeni: 'Colli', righe,
  });
  return r.dati?.id ?? null;
};

/** Fattura differita: uno o più DDT diventano una fattura sola (TD24). */
const fatturaDaDdt = async (ddtIds, clienteId) => {
  if (!ddtIds.length) return null;
  const r = await api('POST', 'fatture/da-ddt', {
    items: [{ clienteId, ddtIds, tipoPagamentoId: null }],
  });
  return r.dati?.fatture?.[0]?.id ?? null;
};

/**
 * Fine mese: si fatturano TUTTI i DDT rimasti, raggruppati per cliente — è quello
 * che fa il bottone "Genera da documenti di trasporto", ed è il percorso dove un
 * errore costa di più (merce consegnata e non fatturata, o fatturata due volte).
 */
const fatturazioneDiMassa = async () => {
  const daFare = (await api('GET', 'ddt/non-fatturati')).dati ?? [];
  if (!Array.isArray(daFare) || daFare.length < 2) return null;

  // Stesso raggruppamento del dialog: un gruppo per cliente.
  const perCliente = new Map();
  for (const d of daFare) {
    const k = d.clienteId ?? 0;
    if (!perCliente.has(k)) perCliente.set(k, []);
    perCliente.get(k).push(d);
  }
  const items = [...perCliente.entries()].map(([clienteId, ddts]) => ({
    clienteId: clienteId || null,
    ddtIds: ddts.map(d => d.id),
    tipoPagamentoId: null,
  }));
  const attesi = new Map(items.map(i => [i.clienteId, i.ddtIds]));

  const r = await api('POST', 'fatture/da-ddt', { items });
  const generate = r.dati?.fatture ?? [];

  // I8-bis: una fattura per cliente, e nessun DDT deve restare indietro.
  if (generate.length !== items.length) {
    segnala('I8', `fatturazione di massa: ${items.length} clienti da fatturare, ${generate.length} fatture generate`);
  }
  const rimasti = (await api('GET', 'ddt/non-fatturati')).dati ?? [];
  if (Array.isArray(rimasti) && rimasti.length) {
    segnala('I8', `dopo la fatturazione di massa restano ${rimasti.length} DDT da fatturare`,
      { numeri: rimasti.slice(0, 5).map(d => d.numero) });
  }

  // I8-ter: il totale della fattura è la somma dei DDT che l'hanno generata.
  for (const f of generate) {
    const det = (await api('GET', `fatture/${f.id}`)).dati;
    if (!det) continue;
    const ddtIds = attesi.get(det.clienteId) ?? [];
    let sommaDdt = 0;
    for (const id of ddtIds) {
      const d = (await api('GET', `ddt/${id}`)).dati;
      sommaDdt += Number(d?.totale ?? 0);
    }
    if (ddtIds.length && Math.abs(soldi(sommaDdt) - Number(det.totale ?? 0)) > 0.011) {
      segnala('I8', `fattura di massa ${det.numero}: totale ${det.totale}, i DDT sommano ${soldi(sommaDdt)}`,
        { ddt: ddtIds.length });
    }
    await verificaFattura(f.id);
    await verificaFatturaDaDdt(f.id, ddtIds);
  }
  return generate.length;
};

/** Ordine al fornitore, poi arrivo della merce: il magazzino si carica. */
const creaOrdineFornitore = async (fornitori, prodotti) => {
  if (!fornitori.length || !prodotti.length) return null;
  const righe = Array.from({ length: fra(1, 3) }, () => {
    const p = scegli(prodotti);
    return { prodottoId: p.id, descrizione: p.descrizione, quantita: fra(1, 20),
             prezzo: soldi(fra(1, 500) + rnd()), iva: p.iva ?? 22, unitaMisura: 'pz' };
  });
  const r = await api('POST', 'ordini', {
    tipo: 'FORNITORE', fornitoreId: scegli(fornitori).id,
    numero: await prossimoNumero('ordini'),
    dataOrdine: dataCasuale(), stato: 'APERTO', righe,
  });
  return r.dati?.id ?? null;
};

const creaArrivoMerce = async (fornitori, prodotti) => {
  if (!fornitori.length || !prodotti.length) return null;
  const righe = Array.from({ length: fra(1, 3) }, () => {
    const p = scegli(prodotti);
    return { prodottoId: p.id, descrizione: p.descrizione, quantita: fra(1, 25),
             prezzoAcquisto: soldi(fra(1, 400) + rnd()), unitaMisura: 'pz' };
  });
  const r = await api('POST', 'arrivi-merce', {
    fornitoreId: scegli(fornitori).id,
    numero: await prossimoNumero('arrivi-merce'),
    data: dataCasuale(), stato: 'CONFERMATO',
    numeroDocumentoFornitore: `DDT-F/${fra(100, 999)}`, righe,
  });
  return r.dati?.id ?? null;
};

/** Inventario: la quantità contata non coincide con quella a sistema. */
const rettificaGiacenza = async (prodotti) => {
  if (!prodotti.length) return;
  const p = scegli(prodotti);
  await api('POST', `prodotti/${p.id}/rettifica`, {
    quantita: fra(0, 300), note: 'Conta di magazzino',
  });
};

const creaFornitore = async () => {
  const citta = scegli([['Milano', 'MI', '20100'], ['Bologna', 'BO', '40100'], ['Bari', 'BA', '70100']]);
  const r = await api('POST', 'fornitori', {
    ragioneSociale: `${scegli(COGNOMI)} Forniture ${scegli(FORME)}`,
    pIva: String(fra(10000000000, 99999999999)),
    via: `Via ${scegli(COGNOMI)} ${fra(1, 90)}`,
    cap: citta[2], citta: citta[0], provincia: citta[1], stato: 'Italia',
  });
  return r.dati?.id ?? null;
};

/** Emette un buono acquisto con importo casuale, libero (senza incasso). */
const emettiBuono = async () => {
  const r = await api('POST', 'buoni', { importo: soldi(fra(5, 300) + rnd()) });
  return r.dati?.codice ? r.dati : null;
};

/**
 * Riscuote un buono in una nuova vendita al banco: a volte la spesa è minore
 * del valore del buono (deve nascere un buono residuo), a volte è maggiore
 * (il resto va pagato con un altro metodo, pagamento misto).
 */
const riscuotiBuono = async (buono) => {
  const copreTuttoESupera = rnd() > 0.5;
  const prezzoRiga = copreTuttoESupera
    ? soldi(buono.importo * (0.3 + rnd() * 0.6))     // spesa minore del buono: residuo atteso
    : soldi(buono.importo + fra(1, 50) + rnd());      // spesa maggiore: serve un altro metodo
  const righe = [{ descrizione: 'Riscossione buono', quantita: 1, prezzo: prezzoRiga, sconto: 0, iva: 0, unitaMisura: 'pz' }];
  const body = { numero: await prossimoNumero('vendite-banco'), data: dataCasuale(), righe, buono: { codice: buono.codice } };
  if (!copreTuttoESupera) {
    body.pagamenti = [{ metodo: 'CONTANTI', importo: soldi(prezzoRiga - buono.importo) }];
  }
  const r = await api('POST', 'vendite-banco', body);
  return { ok: r.ok, residuoAtteso: copreTuttoESupera, buonoResiduo: r.dati?.buonoResiduo };
};

const dataCasuale = () => {
  const oggi = new Date();
  const d = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() - fra(0, 300));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ── Gli invarianti: il giudice ───────────────────────────────────────────────
/** I1+I2: il totale è la somma delle righe, e rileggendo il documento non cambia. */
async function verificaFattura(id) {
  const r = await api('GET', `fatture/${id}`);
  const f = r.dati;
  if (!f) { segnala('I2', `fattura ${id} salvata ma non rileggibile`); return null; }
  const atteso = (f.righe ?? []).reduce((acc, x) => {
    const imponibile = Number(x.quantita) * Number(x.prezzo) * (1 - Number(x.sconto ?? 0) / 100);
    return acc + imponibile * (1 + Number(x.iva ?? 0) / 100);
  }, 0);
  const scarto = Math.abs(soldi(atteso) - Number(f.totale ?? 0));
  if (scarto > 0.011) {
    segnala('I1', `fattura ${f.numero}: totale ${f.totale} ma le righe fanno ${soldi(atteso)}`,
      { scarto: soldi(scarto), righe: f.righe?.map(x => ({ q: x.quantita, p: x.prezzo, sc: x.sconto, iva: x.iva })) });
  }
  return f;
}

/** I3: due documenti con lo stesso numero nello stesso anno non devono esistere. */
async function verificaNumerazione() {
  for (const tipo of ['fatture', 'note-credito', 'ddt', 'preventivi', 'ordini', 'arrivi-merce']) {
    const r = await api('GET', tipo);
    const elenco = Array.isArray(r.dati) ? r.dati : (r.dati?.items ?? []);
    const visti = new Map();
    for (const d of elenco) {
      const chiave = `${d.numero}`;
      if (!d.numero) continue;
      if (visti.has(chiave)) {
        segnala('I3', `${tipo}: numero ${d.numero} usato due volte`, { id1: visti.get(chiave), id2: d.id });
      }
      visti.set(chiave, d.id);
    }
  }
}

/** I4: quel che resta da incassare = totale − già pagato. */
async function verificaScadenzario() {
  const [sc, fat] = await Promise.all([api('GET', 'scadenzario'), api('GET', 'fatture')]);
  const voci = Array.isArray(sc.dati) ? sc.dati : (sc.dati?.items ?? []);
  const perId = new Map((Array.isArray(fat.dati) ? fat.dati : []).map(f => [f.id, f]));
  for (const v of voci) {
    if (v.tipo !== 'ENTRATA' && v.tipo !== 'entrata') continue;
    const f = perId.get(v.fatturaId ?? v.documentoId);
    if (!f) continue;
    const residuo = Number(v.residuo ?? (Number(v.totale ?? 0) - Number(v.pagato ?? 0)));
    const atteso = soldi(Number(f.totale ?? 0) - Number(f.pagato ?? v.pagato ?? 0));
    if (Number.isFinite(residuo) && Number.isFinite(atteso) && Math.abs(residuo - atteso) > 0.011) {
      segnala('I4', `scadenzario ${f.numero}: residuo ${residuo}, atteso ${atteso}`,
        { totale: f.totale, pagato: v.pagato });
    }
  }
}

/** I5: l'XML della fattura dev'essere valido secondo il backend stesso. */
async function verificaXml(id, numero) {
  const r = await api('GET', `fattura-xml/${id}/validate`);
  if (r.stato >= 500) return;                       // già segnalato come I6
  const esito = r.dati;
  const valido = esito?.valid ?? esito?.ok ?? esito?.valido;
  if (valido === false) {
    segnala('I5', `fattura ${numero}: XML non valido`, { errori: esito?.errors ?? esito?.errori });
  }
}

/**
 * I7: il magazzino non perde pezzi per strada. Non guarda il valore assoluto
 * (dipende da come è nato il prodotto) ma la VARIAZIONE: quanto è cambiata la
 * giacenza dev'essere esattamente quanto dicono i movimenti registrati.
 */
async function fotografiaMagazzino() {
  const [pr, mv] = await Promise.all([api('GET', 'prodotti'), api('GET', 'movimenti-magazzino')]);
  const giacenze = new Map();
  for (const p of (Array.isArray(pr.dati) ? pr.dati : [])) giacenze.set(p.id, Number(p.quantita ?? 0));
  const movimenti = new Map();
  for (const m of (Array.isArray(mv.dati) ? mv.dati : [])) {
    const segno = String(m.tipo).toUpperCase() === 'CARICO' ? 1 : -1;
    movimenti.set(m.prodottoId, (movimenti.get(m.prodottoId) ?? 0) + segno * Number(m.quantita ?? 0));
  }
  return { giacenze, movimenti };
}

function confrontaMagazzino(prima, dopo, dopoCosa) {
  for (const [id, gia] of dopo.giacenze) {
    const giaPrima = prima.giacenze.get(id);
    if (giaPrima === undefined) continue;                    // prodotto nato dopo la foto
    const variazioneGiacenza = soldi(gia - giaPrima);
    const variazioneMovimenti = soldi((dopo.movimenti.get(id) ?? 0) - (prima.movimenti.get(id) ?? 0));
    if (Math.abs(variazioneGiacenza - variazioneMovimenti) > 0.001) {
      segnala('I7', `magazzino disallineato dopo ${dopoCosa} (prodotto ${id})`,
        { giacenza: `${giaPrima} → ${gia}`, variazioneGiacenza, variazioneMovimenti });
    }
  }
}

/**
 * I8: la fattura differita deve contenere le righe dei DDT che la generano, i DDT
 * devono risultare fatturati, e il tipo documento dev'essere TD24 (non TD01):
 * è la differenza fra "fattura immediata" e "fattura differita da DDT" per lo SdI.
 */
async function verificaFatturaDaDdt(idFattura, ddtIds) {
  const f = (await api('GET', `fatture/${idFattura}`)).dati;
  if (!f) { segnala('I8', `fattura differita ${idFattura} non rileggibile`); return; }
  // Il legame fattura↔DDT si legge dall'ELENCO: il dettaglio, per scelta dichiarata
  // nel codice, non fa la join e restituisce sempre fatturaId nullo.
  const elenco = (await api('GET', 'ddt')).dati ?? [];
  const perId = new Map((Array.isArray(elenco) ? elenco : []).map(d => [d.id, d]));
  let righeAttese = 0;
  let ddtPrecedente = false;
  for (const idDdt of ddtIds) {
    const dettaglio = (await api('GET', `ddt/${idDdt}`)).dati;
    if (dettaglio) {
      righeAttese += (dettaglio.righe ?? []).length;
      // Stessa regola del prodotto (xml.rs, tipo_documento_fattura): TD24 solo
      // se il DDT precede la data della fattura. Un DDT datato lo stesso
      // giorno della fattura (capita: la data del DDT nel giro è casuale fino
      // a 300 giorni fa, e può uscire "oggi") non è un differimento vero, ed
      // è fiscalmente corretto che resti TD01.
      if (dettaglio.dataEmissione && f.dataEmissione && dettaglio.dataEmissione < f.dataEmissione) {
        ddtPrecedente = true;
      }
    }
    const inElenco = perId.get(idDdt);
    if (inElenco && !inElenco.fatturaId) {
      segnala('I8', `DDT ${inElenco.numero} fatturato ma nell'elenco risulta ancora da fatturare`, { fattura: f.numero });
    }
  }
  // E non deve restare nella lista di quelli da fatturare: sarebbe doppia fatturazione.
  const daFatturare = (await api('GET', 'ddt/non-fatturati')).dati ?? [];
  for (const idDdt of ddtIds) {
    if ((Array.isArray(daFatturare) ? daFatturare : []).some(d => d.id === idDdt)) {
      segnala('I8', `DDT ${idDdt} già fatturato ma ancora fra quelli da fatturare`, { fattura: f.numero });
    }
  }
  const righeFattura = (f.righe ?? []).length;
  if (righeFattura < righeAttese) {
    segnala('I8', `fattura ${f.numero}: ${righeFattura} righe, i DDT ne portavano ${righeAttese}`);
  }
  const atteso = ddtPrecedente ? 'TD24' : 'TD01';
  const xml = await api('GET', `fattura-xml/${idFattura}`);
  if (typeof xml.dati === 'string' && xml.dati.includes('<TipoDocumento>')) {
    const tipo = xml.dati.match(/<TipoDocumento>(\w+)<\/TipoDocumento>/)?.[1];
    if (tipo && tipo !== atteso) {
      segnala('I8', `fattura da DDT ${f.numero}: TipoDocumento ${tipo}, atteso ${atteso}`,
        { dataFattura: f.dataEmissione, ddtPrecedente });
    }
  }
}

/**
 * I9 — modificare non deve rovinare. Si riapre una fattura esistente, si cambia
 * la quantità di una riga e si risalva: il totale deve cambiare esattamente di
 * quanto ci si aspetta, il numero non deve cambiare, le righe non devono
 * sparire. È la strada dove i dati si rovinano in silenzio: chi salva non
 * riguarda, e l'errore si scopre mesi dopo sul commercialista.
 */
async function verificaModifica(id) {
  const prima = (await api('GET', `fatture/${id}`)).dati;
  if (!prima?.righe?.length) return;
  const righe = prima.righe.map(r => ({ ...r }));
  const i = Math.floor(rnd() * righe.length);
  const vecchiaQta = Number(righe[i].quantita ?? 0);
  const nuovaQta = Math.max(1, vecchiaQta + fra(1, 5));
  righe[i].quantita = nuovaQta;

  const r = await api('PUT', `fatture/${id}`, { ...prima, righe });
  if (!r.ok && r.stato !== 409) {
    // 409 = numero in conflitto: è il server che fa il suo mestiere, non un difetto.
    if (r.stato < 400) segnala('I9', `modifica fattura ${prima.numero} non riuscita`, { stato: r.stato });
    return;
  }
  const dopo = (await api('GET', `fatture/${id}`)).dati;
  if (!dopo) { segnala('I9', `fattura ${prima.numero} sparita dopo il salvataggio`); return; }
  if (dopo.numero !== prima.numero) {
    segnala('I9', `il numero è cambiato salvando: ${prima.numero} → ${dopo.numero}`);
  }
  if ((dopo.righe ?? []).length !== righe.length) {
    segnala('I9', `fattura ${prima.numero}: righe ${righe.length} prima del salvataggio, ${(dopo.righe ?? []).length} dopo`);
  }
  const rigaPrima = righe[i];
  const attesoDelta = (nuovaQta - vecchiaQta) * Number(rigaPrima.prezzo ?? 0)
    * (1 - Number(rigaPrima.sconto ?? 0) / 100) * (1 + Number(rigaPrima.iva ?? 0) / 100);
  const deltaVero = Number(dopo.totale ?? 0) - Number(prima.totale ?? 0);
  if (Math.abs(soldi(attesoDelta) - soldi(deltaVero)) > 0.011) {
    segnala('I9', `fattura ${prima.numero}: cambiata una quantità, il totale è variato di ${soldi(deltaVero)} invece di ${soldi(attesoDelta)}`,
      { qta: `${vecchiaQta} → ${nuovaQta}`, prezzo: rigaPrima.prezzo, iva: rigaPrima.iva });
  }
}

/**
 * I10 — cancellare deve pulire. Un documento eliminato non deve restare da
 * nessuna parte: né leggibile, né nell'elenco, né nello scadenzario. Gli
 * strascichi sono la causa di quei numeri che "non tornano e non si capisce".
 */
async function verificaEliminazione(id) {
  const f = (await api('GET', `fatture/${id}`)).dati;
  if (!f) return;
  const r = await api('DELETE', `fatture/${id}`);
  if (r.stato >= 400) return;                       // rifiuto legittimo (es. documento bloccato)

  const riletta = await api('GET', `fatture/${id}`);
  if (riletta.stato !== 404 && riletta.dati) {
    segnala('I10', `fattura ${f.numero} eliminata ma ancora leggibile`);
  }
  const elenco = (await api('GET', 'fatture')).dati ?? [];
  if (Array.isArray(elenco) && elenco.some(x => x.id === id)) {
    segnala('I10', `fattura ${f.numero} eliminata ma ancora nell'elenco`);
  }
  const scad = (await api('GET', 'scadenzario')).dati ?? [];
  const voci = Array.isArray(scad) ? scad : (scad.items ?? []);
  if (voci.some(v => (v.fatturaId ?? v.documentoId) === id)) {
    segnala('I10', `fattura ${f.numero} eliminata ma ancora nello scadenzario`);
  }
}

/**
 * I11 — se scrivi i prezzi IVA inclusa, il totale è quello che ti aspetti.
 *
 * 15 pezzi a 65,00 ivati + 10 a 75,00 ivati fanno 1.725,00, non 1.725,08. Gli
 * otto centesimi nascevano dallo scorporo arrotondato a 2 decimali (53,28
 * invece di 53,278689) e rimoltiplicato per la quantità — e capitava in DDT,
 * preventivi, ordini e acquisti ma non in fattura, perché ognuno arrotondava a
 * modo suo. Questo controllo si scrive i prezzi a mano nell'interfaccia, come
 * farebbe una persona, e guarda il totale a video.
 */
async function verificaPrezziIvati(pagina) {
  const casi = [[15, 65], [10, 75]];
  const atteso = casi.reduce((s, [q, p]) => s + q * p, 0);      // 1725
  // Il DDT resta fuori: il suo selettore cliente è un elenco a tendina suo, che
  // l'automazione non riesce a chiudere prima di scrivere nelle righe — e un
  // controllo che segnala guasti inesistenti smette di essere creduto. Lì la
  // verifica è stata fatta a mano (15×65 + 10×75 ivati = 1.725,00).
  for (const rotta of ['fatture', 'preventivi', 'ordini']) {
    try {
      await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle', timeout: 20000 });
      await pagina.waitForTimeout(600);
      await pagina.locator('.page-header .mat-mdc-unelevated-button').first().click({ timeout: 8000 });
      await pagina.waitForTimeout(1100);
      // intestatario: la prima voce che si trova
      await pagina.locator('.mat-mdc-dialog-container .mat-mdc-select, .mat-mdc-dialog-container input').first().click({ timeout: 6000 });
      await pagina.waitForTimeout(500);
      const opzione = pagina.locator('.mat-mdc-option').first();
      if (await opzione.count()) await opzione.click().catch(() => {});
      await pagina.waitForTimeout(600);
      // Il pannello della ricerca cliente (nei DDT è un elenco suo, non un
      // autocomplete Material) resta aperto sopra le righe: si chiude cliccando
      // altrove, come farebbe una persona.
      await pagina.locator('.mat-mdc-dialog-container:last-of-type .dialog-hero-title')
        .first().click({ timeout: 4000 }).catch(() => {});
      await pagina.waitForTimeout(500);
      // Scegliendo un cliente con insoluti si apre l'avviso "fatture insolute",
      // che copre le righe: va chiuso anche quello.
      for (let tentativi = 0; tentativi < 3; tentativi++) {
        const aperti = await pagina.locator('.mat-mdc-dialog-container').count();
        if (aperti <= 1) break;
        await pagina.keyboard.press('Escape');
        await pagina.waitForTimeout(400);
      }

      for (let i = 0; i < casi.length; i++) {
        const [q, prezzo] = casi[i];
        const tr = `.mat-mdc-dialog-container:last-of-type .righe-table tbody tr:nth-child(${i + 1})`;
        await pagina.locator(`${tr} input`).nth(1).fill(`Articolo ${i + 1}`);
        const numeri = pagina.locator(`${tr} input[type=number]`);
        await numeri.nth(0).fill(String(q)); await numeri.nth(0).dispatchEvent('change');
        await numeri.nth(1).fill(String(prezzo)); await numeri.nth(1).dispatchEvent('change');
        await pagina.waitForTimeout(350);
        if (i === 0) {
          await pagina.locator('button:has-text("Aggiungi riga")').first().click({ timeout: 6000 }).catch(() => {});
          await pagina.waitForTimeout(400);
        }
      }
      await pagina.waitForTimeout(400);
      const testo = await pagina.evaluate(() =>
        document.querySelector('.doc-totals-strip, .righe-totali')?.innerText?.replace(/\s+/g, ' ') ?? '');
      const trovato = testo.match(/\btotale\s+([\d.]+,\d{2})/i)?.[1];
      const numero = trovato ? Number(trovato.replace(/\./g, '').replace(',', '.')) : NaN;
      if (!Number.isFinite(numero)) {
        segnala('I11', `/${rotta}: totale non leggibile dopo aver scritto i prezzi ivati`, { testo: testo.slice(0, 120) });
      } else if (Math.abs(numero - atteso) > 0.001) {
        segnala('I11', `/${rotta}: 15×65 + 10×75 ivati danno ${numero}, atteso ${atteso}`,
          { differenza: Math.round((numero - atteso) * 100) / 100 });
      }
    } catch (e) {
      const foto = join(tmpdir(), `ivati-${rotta}.png`);
      await pagina.screenshot({ path: foto }).catch(() => {});
      segnala('I11', `/${rotta}: prova dei prezzi ivati interrotta`,
        { errore: String(e).split('\n')[0].slice(0, 120), foto });
    }
    await pagina.keyboard.press('Escape').catch(() => {});
    await pagina.waitForTimeout(400);
    await pagina.keyboard.press('Escape').catch(() => {});
    await pagina.waitForTimeout(300);
  }
}

/**
 * I12 — un buono riscosso sparisce dagli attivi e finisce nello storico con
 * l'esito giusto (con o senza buono residuo), e il codice consumato non deve
 * mai più risultare fra i buoni attivi (nessuna doppia spesa).
 */
async function verificaBuono(buono, esito) {
  const attivi = (await api('GET', 'buoni')).dati ?? [];
  if ((Array.isArray(attivi) ? attivi : []).some(b => b.codice === buono.codice)) {
    segnala('I12', `buono ${buono.codice} riscosso ma ancora fra gli attivi`);
  }
  const storico = (await api('GET', 'buoni/storico')).dati ?? [];
  const voce = (Array.isArray(storico) ? storico : []).find(s => s.codice === buono.codice);
  if (!voce) {
    segnala('I12', `buono ${buono.codice} riscosso ma non compare nello storico`);
    return;
  }
  if (esito.residuoAtteso) {
    if (voce.esito !== 'REDENTO_CON_RESIDUO' || !voce.buonoResiduoCodice) {
      segnala('I12', `buono ${buono.codice}: atteso un residuo, esito ${voce.esito}`, { buonoResiduo: esito.buonoResiduo });
    }
  } else if (voce.esito !== 'REDENTO') {
    segnala('I12', `buono ${buono.codice}: esito ${voce.esito}, atteso REDENTO`);
  }
}

// ── Il giro nel browser: la faccia dell'app, coi dati appena creati ──────────
const ROTTE_UI = ['dashboard', 'fatture', 'clienti', 'prodotti', 'scadenzario', 'pagamenti',
                  'note-credito', 'fatture-elettroniche', 'prima-nota', 'report',
                  'ddt', 'magazzino', 'arrivi-merce', 'ordini-fornitore', 'fornitori'];

async function giroUi(pagina) {
  for (const rotta of ROTTE_UI) {
    const errori = [];
    const fallite = [];
    const suErrore = (e) => errori.push(String(e).slice(0, 300));
    const suConsole = (m) => { if (m.type() === 'error') errori.push(m.text().slice(0, 300)); };
    const suRisposta = (r) => { if (r.status() >= 500) fallite.push(`${r.status()} ${r.url().split('/api/')[1] ?? r.url()}`); };
    pagina.on('pageerror', suErrore); pagina.on('console', suConsole); pagina.on('response', suRisposta);
    try {
      await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle', timeout: 20000 });
      await pagina.waitForTimeout(600);
      const vuota = await pagina.evaluate(() => (document.body.innerText || '').trim().length < 40);
      if (vuota) segnala('I6', `/${rotta}: pagina praticamente vuota`);
    } catch (e) {
      segnala('I6', `/${rotta}: non si apre`, { errore: String(e).split('\n')[0] });
    }
    pagina.off('pageerror', suErrore); pagina.off('console', suConsole); pagina.off('response', suRisposta);
    if (errori.length) segnala('I6', `/${rotta}: ${errori.length} errori in pagina`, { primi: errori.slice(0, 3) });
    if (fallite.length) segnala('I6', `/${rotta}: richieste fallite`, { primi: fallite.slice(0, 3) });
  }
}

// ── Il ciclo ─────────────────────────────────────────────────────────────────
async function main() {
  const cartella = mkdtempSync(join(tmpdir(), 'ordeva-uso-'));
  const porta = await portaLibera();
  base = `http://127.0.0.1:${porta}`;
  console.log(`uso continuo — seme ${SEME}, dati in ${cartella}`);
  const { proc, log } = await avviaBackend(cartella, porta);

  const browser = await chromium.launch({ headless: !VISIBILE, executablePath: process.env.CHROMIUM || undefined });
  const pagina = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await preparaAzienda();

  const clienti = [], fornitori = [], prodotti = [];
  let fatture = [];
  let ddtDaFatturare = [];
  let buoniAttivi = [];
  const scadenza = MINUTI ? Date.now() + MINUTI * 60000 : 0;
  const finito = (i) => (scadenza ? Date.now() > scadenza : i >= CICLI);

  try {
    for (let i = 0; !finito(i); i++) {
      cicloCorrente = i + 1;
      process.stdout.write(`\r  ciclo ${cicloCorrente}${scadenza ? '' : '/' + CICLI} · ${problemi.length} problemi   `);

      if (clienti.length < 3 || rnd() > 0.7) {
        const id = await creaCliente();
        if (id) clienti.push({ id });
      }
      if (prodotti.length < 5 || rnd() > 0.8) {
        const id = await creaProdotto();
        if (id) {
          const r = await api('GET', `prodotti/${id}`);
          if (r.dati) prodotti.push(r.dati);
        }
      }
      if (fornitori.length < 3 || rnd() > 0.85) {
        const id = await creaFornitore();
        if (id) fornitori.push({ id });
      }

      const idFattura = await creaFattura(clienti, prodotti);
      if (idFattura) {
        const f = await verificaFattura(idFattura);
        if (f) {
          fatture.push(f);
          await verificaXml(idFattura, f.numero);
          if (rnd() > 0.4) await registraPagamento(f);
          if (rnd() > 0.85) await creaNotaCredito(f);
        }
      }

      // ── Merce che entra ed esce: ogni movimento va confrontato col magazzino ──
      if (rnd() > 0.45) {
        const prima = await fotografiaMagazzino();
        const idDdt = await creaDdt(clienti, prodotti);
        confrontaMagazzino(prima, await fotografiaMagazzino(), 'un DDT');
        if (idDdt) {
          const d = (await api('GET', `ddt/${idDdt}`)).dati;
          ddtDaFatturare.push({ id: idDdt, clienteId: d?.clienteId });
        }
      }
      // Ogni tanto i DDT accumulati diventano una fattura differita.
      if (ddtDaFatturare.length >= 2 && rnd() > 0.5) {
        const cliente = ddtDaFatturare[0].clienteId;
        const gruppo = ddtDaFatturare.filter(x => x.clienteId === cliente).slice(0, 3);
        if (gruppo.length) {
          const idFatt = await fatturaDaDdt(gruppo.map(x => x.id), cliente);
          if (idFatt) {
            await verificaFattura(idFatt);
            await verificaFatturaDaDdt(idFatt, gruppo.map(x => x.id));
          }
          const usati = new Set(gruppo.map(x => x.id));
          ddtDaFatturare = ddtDaFatturare.filter(x => !usati.has(x.id));
        }
      }
      // Ogni dieci cicli si chiude il mese: tutti i DDT rimasti diventano fatture.
      if (cicloCorrente % 10 === 0) {
        const n = await fatturazioneDiMassa();
        if (n) ddtDaFatturare = [];
      }
      if (rnd() > 0.7) await creaOrdineFornitore(fornitori, prodotti);
      if (rnd() > 0.55) {
        const prima = await fotografiaMagazzino();
        await creaArrivoMerce(fornitori, prodotti);
        confrontaMagazzino(prima, await fotografiaMagazzino(), 'un arrivo merce');
      }
      if (rnd() > 0.8) {
        const prima = await fotografiaMagazzino();
        await rettificaGiacenza(prodotti);
        confrontaMagazzino(prima, await fotografiaMagazzino(), 'una rettifica di giacenza');
      }

      // Buoni acquisto: emessi liberamente, poi riscossi in una vendita successiva.
      if (rnd() > 0.85) {
        const b = await emettiBuono();
        if (b) buoniAttivi.push(b);
      }
      if (buoniAttivi.length && rnd() > 0.7) {
        const buono = buoniAttivi.shift();
        const esito = await riscuotiBuono(buono);
        if (esito.ok) await verificaBuono(buono, esito);
        else segnala('I12', `riscossione buono ${buono.codice} fallita`, { risposta: esito });
      }

      // Si torna su un documento già fatto: modificarlo e, più di rado, buttarlo.
      if (fatture.length && rnd() > 0.5) await verificaModifica(scegli(fatture).id);
      if (fatture.length > 5 && rnd() > 0.9) {
        const vittima = scegli(fatture);
        await verificaEliminazione(vittima.id);
        fatture = fatture.filter(f => f.id !== vittima.id);
      }

      if (cicloCorrente % 5 === 0) { await verificaNumerazione(); await verificaScadenzario(); }
      if (cicloCorrente % OGNI_QUANTI_UI === 0) await giroUi(pagina);
    }

    // Controlli finali sull'archivio completo.
    await verificaPrezziIvati(pagina);
    await verificaNumerazione();
    await verificaScadenzario();
    await giroUi(pagina);
  } finally {
    await browser.close().catch(() => {});
    proc.kill();
  }

  // ── Referto ────────────────────────────────────────────────────────────────
  console.log(`\n\nfatto: ${cicloCorrente} cicli, ${chiamate.length} chiamate API, ${fatture.length} fatture`);
  if (rifiuti.size) {
    console.log('richieste rifiutate dal server (4xx):', Object.fromEntries([...rifiuti].sort((a, b) => b[1] - a[1])));
  }
  if (fatture.length < cicloCorrente / 3) {
    console.log('⚠ poche fatture create: l\'automatismo sta girando a vuoto, controlla i 4xx qui sopra');
  }
  if (!problemi.length) {
    console.log(`nessun problema (seme ${SEME})`);
    if (!TIENI_DATI) rmSync(cartella, { recursive: true, force: true });
    return 0;
  }
  const quando = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = join(RADICE, 'docs/audit/uso-continuo', quando);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'problemi.json'), JSON.stringify({ seme: SEME, cicli: cicloCorrente, problemi }, null, 2));
  writeFileSync(join(dir, 'backend.log'), log.join(''));
  try { cpSync(cartella, join(dir, 'archivio'), { recursive: true }); } catch {}
  const perInvariante = problemi.reduce((a, p) => ((a[p.invariante] = (a[p.invariante] || 0) + 1), a), {});
  console.log(`\n${problemi.length} problemi:`, perInvariante);
  console.log(`dettagli e archivio: ${dir}`);
  console.log(`per ripetere identico: node scripts/uso-continuo.mjs --seme ${SEME} --cicli ${cicloCorrente}`);
  if (!TIENI_DATI) rmSync(cartella, { recursive: true, force: true });
  return 1;
}

process.exit(await main());
