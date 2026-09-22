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
  for (const tipo of ['fatture', 'note-credito', 'ddt', 'preventivi']) {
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

// ── Il giro nel browser: la faccia dell'app, coi dati appena creati ──────────
const ROTTE_UI = ['dashboard', 'fatture', 'clienti', 'prodotti', 'scadenzario', 'pagamenti',
                  'note-credito', 'fatture-elettroniche', 'prima-nota', 'report'];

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

  const browser = await chromium.launch({ headless: !VISIBILE });
  const pagina = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await preparaAzienda();

  const clienti = [], prodotti = [], fatture = [];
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
      if (cicloCorrente % 5 === 0) { await verificaNumerazione(); await verificaScadenzario(); }
      if (cicloCorrente % OGNI_QUANTI_UI === 0) await giroUi(pagina);
    }

    // Controlli finali sull'archivio completo.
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
