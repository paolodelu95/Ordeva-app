/**
 * DOCUMENTI DA TASTIERA — compila ogni documento senza toccare il mouse, come fa
 * chi ne inserisce molti: soggetto, tre prodotti per codice, totale.
 *
 *   node scripts/finestre/documenti.mjs [--w 1024 --h 768] [--scuro]
 *
 * Usa l'app di prova e i suoi dati finti (clienti "Ferrari…", prodotti MAT-000x).
 * Esce con codice 1 se un documento dà errori o resta a zero.
 */
import { join } from 'node:path';
import { USCITA, arg, avviaProva, flag, foglio, gruppo } from './comune.mjs';

const DOCUMENTI = {
  fatture: [/Nuova fattura/, 'ferrari'],
  preventivi: [/Nuovo preventivo/, 'ferrari'],
  ddt: [/Nuovo/, 'ferrari'],
  ordini: [/Nuovo ordine/, 'ferrari'],
  'note-credito': [/Nuova nota/, 'ferrari'],
  acquisti: [/Nuovo acquisto/, 'ricci'],
  'ordini-fornitore': [/Nuovo ordine/, 'ricci'],
};
const CODICI = ['MAT-0002', 'MAT-0004', 'MAT-0006'];
const opzioni = { w: Number(arg('w', 1440)), h: Number(arg('h', 900)), scuro: flag('scuro') };

async function invio(pagina, attesa) {
  await pagina.keyboard.press('Enter');
  await pagina.waitForTimeout(attesa);
}

async function compila(pagina, pulsante, soggetto) {
  await pagina.getByRole('button', { name: pulsante }).first().click();
  await pagina.waitForTimeout(1500);
  await pagina.keyboard.type(soggetto);
  await pagina.waitForTimeout(400);
  await pagina.keyboard.press('ArrowDown');
  await invio(pagina, 900);
  if (await pagina.getByRole('button', { name: /Ho capito/ }).count()) await invio(pagina, 500);
  for (const [i, codice] of CODICI.entries()) {
    if (i) {
      await pagina.locator('.pagina-documento .add-riga-btn').click();
      await pagina.waitForTimeout(500);
    }
    await pagina.keyboard.type(codice);
    await invio(pagina, 400);
  }
  return (await pagina.locator('.totals-grand').last().innerText()).replace(/\s+/g, ' ');
}

const prova = await avviaProva();
const esiti = [];
await gruppo(Object.entries(DOCUMENTI), 4, async ([vista, [pulsante, soggetto]]) => {
  const { pagina, errori, chiudi } = await prova.apri(vista, opzioni);
  const totale = await compila(pagina, pulsante, soggetto).catch(e => {
    errori.push(e.message.slice(0, 160));
    return '';
  });
  if (!/[1-9]/.test(totale)) errori.push('totale a zero o assente');
  await pagina.screenshot({ path: join(USCITA, `documento-${vista}.png`) });
  await chiudi();
  esiti.push(errori.length === 0);
  console.log(`${errori.length ? 'NO' : 'OK'} ${vista} | ${totale}${errori.length ? ` | ${errori.join('; ')}` : ''}`);
});
await foglio(prova.browser, Object.keys(DOCUMENTI).map(v => join(USCITA, `documento-${v}.png`)), 'foglio-documenti.png', 2);
await prova.fine();
process.exit(esiti.every(Boolean) ? 0 : 1);
