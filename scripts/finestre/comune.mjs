/**
 * Parti comuni agli script che guardano le finestre dell'app.
 * Tutto gira in locale: nessuno script qui dentro legge gli archivi veri.
 */
import { chromium } from 'playwright';
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const USCITA = join(RADICE, 'scripts/audit-output/finestre'); // già in .gitignore
const DEMO = join(RADICE, 'frontend/dist/demo/browser');
const TIPI = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2',
};

export const arg = (nome, predefinito) => {
  const i = process.argv.indexOf(`--${nome}`);
  const v = process.argv[i + 1];
  return i >= 0 && v && !v.startsWith('--') ? v : predefinito;
};
export const flag = nome => process.argv.includes(`--${nome}`);

/** Il browser: CHROMIUM se indicato, poi quello di Playwright, poi il più recente già scaricato. */
function trovaChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  if (existsSync(chromium.executablePath())) return undefined;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const cartelle = existsSync(cache) ? readdirSync(cache).filter(n => n.startsWith('chromium_headless_shell-')) : [];
  const trovati = cartelle
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .flatMap(c => readdirSync(join(cache, c)).map(s => join(cache, c, s, 'chrome-headless-shell')))
    .filter(existsSync);
  if (!trovati.length) throw new Error('Nessun Chromium trovato: indica il percorso con CHROMIUM=…');
  return trovati[0];
}

export const apriBrowser = () => chromium.launch({ executablePath: trovaChromium(), args: ['--lang=it-IT'] });

/** Pagina nuova che raccoglie in `errori` gli errori JavaScript e della console. */
export async function nuovaPagina(browser, { w = 1440, h = 900 } = {}) {
  const contesto = await browser.newContext({ viewport: { width: w, height: h }, locale: 'it-IT' });
  const pagina = await contesto.newPage();
  const errori = [];
  pagina.setDefaultTimeout(8000);
  pagina.on('pageerror', e => errori.push(`JS ${e.message}`));
  pagina.on('console', m => m.type() === 'error' && errori.push(m.text().slice(0, 150)));
  return { pagina, errori, chiudi: () => contesto.close() };
}

function serviDemo(richiesta, risposta) {
  const percorso = decodeURIComponent(new URL(richiesta.url, 'http://x').pathname).replace(/^\/prova\/?/, '');
  const file = resolve(DEMO, percorso || 'index.html');
  const valido = (file + sep).startsWith(DEMO + sep) && existsSync(file) && statSync(file).isFile();
  if (!valido) return risposta.writeHead(404).end();
  risposta.writeHead(200, { 'content-type': TIPI[extname(file)] || 'application/octet-stream' });
  createReadStream(file).pipe(risposta);
}

/** Avvia l'app di prova (dati finti) e restituisce `apri(rotta, opzioni)` e `fine()`. */
export async function avviaProva() {
  if (!existsSync(join(DEMO, 'index.html'))) {
    throw new Error('Manca la build di prova: (cd frontend && npx ng build --configuration demo)');
  }
  mkdirSync(USCITA, { recursive: true });
  const server = http.createServer(serviDemo);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const browser = await apriBrowser();
  const apri = async (rotta, opzioni = {}) => {
    const p = await nuovaPagina(browser, opzioni);
    await p.pagina.goto(`http://127.0.0.1:${server.address().port}/prova/#/${rotta}`, { waitUntil: 'networkidle' });
    await p.pagina.addStyleTag({ content: '.prova-barra{display:none!important}' });
    await p.pagina.waitForTimeout(1200);
    if (opzioni.scuro) {
      await p.pagina.getByText('Scuro', { exact: true }).click();
      await p.pagina.waitForTimeout(400);
    }
    return p;
  };
  return { browser, apri, fine: async () => { await browser.close(); server.close(); } };
}

/** Più immagini in un foglio solo, con il nome sopra ciascuna: si guarda tutto in una volta. */
export async function foglio(browser, file, nome, colonne = 3) {
  const presenti = file.filter(existsSync);
  if (!presenti.length) return null;
  const pagina = await browser.newPage({ viewport: { width: 1640, height: 1100 } });
  const riquadri = presenti.map(f => `<div>${f.slice(USCITA.length + 1)}
    <img style="width:100%;display:block" src="data:image/png;base64,${readFileSync(f, 'base64')}"></div>`);
  await pagina.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(${colonne},1fr);
    gap:8px;font:14px sans-serif;background:#ffe600">${riquadri.join('')}`);
  const uscita = join(USCITA, nome);
  await pagina.screenshot({ path: uscita, fullPage: true });
  await pagina.close();
  return uscita;
}

/** Esegue `lavoro` su ogni elemento, al massimo `quanti` insieme. */
export async function gruppo(elenco, quanti, lavoro) {
  const coda = [...elenco];
  await Promise.all(Array.from({ length: quanti }, async () => {
    while (coda.length) await lavoro(coda.shift());
  }));
}
