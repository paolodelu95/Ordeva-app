/**
 * GUADAGNO — il triangolo rosso accanto al prezzo deve comparire solo sulle righe
 * vendute sotto il costo d'acquisto o senza guadagno, in ogni documento di vendita,
 * e seguire subito un costo cambiato ad app aperta. Finestre vere, motore vero,
 * archivio usa e getta.
 *
 *   (cd src-tauri && cargo build) && (cd frontend && npx ng build --configuration offline)
 *   node scripts/finestre/guadagno.mjs
 *
 * Esce con codice 1 se un avviso manca o è di troppo.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DOCUMENTI, scegliCliente, scriviRighe } from './compila.mjs';
import { USCITA, apriBrowser, gruppo, nuovaPagina } from './comune.mjs';
import { avviaMotore } from './motore.mjs';

/** Codice → [costo, prezzo netto, avviso atteso]. */
const PRODOTTI = {
  PERDITA: [2.5, 2, 'sottocosto'], NULLO: [2.5, 2.5, 'Guadagno nullo'], BUONO: [2, 3, ''], IGNOTO: [null, 1, ''],
};
const CODICI = Object.keys(PRODOTTI);
const triangolo = riga => riga.locator('app-avviso-guadagno mat-icon');

async function avvisi(pagina) {
  const righe = await pagina.locator('.pagina-documento .righe-table tbody tr').all();
  return Promise.all(righe.map(async r => (await triangolo(r).count() ? triangolo(r).getAttribute('aria-label') : '')));
}

async function apri(pagina, base, rotta) {
  await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle' });
  await pagina.getByRole('button', { name: DOCUMENTI[rotta] }).first().click();
  await pagina.waitForTimeout(1300);
  await scegliCliente(pagina, 'Cliente Prova');
}

/** Il documento con le quattro righe, poi uno sconto che manda in perdita quella buona. */
async function provaDocumento(pagina, base, rotta) {
  const problemi = [];
  await apri(pagina, base, rotta);
  await scriviRighe(pagina, CODICI);
  const letti = await avvisi(pagina);
  const vende = rotta !== 'note-credito';
  CODICI.forEach((c, i) => {
    const atteso = vende ? PRODOTTI[c][2] : '';
    if (atteso ? !letti[i]?.includes(atteso) : letti[i]) problemi.push(`${c}: letto "${letti[i]}"`);
  });
  if (!vende) return problemi;
  await triangolo(pagina.locator('.righe-table tbody tr').first()).hover();
  await pagina.waitForTimeout(500);
  await pagina.screenshot({ path: join(USCITA, `guadagno-${rotta}.png`) });
  if (!(await pagina.locator('.mat-mdc-tooltip').innerText()).includes('0,50')) problemi.push('la spiegazione non dice quanto si perde');
  await pagina.locator('.td-sconto input').nth(2).fill('50');
  await pagina.keyboard.press('Tab');
  if (!(await avvisi(pagina))[2].includes('sottocosto')) problemi.push('lo sconto non fa comparire l\'avviso');
  return problemi;
}

/** Costo cambiato in un'altra finestra ad app aperta: il documento dopo deve già saperlo. */
async function provaCostoCambiato(pagina, { base, api }) {
  await apri(pagina, base, 'preventivi');
  await pagina.getByRole('button', { name: 'Annulla' }).last().click();
  await pagina.waitForTimeout(600);
  const { id } = (await api('GET', 'prodotti')).find(p => p.codice === 'CAMBIA');
  await api('PUT', `prodotti/${id}`, { ...await api('GET', `prodotti/${id}`), prezzoAcquisto: 9 });
  await pagina.getByRole('button', { name: DOCUMENTI.preventivi }).first().click();
  await pagina.waitForTimeout(1300);
  await scegliCliente(pagina, 'Cliente Prova');
  await scriviRighe(pagina, ['CAMBIA']);
  const [avviso] = await avvisi(pagina);
  return avviso?.includes('9,00') ? [] : [`letto "${avviso}"`];
}

const motore = await avviaMotore();
let browser;
let falliti = 0;
try {
  mkdirSync(USCITA, { recursive: true });
  const prodotto = (codice, prezzoAcquisto, prezzo) => motore.api('POST', 'prodotti', { codice, descrizione: `Prodotto ${codice.toLowerCase()}`, prezzo, prezzoAcquisto, iva: 22, unitaMisura: 'pz' });
  for (const [codice, [costo, prezzo]] of Object.entries(PRODOTTI)) await prodotto(codice, costo, prezzo);
  await prodotto('CAMBIA', 1, 5);
  await motore.api('POST', 'clienti', { ragioneSociale: 'Cliente Prova' });
  browser = await apriBrowser();
  const prove = [
    ...Object.keys(DOCUMENTI).map(rotta => [rotta, pagina => provaDocumento(pagina, motore.base, rotta)]),
    ['costo cambiato', pagina => provaCostoCambiato(pagina, motore)],
  ];
  await gruppo(prove, 3, async ([nome, prova]) => {
    const { pagina, errori, chiudi } = await nuovaPagina(browser);
    const problemi = await prova(pagina).catch(e => [e.message.split('\n')[0].slice(0, 200)]);
    problemi.push(...errori);
    if (problemi.length) { falliti++; await pagina.screenshot({ path: join(USCITA, `errore-guadagno-${nome}.png`) }); }
    await chiudi();
    console.log(`${problemi.length ? 'NO' : 'OK'} ${nome}${problemi.length ? ` | ${problemi.join('; ')}` : ''}`);
  });
} finally {
  await browser?.close();
  await motore.fine();
}
process.exit(falliti ? 1 : 0);
