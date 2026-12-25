/**
 * FOTOGRAFA — apre ogni pagina dell'app di prova e la sua finestra "Nuovo…",
 * salva le immagini e segnala errori e campo in cui parte il cursore.
 *
 *   node scripts/finestre/fotografa.mjs                          # tutto, 1440×900
 *   node scripts/finestre/fotografa.mjs --viste clienti,prodotti
 *   node scripts/finestre/fotografa.mjs --w 1024 --h 768         # tablet
 *   node scripts/finestre/fotografa.mjs --scuro --prefisso dopo-
 *
 * Prima serve la build di prova: (cd frontend && npx ng build --configuration demo)
 * Esce con codice 1 se una pagina dà errori o una finestra non si apre.
 */
import { join } from 'node:path';
import { USCITA, arg, avviaProva, flag, foglio, gruppo } from './comune.mjs';

const TUTTE = `dashboard prodotti clienti fornitori agenti ddt conto-vendita fatture fatture-elettroniche
  note-credito ordini preventivi commesse acquisti ordini-fornitore pagamenti scadenzario scadenze-fiscali
  magazzino arrivi-merce vendita-banco buoni report impostazioni archivi listini prima-nota fatture-ricorrenti
  storico compliance riconciliazione reports marketplace sdi-passive pec autofatture ocr-fatture agenda
  portachiavi rubrica lavagna aiuto`.split(/\s+/);
// Il testo del pulsante comincia con il nome dell'icona: "person_add Nuovo agente".
const PULSANTE_NUOVO = /^\s*[a-z_]*\s*(Nuov|Aggiungi|Registra|Emetti)/;
const opzioni = { w: Number(arg('w', 1440)), h: Number(arg('h', 900)), scuro: flag('scuro') };
const prefisso = arg('prefisso', '');
const scelte = arg('viste', '');
const viste = scelte ? scelte.split(',') : TUTTE;
const immagine = nome => join(USCITA, `${prefisso}${nome}.png`);

const campoAttivo = pagina => pagina.evaluate(() => {
  const a = document.activeElement;
  return a?.closest('mat-form-field')?.querySelector('mat-label')?.textContent?.trim() || a?.tagName || 'nessuno';
});

async function guarda(prova, vista) {
  const { pagina, errori, chiudi } = await prova.apri(vista, opzioni);
  let finestra = 'nessuna finestra';
  try {
    await pagina.screenshot({ path: immagine(vista) });
    const nuovo = pagina.locator('main button, .page-header button').filter({ hasText: PULSANTE_NUOVO }).first();
    if (await nuovo.count()) {
      await nuovo.click();
      await pagina.waitForTimeout(1000);
      finestra = `cursore su: ${await campoAttivo(pagina)}`;
      await pagina.screenshot({ path: immagine(`${vista}-nuovo`) });
    }
  } catch (e) {
    errori.push(e.message.slice(0, 160));
  }
  await chiudi();
  console.log(`${errori.length ? 'NO' : 'OK'} ${vista} | ${finestra}${errori.length ? ` | ${errori.join('; ')}` : ''}`);
  return errori.length === 0;
}

const prova = await avviaProva();
const esiti = [];
await gruppo(viste, 5, async v => esiti.push(await guarda(prova, v)));
const finestre = viste.map(v => immagine(`${v}-nuovo`));
for (let i = 0; i < finestre.length; i += 9) {
  await foglio(prova.browser, finestre.slice(i, i + 9), `${prefisso}foglio-finestre-${i / 9 + 1}.png`);
}
await prova.fine();
const falliti = esiti.filter(ok => !ok).length;
console.log(`\n${esiti.length} pagine, ${falliti} con problemi. Immagini in ${USCITA}`);
process.exit(falliti ? 1 : 0);
