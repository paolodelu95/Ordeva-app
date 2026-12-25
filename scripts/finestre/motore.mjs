/**
 * Il motore vero (Rust + SQLite) con un archivio usa e getta: sta in una cartella
 * temporanea cancellata da `fine()`, gli archivi dell'utente non si toccano.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RADICE } from './comune.mjs';

const BINARIO = join(RADICE, 'src-tauri/target/debug/ordeva-desktop');
const SPA = join(RADICE, 'frontend/dist/frontend/browser');
const attendi = ms => new Promise(ok => setTimeout(ok, ms));

export const elenco = x => (Array.isArray(x) ? x : x.items || x.data || x.righe || x.entries || []);

const portaLibera = () => new Promise(ok => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

async function attendiPronto(processo) {
  let registro = '';
  for (const flusso of [processo.stdout, processo.stderr]) flusso.on('data', d => { registro += d; });
  for (let i = 0; i < 150 && !registro.includes('DIAGNOSTICA PRONTA'); i++) await attendi(200);
  if (registro.includes('DIAGNOSTICA PRONTA')) return;
  processo.kill();
  throw new Error(`Il motore non è partito: ${registro.slice(-400)}`);
}

/** Avvia il motore con un'azienda di prova: `{ base, api(metodo, percorso, corpo), fine() }`. */
export async function avviaMotore() {
  for (const p of [BINARIO, SPA]) if (!existsSync(p)) throw new Error(`Manca ${p}: compila prima il motore e il frontend`);
  const porta = await portaLibera();
  const cartella = mkdtempSync(join(tmpdir(), 'ordeva-finestre-'));
  const processo = spawn(BINARIO, [], {
    env: { ...process.env, DATA_DIR: cartella, ORDEVA_DIAG_PORT: String(porta), ORDEVA_SPA_DIR: SPA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await attendiPronto(processo);
  const base = `http://127.0.0.1:${porta}`;
  const api = async (metodo, percorso, corpo) => (await fetch(`${base}/api/${percorso}`, {
    method: metodo, headers: { 'content-type': 'application/json' }, body: corpo && JSON.stringify(corpo),
  })).json();
  await api('PUT', 'azienda', {
    ...await api('GET', 'azienda'), ragioneSociale: 'Prova S.r.l.', pIva: '01234567897',
    indirizzo: 'Via Prova 1', cap: '20100', citta: 'Milano', provincia: 'MI',
  });
  const fine = async () => {
    processo.kill();
    await attendi(300);
    rmSync(cartella, { recursive: true, force: true });
  };
  return { base, api, fine };
}
