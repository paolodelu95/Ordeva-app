/**
 * AVVISO GUADAGNO — prima di salvare o stampare un documento di vendita con righe
 * sotto il costo l'app chiede conferma: "Torna al documento" non salva nulla,
 * "Continua lo stesso" salva, "Non avvisarmi più" vale per tutti i documenti
 * finché non si riaccende da Impostazioni. Finestre vere, motore vero, archivio
 * usa e getta.
 *
 *   (cd src-tauri && cargo build) && (cd frontend && npx ng build --configuration offline)
 *   node scripts/finestre/avviso-guadagno.mjs
 *
 * Esce con codice 1 se l'avviso manca, è di troppo o il salvataggio non lo segue.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DOCUMENTI, scegliCliente, scriviRighe, salva } from './compila.mjs';
import { USCITA, apriBrowser, gruppo, nuovaPagina } from './comune.mjs';
import { avviaMotore } from './motore.mjs';

const VENDITE = ['preventivi', 'ordini', 'ddt', 'fatture'];
const finestra = pagina => pagina.locator('app-guadagno-dialog');
const verifica = (vero, testo) => { if (!vero) throw new Error(testo); };

async function apri(pagina, base, rotta, cliente = 'Cliente Prova') {
  await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle' });
  await pagina.getByRole('button', { name: DOCUMENTI[rotta] }).first().click();
  await pagina.waitForTimeout(1300);
  await scegliCliente(pagina, cliente);
  const insoluti = pagina.getByRole('button', { name: 'Ho capito, continua' });
  if (await insoluti.count()) await insoluti.click();
}

async function rispondi(pagina, nome) {
  await finestra(pagina).getByRole('button', { name: nome }).click();
  await pagina.waitForTimeout(900);
}

/** Torna (niente salvato), poi continua (salvato una volta sola). */
async function provaDocumento(pagina, { base, api }, rotta) {
  // Solo i suoi: le altre prove girano insieme e salvano documenti per altri clienti.
  const quanti = async () => (await api('GET', rotta)).filter(d => d.clienteNome === 'Cliente Prova').length;
  const prima = await quanti();
  await apri(pagina, base, rotta);
  await scriviRighe(pagina, ['PERDITA', 'BUONO', 'NULLO']);
  await salva(pagina);
  verifica(await finestra(pagina).locator('tbody tr').count() === 2, 'l\'avviso non elenca le due righe giuste');
  await pagina.screenshot({ path: join(USCITA, `avviso-guadagno-${rotta}.png`) });
  await pagina.keyboard.press('Enter');
  await pagina.waitForTimeout(700);
  verifica(!(await finestra(pagina).count()) && await quanti() === prima, 'Invio doveva tornare al documento senza salvare');
  verifica(await pagina.locator('.pagina-documento .riga-codice').count() === 3, 'il documento ha perso le righe');
  await salva(pagina);
  await rispondi(pagina, 'Continua lo stesso');
  verifica(await quanti() === prima + 1, 'dopo "Continua lo stesso" il documento non è salvato');
}

async function provaSenzaAvviso(pagina, { base, api }, codici) {
  const prima = (await api('GET', 'preventivi')).length;
  await apri(pagina, base, 'preventivi');
  await scriviRighe(pagina, codici);
  await salva(pagina);
  verifica(!(await finestra(pagina).count()), 'l\'avviso non doveva comparire');
  verifica((await api('GET', 'preventivi')).length === prima + 1, 'documento non salvato');
}

/** Comprando non si guadagna: nessun avviso. */
async function provaFornitore(pagina, { base, api }) {
  await pagina.goto(`${base}/ordini-fornitore`, { waitUntil: 'networkidle' });
  await pagina.getByRole('button', { name: 'Nuovo ordine fornitore' }).first().click();
  await pagina.waitForTimeout(1300);
  await scegliCliente(pagina, 'Fornitore Prova');
  await scriviRighe(pagina, ['PERDITA']);
  await salva(pagina);
  verifica(!(await finestra(pagina).count()), 'l\'avviso non doveva comparire');
  verifica((await api('GET', 'ordini')).some(o => o.tipo === 'FORNITORE'), 'ordine a fornitore non salvato');
}

/** "Salva e stampa" chiede una volta; il "Salva" dopo, a righe uguali, non richiede. */
async function provaSalvaEStampa(pagina, { base, api }) {
  await apri(pagina, base, 'fatture', 'Cliente Stampa');
  await scriviRighe(pagina, ['PERDITA']);
  await pagina.getByRole('button', { name: 'Salva e stampa' }).click();
  await pagina.waitForTimeout(700);
  await rispondi(pagina, 'Continua lo stesso');
  verifica((await api('GET', 'fatture')).some(f => f.clienteNome === 'Cliente Stampa'), 'fattura non salvata');
  await pagina.waitForTimeout(1200);
  while (await pagina.locator('mat-dialog-container').count() > 1) { await pagina.keyboard.press('Escape'); await pagina.waitForTimeout(500); }
  await salva(pagina);
  verifica(!(await finestra(pagina).count()), 'stessa domanda fatta due volte');
}

/** Preventivi e ordini già salvati si stampano dalla loro finestra: anche lì si chiede prima. */
async function provaStampaSalvato(pagina, { base }, rotta) {
  await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle' });
  await pagina.locator('tr.mat-mdc-row').first().dblclick();
  await pagina.waitForTimeout(1300);
  const stampa = pagina.getByRole('button', { name: 'Esporta PDF' });
  const finestre = () => pagina.locator('mat-dialog-container').count();
  await stampa.click();
  await pagina.waitForTimeout(700);
  await pagina.screenshot({ path: join(USCITA, `avviso-guadagno-stampa-${rotta}.png`) });
  await rispondi(pagina, 'Torna al documento');
  verifica(await finestre() === 1, 'tornando indietro si è aperta comunque la stampa');
  await stampa.click();
  await pagina.waitForTimeout(700);
  await rispondi(pagina, 'Continua lo stesso');
  await pagina.waitForTimeout(800);
  verifica(await finestre() === 2, 'la stampa non si è aperta');
}

async function provaBanco(pagina, { base, api }) {
  const quante = async () => (await api('GET', 'vendite-banco')).length;
  const prima = await quante();
  await pagina.goto(`${base}/vendita-banco`, { waitUntil: 'networkidle' });
  await pagina.waitForTimeout(800);
  await pagina.keyboard.type('PERDITA');
  await pagina.waitForTimeout(500);
  await pagina.keyboard.press('Enter');
  await pagina.waitForTimeout(700);
  const registra = pagina.getByRole('button', { name: 'Registra e stampa' });
  await registra.click();
  await pagina.waitForTimeout(700);
  await rispondi(pagina, 'Torna al documento');
  verifica(await quante() === prima && await registra.isEnabled(), 'tornando indietro la vendita non è più registrabile');
  await registra.click();
  await pagina.waitForTimeout(700);
  await rispondi(pagina, 'Continua lo stesso');
  verifica(await quante() === prima + 1, 'vendita non registrata');
}

/** Si spegne dall'avviso, resta spento riaprendo l'app, si riaccende da Impostazioni. */
async function provaSpegni(pagina, motore) {
  const acceso = async () => (await motore.api('GET', 'azienda')).notificheConfig?.avvisoGuadagno;
  await apri(pagina, motore.base, 'preventivi');
  await scriviRighe(pagina, ['PERDITA']);
  await salva(pagina);
  await finestra(pagina).getByText('Non avvisarmi più').click();
  await pagina.waitForTimeout(300);
  await pagina.screenshot({ path: join(USCITA, 'avviso-guadagno-spegni.png') });
  await rispondi(pagina, 'Continua lo stesso');
  verifica(await acceso() === false, 'la scelta non è salvata');
  await provaSenzaAvviso(pagina, motore, ['PERDITA']);
  await pagina.goto(`${motore.base}/impostazioni`, { waitUntil: 'networkidle' });
  await pagina.getByText('Avvisi documenti').first().click();
  await pagina.waitForTimeout(600);
  await pagina.screenshot({ path: join(USCITA, 'avviso-guadagno-impostazioni.png') });
  await pagina.getByRole('switch', { name: 'Avviso vendita senza guadagno' }).click();
  await pagina.waitForTimeout(600);
  verifica(await acceso() === true, 'da Impostazioni non si riaccende');
  await apri(pagina, motore.base, 'preventivi');
  await scriviRighe(pagina, ['PERDITA']);
  await salva(pagina);
  verifica(await finestra(pagina).count() === 1, 'riacceso, l\'avviso non torna');
}

const motore = await avviaMotore();
let browser;
let falliti = 0;
try {
  mkdirSync(USCITA, { recursive: true });
  const { api } = motore;
  for (const [codice, prezzoAcquisto, prezzo] of [['PERDITA', 2.5, 2], ['NULLO', 2.5, 2.5], ['BUONO', 2, 3]]) {
    await api('POST', 'prodotti', { codice, barcode: codice, descrizione: `Prodotto ${codice.toLowerCase()}`, prezzo, prezzoAcquisto, iva: 22, unitaMisura: 'pz' });
  }
  for (const ragioneSociale of ['Cliente Prova', 'Cliente Stampa']) await api('POST', 'clienti', { ragioneSociale });
  await api('POST', 'fornitori', { ragioneSociale: 'Fornitore Prova' });
  browser = await apriBrowser();
  const esegui = async ([nome, prova, misura]) => {
    const { pagina, errori, chiudi } = await nuovaPagina(browser, misura);
    const problemi = await prova(pagina).then(() => [], e => [e.message.split('\n')[0].slice(0, 200)]);
    problemi.push(...errori);
    if (problemi.length) { falliti++; await pagina.screenshot({ path: join(USCITA, `errore-avviso-guadagno-${nome}.png`) }); }
    await chiudi();
    console.log(`${problemi.length ? 'NO' : 'OK'} ${nome}${problemi.length ? ` | ${problemi.join('; ')}` : ''}`);
  };
  await gruppo([
    ...VENDITE.map(rotta => [rotta, p => provaDocumento(p, motore, rotta)]),
    ['banco', p => provaBanco(p, motore)],
    ['fornitore', p => provaFornitore(p, motore)],
  ], 3, esegui);
  const tablet = { w: 820, h: 1180 };
  await gruppo(['preventivi', 'ordini'].map(rotta => [`stampa-${rotta}`, p => provaStampaSalvato(p, motore, rotta), tablet]), 2, esegui);
  // In fila: due documenti uguali aperti insieme prenderebbero lo stesso numero, e
  // l'interruttore vale per tutto l'archivio.
  await esegui(['salva-e-stampa', p => provaSalvaEStampa(p, motore)]);
  await esegui(['prezzo-buono', p => provaSenzaAvviso(p, motore, ['BUONO'])]);
  await esegui(['spegni-e-riaccendi', p => provaSpegni(p, motore)]);
} finally {
  await browser?.close();
  await motore.fine();
}
process.exit(falliti ? 1 : 0);
