/**
 * PORTA IL TOTALE A… — nelle finestre vere, sul motore vero (archivio usa e getta):
 * 7 pezzi più una seconda riga, poi la cifra voluta con i prezzi o con lo sconto,
 * ivata o netta. Salva, rilegge dall'API e, per la fattura, ricalcola le righe del
 * file XML come fa lo SdI (quantità × prezzo scontato = totale della riga).
 *
 *   (cd src-tauri && cargo build) && (cd frontend && npx ng build --configuration offline)
 *   node scripts/finestre/porta-totale.mjs
 *
 * Esce con codice 1 se una cifra non torna al centesimo.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DOCUMENTI, salva, scegliCliente, scriviRighe } from './compila.mjs';
import { USCITA, apriBrowser, gruppo, nuovaPagina } from './comune.mjs';
import { avviaMotore, elenco } from './motore.mjs';

const PRODOTTI = [['PEZZO', 2.5, 22], ['ALTRO', 31.9, 10]];
const PROVE = [
  { nome: 'Prezzi ivati', codici: ['PEZZO'], cifra: 14, ivato: true, modo: 'prezzo', attesa: r => r[0].sconto === 0 && (r[0].prezzo * 1.22).toFixed(2) === '2.00' },
  { nome: 'Prezzi netti', codici: ['PEZZO'], cifra: 14, ivato: false, modo: 'prezzo', attesa: r => r[0].prezzo === 2 },
  { nome: 'Sconto netto', codici: ['PEZZO'], cifra: 14, ivato: false, modo: 'sconto', attesa: r => r[0].prezzo === 2.5 && r[0].sconto === 20 },
  { nome: 'Sconto misto', codici: ['PEZZO', 'ALTRO'], cifra: 49.99, ivato: true, modo: 'sconto', attesa: r => r[0].prezzo === 2.5 && r[1].prezzo === 31.9 && r[0].sconto > 0 },
];

/** Partita IVA valida e diversa per ogni cliente: l'app rifiuta i doppioni. */
function partitaIva(n) {
  const cifre = String(n).padStart(10, '0');
  const somma = [...cifre].reduce((t, c, i) => t + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][c] : Number(c)), 0);
  return cifre + ((10 - (somma % 10)) % 10);
}

const totali = righe => righe.reduce((t, r) => {
  const netto = r.quantita * r.prezzo * (1 - (r.sconto || 0) / 100);
  return { netto: t.netto + netto, ivato: t.ivato + netto * (1 + r.iva / 100) };
}, { netto: 0, ivato: 0 });

async function portaA(pagina, { cifra, ivato, modo }, immagine) {
  await pagina.getByRole('button', { name: 'Porta il totale a…' }).click();
  const finestra = pagina.locator('app-porta-totale-dialog');
  await pagina.waitForTimeout(400); // la finestra si apre con un'animazione
  await finestra.locator('input[type=number]').fill(String(cifra));
  await finestra.getByText(ivato ? 'IVA inclusa' : 'Senza IVA', { exact: true }).click();
  await finestra.getByText(modo === 'prezzo' ? 'Cambia i prezzi' : 'Aggiungi uno sconto').click();
  await pagina.waitForTimeout(300);
  await pagina.screenshot({ path: join(USCITA, `${immagine}-finestra.png`) });
  await pagina.keyboard.press('Enter');
  await finestra.waitFor({ state: 'detached' });
  await pagina.waitForTimeout(300);
  await pagina.screenshot({ path: join(USCITA, `${immagine}-documento.png`) });
}

/** Le righe del file XML che lo SdI rifiuterebbe (errore 00423). */
function righeXmlSbagliate(xml) {
  return [...xml.matchAll(/<DettaglioLinee>[\s\S]*?<\/DettaglioLinee>/g)].filter(([linea]) => {
    const n = nome => Number(linea.match(new RegExp(`<${nome}>([^<]*)<`))?.[1] ?? 0);
    const calcolato = n('Quantita') * (n('PrezzoUnitario') * (1 - n('Percentuale') / 100) - n('Importo'));
    return Math.abs(calcolato - n('PrezzoTotale')) > 0.01;
  }).length;
}

async function prova({ api, base }, browser, rotta, p) {
  const { pagina, errori, chiudi } = await nuovaPagina(browser);
  const cliente = `${p.nome} ${rotta}`;
  let letto = '';
  try {
    await pagina.goto(`${base}/${rotta}`, { waitUntil: 'networkidle' });
    await pagina.getByRole('button', { name: DOCUMENTI[rotta] }).first().click();
    await pagina.waitForTimeout(1300);
    await scegliCliente(pagina, cliente);
    await scriviRighe(pagina, p.codici);
    await pagina.locator('.pagina-documento .td-qta input').first().fill('7');
    await portaA(pagina, p, `porta-${rotta}-${PROVE.indexOf(p)}`);
    await salva(pagina);
    const salvato = elenco(await api('GET', rotta)).find(d => d.clienteNome === cliente);
    const { righe } = await api('GET', `${rotta}/${salvato.id}`);
    const cifra = totali(righe)[p.ivato ? 'ivato' : 'netto'].toFixed(2);
    letto = `${cifra} € | ${righe.map(r => `${r.quantita} × ${r.prezzo} −${r.sconto || 0}%`).join(', ')}`;
    if (cifra !== p.cifra.toFixed(2) || !p.attesa(righe)) errori.push(`attesi ${p.cifra} €`);
    if (rotta === 'fatture') {
      const xml = await (await fetch(`${base}/api/fattura-xml/${salvato.id}`)).text();
      if (!xml.includes('<DettaglioLinee>')) errori.push(`XML: ${xml.slice(0, 160)}`);
      else if (righeXmlSbagliate(xml)) errori.push('il file XML non torna');
    }
  } catch (e) {
    errori.push(e.message.split('\n')[0].slice(0, 200));
    await pagina.screenshot({ path: join(USCITA, `errore-porta-${rotta}.png`) });
  }
  await chiudi();
  console.log(`${errori.length ? 'NO' : 'OK'} ${rotta} | ${p.nome} | ${letto}${errori.length ? ` | ${errori.join('; ')}` : ''}`);
  return errori.length;
}

const motore = await avviaMotore();
let browser;
let falliti = 0;
try {
  mkdirSync(USCITA, { recursive: true });
  for (const [codice, prezzo, iva] of PRODOTTI) await motore.api('POST', 'prodotti', { codice, descrizione: `Prodotto ${codice.toLowerCase()}`, prezzo, iva, unitaMisura: 'pz' });
  let n = 1234500;
  for (const rotta of Object.keys(DOCUMENTI)) for (const p of PROVE) {
    await motore.api('POST', 'clienti', { ragioneSociale: `${p.nome} ${rotta}`, pIva: partitaIva(n++), indirizzo: 'Via Prova 2', cap: '20100', citta: 'Milano', provincia: 'MI', codiceDestinatario: '0000000' });
  }
  browser = await apriBrowser();
  await gruppo(Object.keys(DOCUMENTI), 5, async rotta => {
    for (const p of PROVE) if (await prova(motore, browser, rotta, p)) falliti++;
  });
} finally {
  await browser?.close();
  await motore.fine();
}
process.exit(falliti ? 1 : 0);
