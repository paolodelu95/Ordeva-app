/**
 * IVA UGUALE — gli stessi prodotti allo stesso cliente devono avere la stessa IVA
 * in preventivo, ordine, DDT, fattura e nota di credito. Compila le finestre vere,
 * salva sul motore vero (archivio usa e getta) e rilegge le righe dall'API.
 *
 *   (cd src-tauri && cargo build) && (cd frontend && npx ng build --configuration offline)
 *   node scripts/finestre/iva-uguale.mjs
 *
 * Esce con codice 1 se un documento non salva o ha un'aliquota diversa dall'attesa.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { USCITA, apriBrowser, gruppo, nuovaPagina } from './comune.mjs';
import { avviaMotore, elenco } from './motore.mjs';

const DOCUMENTI = {
  preventivi: /Nuovo preventivo/, ordini: /Nuovo ordine/, ddt: /Nuovo/, fatture: /Nuova fattura/, 'note-credito': /Nuova nota/,
};
/** Cliente → [codice dell'aliquota sua, IVA e codice attesi per i prodotti al 22% e al 10%]. */
const CLIENTI = {
  Normale: [null, '22/22 10/10'],
  Ordinario: ['22', '22/22 10/10'],
  Agevolato: ['10', '10/10 10/10'],
  Subappalto: ['R17a', '0/R17a 0/R17a'],
  Comune: ['22sp', '22/22sp 10/10sp'],
};
const PRODOTTI = [['PRO-22', 22], ['PRO-10', 10]];

async function scegliCliente(pagina, nome) {
  await pagina.keyboard.type(nome);
  await pagina.waitForTimeout(400);
  await pagina.keyboard.press('ArrowDown');
  await pagina.keyboard.press('Enter');
  await pagina.waitForTimeout(700);
}

async function scriviRighe(pagina) {
  for (const [i, [codice]] of PRODOTTI.entries()) {
    if (i) await pagina.locator('.pagina-documento .add-riga-btn').click();
    await pagina.waitForTimeout(300);
    await pagina.locator('.pagina-documento .riga-codice').nth(i).click();
    await pagina.keyboard.type(codice);
    await pagina.keyboard.press('Enter');
    await pagina.waitForTimeout(400);
  }
}

async function compila(pagina, pulsante, cliente, primaLeRighe) {
  await pagina.getByRole('button', { name: pulsante }).first().click();
  await pagina.waitForTimeout(1300);
  if (primaLeRighe) {
    await scriviRighe(pagina);
    await pagina.locator('.pagina-documento input[role=combobox]').first().click();
  }
  await scegliCliente(pagina, cliente);
  if (!primaLeRighe) await scriviRighe(pagina);
  await pagina.getByRole('button', { name: 'Salva', exact: true }).last().click();
  await pagina.waitForTimeout(700);
  // Il DDT chiede conferma se mancano colli e peso, che sono facoltativi.
  const conferma = pagina.getByRole('button', { name: 'Salva così' });
  if (await conferma.count()) await conferma.click();
  await pagina.waitForTimeout(700);
}

const motore = await avviaMotore();
let browser;
let falliti = 0;
try {
  const { api, base } = motore;
  mkdirSync(USCITA, { recursive: true });
  const aliquote = elenco(await api('GET', 'aliquote-iva'));
  for (const [codice, iva] of PRODOTTI) await api('POST', 'prodotti', { codice, descrizione: codice, prezzo: 100, iva, unitaMisura: 'pz' });
  browser = await apriBrowser();
  const casi = Object.keys(DOCUMENTI).flatMap(rotta => [
    ...Object.keys(CLIENTI).map(tipo => ({ rotta, tipo, dopo: false })),
    { rotta, tipo: 'Subappalto', dopo: true },
  ]);
  // Un cliente per caso: così ogni documento si ritrova dal nome.
  for (const [i, c] of casi.entries()) {
    c.nome = `${c.tipo} ${String(i).padStart(2, '0')}`;
    const codice = CLIENTI[c.tipo][0];
    await api('POST', 'clienti', { ragioneSociale: c.nome, aliquotaIvaId: aliquote.find(a => a.codice === codice)?.id ?? null });
  }
  // Documenti dello stesso tipo in fila (numeri progressivi), tipi diversi insieme.
  await gruppo(Object.keys(DOCUMENTI), 5, async rotta => {
    for (const { tipo, nome, dopo } of casi.filter(c => c.rotta === rotta)) {
      const { pagina, errori, chiudi } = await nuovaPagina(browser);
      let lette = '';
      try {
        await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle' });
        await compila(pagina, DOCUMENTI[rotta], nome, dopo);
        const salvato = elenco(await api('GET', rotta)).find(d => d.clienteNome === nome);
        const { righe } = salvato ? await api('GET', `${rotta}/${salvato.id}`) : { righe: [] };
        lette = righe.map(r => `${r.iva}/${r.codiceIva}`).join(' ');
      } catch (e) {
        errori.push(e.message.split('\n')[0].slice(0, 200));
      }
      if (lette !== CLIENTI[tipo][1]) errori.push(`attesa ${CLIENTI[tipo][1]}`);
      if (errori.length) {
        falliti++;
        await pagina.screenshot({ path: join(USCITA, `errore-iva-${rotta}-${tipo}.png`) });
      }
      await chiudi();
      console.log(`${errori.length ? 'NO' : 'OK'} ${rotta} | ${tipo}${dopo ? ' scelto dopo le righe' : ''} | ${lette}${errori.length ? ` | ${errori.join('; ')}` : ''}`);
    }
  });
} finally {
  await browser?.close();
  await motore.fine();
}
process.exit(falliti ? 1 : 0);
