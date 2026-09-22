/**
 * ATTRITO — quanto costa, in clic, fare il lavoro di tutti i giorni.
 *
 * Non giudica l'estetica e non cerca difetti (per quello c'è uso-continuo.mjs):
 * conta. Esegue i compiti veri attraverso l'interfaccia vera e misura clic, campi,
 * finestre aperte, cambi di pagina e secondi. Poi guarda dove stanno le azioni:
 * un bottone visibile costa un clic, la stessa azione dentro il menu ⋮ ne costa due,
 * e su venti fatture a fine mese la differenza è venti clic.
 *
 * L'obiettivo è avere numeri da mettere sul tavolo prima di aggiungere qualcosa:
 * "questa azione costa N clic, come tasto di riga ne costerebbe 1" è una proposta;
 * "secondo me ci vorrebbe un bottone" è un'opinione.
 *
 * USO
 *   node scripts/attrito.mjs                 # misura e scrive il referto
 *   node scripts/attrito.mjs --visibile      # col browser a vista, per guardare
 *   node scripts/attrito.mjs --confronta docs/audit/attrito/<data>/misure.json
 *                                            # prima/dopo, per dimostrare che è servito
 *
 * PREREQUISITI: frontend buildato e binario compilato (vedi docs/USO-CONTINUO.md).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SPA = join(RADICE, 'frontend/dist/frontend/browser');
const BINARI = ['src-tauri/target/debug/ordeva-desktop', 'src-tauri/target/release/ordeva-desktop']
  .map(p => join(RADICE, p));
const VISIBILE = process.argv.includes('--visibile');
const CONFRONTA = (() => {
  const i = process.argv.indexOf('--confronta');
  return i >= 0 ? process.argv[i + 1] : null;
})();

let base = '';

// ── Avvio dell'app vera (modalità diagnostica) ───────────────────────────────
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
  const righe = [];
  const pronto = await new Promise((ris) => {
    const scad = setTimeout(() => ris(false), 30000);
    const guarda = (d) => { righe.push(String(d)); if (righe.join('').includes('DIAGNOSTICA PRONTA')) { clearTimeout(scad); ris(true); } };
    proc.stdout.on('data', guarda); proc.stderr.on('data', guarda);
  });
  if (!pronto) { proc.kill(); throw new Error('backend non partito'); }
  return proc;
}

const api = async (metodo, percorso, corpo) => {
  const r = await fetch(`${base}/api/${percorso}`, {
    method: metodo,
    headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
};

/** Un archivio piccolo ma verosimile: senza dati le pagine non hanno righe da misurare. */
async function preparaArchivio() {
  await api('PUT', 'azienda', {
    ragioneSociale: 'Collaudo Continuo S.r.l.', pIva: '00743110157',
    indirizzo: 'Via della Prova 12', cap: '20090', citta: 'Assago', provincia: 'MI',
    stato: 'Italia', regimeFiscale: 'RF01',
  });
  const clienti = [];
  for (const nome of ['Rossi Impianti S.r.l.', 'Bianchi Costruzioni S.p.A.', 'Verdi Servizi S.n.c.']) {
    const r = await api('POST', 'clienti', {
      ragioneSociale: nome, pIva: String(10000000000 + clienti.length * 7),
      via: 'Via Roma 1', cap: '20100', citta: 'Milano', provincia: 'MI', stato: 'Italia',
    });
    clienti.push(r.id);
  }
  const prodotti = [];
  for (const [codice, descrizione, prezzo] of [
    ['MAT-0001', 'Pannello isolante EPS 60', 24.5],
    ['MAT-0002', 'Tubo multistrato Ø20', 8.9],
    ['SRV-0001', 'Consulenza tecnica', 65],
  ]) {
    const r = await api('POST', 'prodotti', { codice, descrizione, prezzo, iva: 22, unitaMisura: 'pz', quantita: 100 });
    prodotti.push({ id: r.id, descrizione, prezzo });
  }
  const numero = async (tipo) => (await api('GET', `next-number/${tipo}`))?.numero;
  for (let i = 0; i < 8; i++) {
    await api('POST', 'fatture', {
      clienteId: clienti[i % clienti.length], numero: await numero('fatture'),
      dataEmissione: `2026-0${1 + (i % 9)}-1${i % 9}`, stato: 'EMESSA',
      righe: [{ prodottoId: prodotti[i % 3].id, descrizione: prodotti[i % 3].descrizione,
                quantita: 1 + i, prezzo: prodotti[i % 3].prezzo, iva: 22, unitaMisura: 'pz' }],
    });
  }
  for (let i = 0; i < 3; i++) {
    await api('POST', 'ddt', {
      clienteId: clienti[0], tipo: 'CLIENTE', numero: await numero('ddt'),
      dataEmissione: `2026-09-0${i + 1}`, stato: 'EMESSO', causaleTrasporto: 'Vendita',
      righe: [{ prodottoId: prodotti[i % 3].id, descrizione: prodotti[i % 3].descrizione,
                quantita: 2, prezzo: prodotti[i % 3].prezzo, iva: 22, unitaMisura: 'pz' }],
    });
  }
  return { clienti, prodotti };
}

// ── Il contatore: ogni clic e ogni tasto passano da qui ──────────────────────
function contatore(pagina) {
  const m = { clic: 0, tasti: 0, campi: 0, dialog: 0, pagine: 0, ms: 0 };
  const visti = new Set();
  const avvio = Date.now();
  return {
    m,
    async clic(selettore, opzioni = {}) {
      m.clic++;
      await pagina.locator(selettore).first().click({ timeout: 8000, ...opzioni });
      await pagina.waitForTimeout(260);
      await this.aggiorna();
    },
    async scrivi(selettore, testo) {
      m.campi++; m.tasti += String(testo).length;
      await pagina.locator(selettore).first().fill(String(testo), { timeout: 8000 });
      await pagina.waitForTimeout(140);
    },
    async premi(tasto) { m.tasti++; await pagina.keyboard.press(tasto); await pagina.waitForTimeout(220); },
    async vaiA(rotta) {
      m.pagine++;
      await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle', timeout: 20000 });
      await pagina.waitForTimeout(500);
    },
    /** Conta le finestre aperte (una sola volta ciascuna). */
    async aggiorna() {
      const aperti = await pagina.evaluate(() =>
        [...document.querySelectorAll('.mat-mdc-dialog-container')].map(d =>
          (d.querySelector('.dialog-hero-title')?.textContent || 'senza titolo').trim()));
      for (const a of aperti) if (!visti.has(a)) { visti.add(a); m.dialog++; }
    },
    chiudi() { m.ms = Date.now() - avvio; return { ...m }; },
  };
}

// ── I compiti: quello che si fa davvero in una giornata ──────────────────────
const COMPITI = [
  {
    nome: 'Emettere una fattura a un cliente già in archivio',
    quante: 'più volte al giorno',
    async esegui(c, p) {
      await c.vaiA('fatture');
      await c.clic('.page-header .mat-mdc-unelevated-button');               // Nuova fattura
      await c.clic('.mat-mdc-dialog-container input[placeholder], .mat-mdc-dialog-container .mat-mdc-select');
      await p.waitForTimeout(400);
      const opzione = p.locator('.mat-mdc-option, .cdk-overlay-pane .rif-item').first();
      if (await opzione.count()) { c.m.clic++; await opzione.click({ timeout: 5000 }).catch(() => {}); }
      await p.waitForTimeout(300);
      const codice = p.locator('.mat-mdc-dialog-container .riga-input').first();
      if (await codice.count()) await c.scrivi('.mat-mdc-dialog-container .riga-input', 'Consulenza tecnica');
      await c.aggiorna();
    },
  },
  {
    nome: 'Segnare come incassata una fattura dall\'elenco',
    quante: 'ogni volta che arriva un bonifico',
    async esegui(c, p) {
      await c.vaiA('fatture');
      await c.clic(MENU_RIGA);                                               // menu ⋮
      const voce = p.locator('.mat-mdc-menu-item', { hasText: /pagat|incass|salda/i }).first();
      if (await voce.count()) await c.clic('.mat-mdc-menu-item:has-text("pagata")').catch(() => {});
      await c.aggiorna();
    },
  },
  {
    nome: 'Aprire una fattura per modificarla, partendo dall\'elenco',
    quante: 'ogni volta che qualcosa va corretto',
    async esegui(c, p) {
      await c.vaiA('fatture');
      // Prima si prova come farebbe chi non conosce il doppio clic: dal menu.
      const azione = p.locator(MENU_RIGA).first();
      if (await azione.count()) {
        await c.clic(MENU_RIGA);
        const modifica = p.locator('.mat-mdc-menu-item', { hasText: /modific/i }).first();
        if (await modifica.count()) { c.m.clic++; await modifica.click().catch(() => {}); }
        else { await p.keyboard.press('Escape'); }
      }
      await p.waitForTimeout(500);
      await c.aggiorna();
    },
  },
  {
    nome: 'Fatturare i DDT del mese',
    quante: 'a fine mese',
    async esegui(c, p) {
      await c.vaiA('fatture');
      await c.clic('.page-header button:has-text("documenti di trasporto"), .page-header button:has-text("Genera")')
        .catch(async () => { await c.clic('.page-header .mat-mdc-outlined-button'); });
      await c.aggiorna();
    },
  },
  {
    nome: 'Trovare il documento di cui si ha solo il numero',
    quante: 'quando chiama il cliente',
    async esegui(c, p) {
      await c.vaiA('dashboard');
      await c.clic('.topbar input, input[placeholder*="Cerca"]');
      await c.scrivi('.topbar input, input[placeholder*="Cerca"]', '2026/0003');
      await p.waitForTimeout(900);
      const primo = p.locator('.search-result, .ricerca-item, .cdk-overlay-pane [role="option"]').first();
      if (await primo.count()) { c.m.clic++; await primo.click().catch(() => {}); }
      await c.aggiorna();
    },
  },
  {
    nome: 'Caricare a magazzino la merce arrivata',
    quante: 'a ogni consegna',
    async esegui(c, p) {
      await c.vaiA('arrivi-merce');
      await c.clic('.page-header .mat-mdc-unelevated-button');
      await c.aggiorna();
    },
  },
];

// ── Dove stanno le azioni: visibili o sepolte ────────────────────────────────
/** Il menu ⋮ di una riga: si riconosce dall'attributo, non da dov'è messo. */
const MENU_RIGA = 'tbody tr:first-child [aria-haspopup="menu"]';

const LISTE = ['fatture', 'ddt', 'acquisti', 'preventivi', 'ordini', 'note-credito',
               'clienti', 'prodotti', 'pagamenti', 'arrivi-merce'];

/** Azioni frequenti: quelle che, se sepolte, costano un clic in più ogni volta. */
const FREQUENTI = /pagat|incass|salda|fattur|genera|duplica|stampa|invia|modifica|registra|conferma/i;

async function inventarioAzioni(pagina) {
  const esito = [];
  for (const rotta of LISTE) {
    await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
    await pagina.waitForTimeout(700);
    const righe = await pagina.locator('tbody tr').count().catch(() => 0);
    if (!righe) { esito.push({ rotta, righe: 0 }); continue; }

    // Azioni visibili nella riga (bottoni veri, escluso il ⋮).
    const visibili = await pagina.evaluate(() => {
      const riga = document.querySelector('tbody tr');
      if (!riga) return [];
      return [...riga.querySelectorAll('button')]
        .filter(b => !(b.textContent || '').includes('more_vert'))
        .map(b => (b.getAttribute('title') || b.getAttribute('aria-label') || b.textContent || '').trim())
        .filter(Boolean);
    });

    // Azioni nel menu ⋮ (due clic invece di uno).
    let nelMenu = [];
    const trigger = pagina.locator(MENU_RIGA).first();
    if (await trigger.count()) {
      await trigger.click({ timeout: 5000 }).catch(() => {});
      await pagina.waitForTimeout(400);
      nelMenu = await pagina.evaluate(() =>
        [...document.querySelectorAll('.mat-mdc-menu-item')].map(b => (b.textContent || '').trim()).filter(Boolean));
      await pagina.keyboard.press('Escape');
      await pagina.waitForTimeout(250);
    }
    esito.push({
      rotta, righe,
      visibili,
      nelMenu,
      sepolteFrequenti: nelMenu.filter(v => FREQUENTI.test(v)),
    });
  }
  return esito;
}

// ── Referto ──────────────────────────────────────────────────────────────────
function referto(misure, azioni, prima) {
  const righe = [];
  righe.push('# Attrito — quanto costa il lavoro di tutti i giorni\n');
  righe.push(`Misurato il ${new Date().toISOString().slice(0, 16).replace('T', ' ')} sull'app vera, dati di prova.\n`);

  righe.push('## I compiti\n');
  righe.push('| Compito | Quando | Clic | Campi | Finestre | Pagine | Secondi |');
  righe.push('|---|---|---:|---:|---:|---:|---:|');
  for (const m of misure) {
    const p = prima?.compiti?.find(x => x.nome === m.nome);
    const delta = p ? ` (era ${p.clic})` : '';
    righe.push(`| ${m.nome} | ${m.quante} | **${m.clic}**${delta} | ${m.campi} | ${m.dialog} | ${m.pagine} | ${(m.ms / 1000).toFixed(1)} |`);
  }

  righe.push('\n## Dove stanno le azioni\n');
  righe.push('Un bottone visibile costa **un clic**; la stessa azione dentro il menu ⋮ ne costa **due**.\n');
  righe.push('| Elenco | Azioni visibili nella riga | Azioni nel menu ⋮ | Fra queste, frequenti |');
  righe.push('|---|---|---:|---|');
  for (const a of azioni) {
    if (!a.righe) { righe.push(`| /${a.rotta} | _nessuna riga da misurare_ | | |`); continue; }
    righe.push(`| /${a.rotta} | ${a.visibili.length ? a.visibili.join(', ') : '**nessuna**'} | ${a.nelMenu.length} | ${a.sepolteFrequenti.join(', ') || '—'} |`);
  }

  righe.push('\n## Proposte, in ordine di risparmio\n');
  const proposte = [];
  for (const a of azioni) {
    for (const azione of a.sepolteFrequenti) {
      proposte.push({
        dove: `/${a.rotta}`,
        cosa: azione,
        motivo: `oggi costa 2 clic (apri il menu, scegli); come tasto di riga ne costerebbe 1`,
      });
    }
  }
  for (const m of misure.filter(x => x.clic >= 5).sort((a, b) => b.clic - a.clic)) {
    proposte.push({ dove: m.nome, cosa: 'accorciare il percorso', motivo: `${m.clic} clic, ${m.dialog} finestre, ${m.pagine} cambi di pagina` });
  }
  if (!proposte.length) righe.push('_Niente di evidente: i percorsi misurati sono già corti._');
  for (const p of proposte) righe.push(`- **${p.dove} — ${p.cosa}**: ${p.motivo}`);

  righe.push('\n---\n');
  righe.push('Misura ripetibile: `node scripts/attrito.mjs`. Per il prima/dopo di una modifica:');
  righe.push('`node scripts/attrito.mjs --confronta docs/audit/attrito/<data>/misure.json`.');
  return righe.join('\n');
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const cartella = mkdtempSync(join(tmpdir(), 'ordeva-attrito-'));
  const porta = await portaLibera();
  base = `http://127.0.0.1:${porta}`;
  const proc = await avviaBackend(cartella, porta);
  const prima = CONFRONTA && existsSync(CONFRONTA) ? JSON.parse(readFileSync(CONFRONTA, 'utf8')) : null;

  console.log('preparo un archivio di prova…');
  await preparaArchivio();

  const browser = await chromium.launch({ headless: !VISIBILE });
  const pagina = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const misure = [];
  try {
    for (const compito of COMPITI) {
      const c = contatore(pagina);
      process.stdout.write(`  ${compito.nome}… `);
      try { await compito.esegui(c, pagina); } catch (e) { /* il percorso si interrompe: lo dice il conteggio */ }
      const m = c.chiudi();
      misure.push({ nome: compito.nome, quante: compito.quante, ...m });
      console.log(`${m.clic} clic, ${(m.ms / 1000).toFixed(1)}s`);
      await pagina.keyboard.press('Escape').catch(() => {});
      await pagina.waitForTimeout(300);
    }
    console.log('guardo dove stanno le azioni…');
    var azioni = await inventarioAzioni(pagina);
  } finally {
    await browser.close().catch(() => {});
    proc.kill();
  }

  const quando = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = join(RADICE, 'docs/audit/attrito', quando);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'misure.json'), JSON.stringify({ compiti: misure, azioni }, null, 2));
  writeFileSync(join(dir, 'referto.md'), referto(misure, azioni, prima));
  rmSync(cartella, { recursive: true, force: true });
  console.log(`\nreferto: ${join(dir, 'referto.md')}`);
  return 0;
}

process.exit(await main());
