/**
 * SCARICO — in fattura e DDT la casella "Scarico" deve accendersi solo per la merce
 * tenuta a magazzino, su ogni riga e comunque sia stata inserita, e le giacenze dopo
 * il salvataggio devono dire la stessa cosa della casella. Finestre vere, motore
 * vero, archivio usa e getta.
 *
 *   (cd src-tauri && cargo build) && (cd frontend && npx ng build --configuration offline)
 *   node scripts/finestre/scarico.mjs
 *
 * Esce con codice 1 se una casella o una giacenza è sbagliata.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DOCUMENTI, salva, scegliCliente, scriviRighe } from './compila.mjs';
import { USCITA, apriBrowser, gruppo, nuovaPagina } from './comune.mjs';
import { avviaMotore } from './motore.mjs';

const GIACENZA = 10;

const caselle = pagina => pagina.locator('.pagina-documento .td-scarico input').evaluateAll(c => c.map(x => x.checked));

async function apri(pagina, base, rotta) {
  await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle' });
  await pagina.getByRole('button', { name: DOCUMENTI[rotta] }).first().click();
  await pagina.waitForTimeout(1300);
  await scegliCliente(pagina, `Cliente ${rotta}`);
  // Dalla seconda fattura il cliente ha qualcosa da saldare e l'app lo ricorda.
  const avviso = pagina.getByRole('button', { name: 'Ho capito, continua' });
  if (await avviso.count()) await avviso.click();
}

/** Righe scritte a mano: servizio, merce, servizio; poi il primo servizio diventa merce. */
async function aMano(pagina, rotta) {
  const [servizio, merce] = [`SERV-${rotta}`, `MERCE-${rotta}`];
  await scriviRighe(pagina, [servizio, merce, servizio]);
  const prima = await caselle(pagina);
  await pagina.locator('.pagina-documento .riga-codice').first().fill(merce);
  await pagina.keyboard.press('Enter');
  await pagina.waitForTimeout(500);
  return { lette: [...prima, ...await caselle(pagina)], attese: [false, true, false, true, true, false], uscite: 2 };
}

/** Righe riprese da un preventivo, che non sa nulla di magazzino. */
async function copiate(pagina) {
  await pagina.getByRole('button', { name: 'Copia da…' }).click();
  await pagina.waitForTimeout(500);
  const finestra = pagina.locator('app-copia-righe-dialog');
  await finestra.getByRole('button', { name: 'Preventivi' }).click();
  await pagina.waitForTimeout(600);
  await finestra.getByText('P-SCARICO').first().click();
  await pagina.waitForTimeout(600);
  await finestra.getByRole('button', { name: /^Copia \d+ rig/ }).click();
  await pagina.waitForTimeout(500);
  return { lette: await caselle(pagina), attese: [false, true], uscite: 1 };
}

async function prova({ api, base }, browser, rotta, nome, inserisci) {
  const { pagina, errori, chiudi } = await nuovaPagina(browser);
  const giacenze = async () => {
    const tutti = await api('GET', 'prodotti');
    return [`SERV-${rotta}`, `MERCE-${rotta}`].map(c => tutti.find(p => p.codice === c).quantita ?? 0);
  };
  let detto = '';
  try {
    const prima = await giacenze();
    await apri(pagina, base, rotta);
    const { lette, attese, uscite } = await inserisci(pagina, rotta);
    await pagina.screenshot({ path: join(USCITA, `scarico-${rotta}-${nome}.png`) });
    await salva(pagina);
    const dopo = await giacenze();
    detto = `caselle ${lette.map(x => (x ? 'sì' : 'no')).join(' ')} | servizio ${prima[0]}→${dopo[0]}, merce ${prima[1]}→${dopo[1]}`;
    if (String(lette) !== String(attese)) errori.push('caselle sbagliate');
    if (dopo[0] !== prima[0] || dopo[1] !== prima[1] - uscite) errori.push('giacenze sbagliate');
  } catch (e) {
    errori.push(e.message.split('\n')[0].slice(0, 200));
    await pagina.screenshot({ path: join(USCITA, `errore-scarico-${rotta}.png`) });
  }
  await chiudi();
  console.log(`${errori.length ? 'NO' : 'OK'} ${rotta} | ${nome} | ${detto}${errori.length ? ` | ${errori.join('; ')}` : ''}`);
  return errori.length;
}

const motore = await avviaMotore();
let browser;
let falliti = 0;
try {
  mkdirSync(USCITA, { recursive: true });
  const { api } = motore;
  for (const rotta of ['fatture', 'ddt']) {
    const crea = (codice, quantita) => api('POST', 'prodotti', { codice, descrizione: codice, prezzo: 10, iva: 22, unitaMisura: 'pz', quantita });
    const servizio = await crea(`SERV-${rotta}`, 0);
    const merce = await crea(`MERCE-${rotta}`, GIACENZA);
    const cliente = await api('POST', 'clienti', { ragioneSociale: `Cliente ${rotta}` });
    const riga = (p, codice) => ({ prodottoId: p.id, codiceProdotto: codice, descrizione: codice, quantita: 1, prezzo: 10, iva: 22, tipo: 'PRODOTTO' });
    await api('POST', 'preventivi', { numero: `P-SCARICO-${rotta}`, dataEmissione: '2026-12-01', clienteId: cliente.id, righe: [riga(servizio, `SERV-${rotta}`), riga(merce, `MERCE-${rotta}`)] });
  }
  browser = await apriBrowser();
  await gruppo(['fatture', 'ddt'], 2, async rotta => {
    if (await prova(motore, browser, rotta, 'a mano', aMano)) falliti++;
    if (await prova(motore, browser, rotta, 'copiate', copiate)) falliti++;
  });
} finally {
  await browser?.close();
  await motore.fine();
}
process.exit(falliti ? 1 : 0);
