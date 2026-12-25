/**
 * SALVA DAVVERO — compila le finestre di inserimento e le salva sul motore vero
 * (Rust + SQLite), poi rilegge dall'API. L'archivio è usa e getta: sta in una
 * cartella temporanea cancellata alla fine, gli archivi dell'utente non si toccano.
 *
 *   (cd src-tauri && cargo build) && (cd frontend && npx ng build --configuration offline)
 *   node scripts/finestre/salva-davvero.mjs
 *
 * Esce con codice 1 se una finestra non salva, resta aperta o risponde con un errore.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { USCITA, apriBrowser, nuovaPagina } from './comune.mjs';
import { avviaMotore, elenco } from './motore.mjs';

/** Una riga per finestra: rotta, pulsante, compilazione, controllo su ciò che si rilegge. */
function finestre(pagina) {
  const dialogo = () => pagina.locator('mat-dialog-container').last();
  const campo = nome => dialogo().locator('mat-form-field')
    .filter({ has: pagina.locator('mat-label', { hasText: nome }) }).locator('input,textarea').first();
  const scrivi = testo => pagina.keyboard.type(testo);
  const salva = (nome = 'Salva') => dialogo().getByRole('button', { name: nome, exact: true }).click();
  const uscita = () => dialogo().getByText('Uscita', { exact: true }).click();
  return [
    ['clienti', /Nuovo cliente/, async () => {
      await scrivi('Rossi Impianti'); await campo('Città').fill('Milano'); await salva();
    }, r => r.some(c => c.ragioneSociale === 'Rossi Impianti' && c.citta === 'Milano')],
    ['fornitori', /Nuovo fornitore/, async () => { await scrivi('Verdi Forniture'); await salva(); },
      r => r.some(c => c.ragioneSociale === 'Verdi Forniture')],
    ['prodotti', /Nuovo prodotto/, async () => {
      await scrivi('TUB-1'); await campo('Descrizione').fill('Tubo multistrato');
      await campo('Prezzo vendita').fill('12.5'); await salva();
    }, r => r.some(c => c.codice === 'TUB-1' && Number(c.prezzo) === 12.5)],
    ['pagamenti', /Nuovo pagamento/, async () => { await uscita(); await campo('Importo').fill('150.40'); await salva(); },
      r => r.some(c => c.tipo === 'USCITA' && Number(c.importo) === 150.4)],
    ['prima-nota', /Nuova registrazione/, async () => {
      await scrivi('80'); await campo('Causale').fill('Carburante'); await uscita(); await salva();
    }, r => r.some(c => c.causale === 'Carburante' && Number(c.importo) === 80)],
    ['commesse', /Nuova commessa/, async () => { await scrivi('Cantiere Nord'); await salva(); },
      r => r.some(c => c.nome === 'Cantiere Nord')],
    ['arrivi-merce', /Nuovo arrivo/, async () => {
      await scrivi('verd'); await pagina.waitForTimeout(300);
      await pagina.keyboard.press('ArrowDown'); await pagina.keyboard.press('Enter'); await pagina.waitForTimeout(500);
      await scrivi('TUB-1'); await pagina.keyboard.press('Enter'); await pagina.waitForTimeout(500);
      await dialogo().locator('.td-qta input').first().fill('7');
      await salva('Conferma ricezione');
    }, r => r.length === 1],
  ];
}

mkdirSync(USCITA, { recursive: true });
let motore, browser;
let falliti = 0;
try {
  motore = await avviaMotore();
  const { api } = motore;
  browser = await apriBrowser();
  const { pagina, errori } = await nuovaPagina(browser);
  pagina.on('response', r => r.status() >= 400 && errori.push(`${r.status()} ${r.url().slice(motore.base.length)}`));

  for (const [rotta, pulsante, compila, controlla] of finestre(pagina)) {
    errori.length = 0;
    try {
      await pagina.goto(`${motore.base}/${rotta}`, { waitUntil: 'networkidle' });
      await pagina.getByRole('button', { name: pulsante }).first().click();
      await pagina.waitForTimeout(700);
      await compila();
      await pagina.waitForTimeout(900);
      if (await pagina.locator('mat-dialog-container').count()) errori.push('la finestra è rimasta aperta');
      if (!controlla(elenco(await api('GET', rotta)))) errori.push('riletto diverso da quanto inserito');
    } catch (e) {
      errori.push(e.message.slice(0, 200));
    }
    if (errori.length) {
      falliti++;
      await pagina.screenshot({ path: join(USCITA, `errore-${rotta}.png`) });
    }
    console.log(`${errori.length ? 'NO' : 'OK'} ${rotta}${errori.length ? ` | ${errori.join('; ')}` : ''}`);
  }
  const giacenza = elenco(await api('GET', 'prodotti')).find(c => c.codice === 'TUB-1')?.quantita;
  if (Number(giacenza) !== 7) falliti++;
  console.log(`${Number(giacenza) === 7 ? 'OK' : 'NO'} giacenza dopo l'arrivo merce: ${giacenza} (attesa 7)`);
} finally {
  await browser?.close();
  await motore?.fine();
}
process.exit(falliti ? 1 : 0);
