/**
 * REVISIONE UI — PC e tablet, tutte le schermate, in parallelo (~3 minuti).
 *
 * `coerenza-audit.mjs` misura se le schermate si somigliano; questo cerca ciò
 * che è ROTTO o scomodo: testo tagliato, contenuto fuori dallo schermo, tasti
 * sovrapposti o troppo piccoli per il dito, chiavi di traduzione a vista,
 * contrasto, errori di console. Produce anche gli screenshot per la passata a
 * occhio, che resta la parte che conta (docs/UI-REVISIONE-PC-TABLET.md).
 *
 * USO (da scripts/, con la galleria accesa: cd frontend && npm run anteprima)
 *   node revisione-ui.mjs
 *   ROTTE=fatture,pec node revisione-ui.mjs      solo alcune schermate
 *   VISTE=pc,tablet-v node revisione-ui.mjs      solo alcune misure
 *   CHROMIUM=/percorso node revisione-ui.mjs     browser già installato
 *
 * OUTPUT in scripts/audit-output/revisione/ (ignorato da git): problemi.md,
 * problemi.json e gli screenshot. Exit 1 se restano problemi gravi.
 */
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const QUI = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT || join(QUI, 'audit-output/revisione');
const BASE = process.env.BASE || 'http://localhost:4300';
const elenco = v => (process.env[v] ? process.env[v].split(',') : null);
const IN_PARALLELO = Number(process.env.PARALLELO || 6);

const VISTE = {
  'pc':       { w: 1440, h: 900 },
  'pc-scuro': { w: 1440, h: 900, dark: 1 },
  'pc-min':   { w: 1280, h: 800 },
  'tablet-o': { w: 1180, h: 820, touch: true },
  'tablet-v': { w: 820, h: 1180, touch: true },
  'vuoto':    { w: 1440, h: 900, state: 'empty' },
  'errore':   { w: 1440, h: 900, state: 'error-load' },
  'finestra': { w: 1440, h: 900, dialog: true },
  'finestra-tablet': { w: 820, h: 1180, touch: true, dialog: true },
};

function leggiRotte() {
  const src = readFileSync(join(QUI, '../frontend/src/app/app.routes.ts'), 'utf8');
  return [...src.matchAll(/path:\s*'([^']+)',\s*loadComponent/g)].map(m => m[1]);
}

/** Gira DENTRO la pagina. */
function controlla({ touch, dialogo }) {
  const W = innerWidth, problemi = [];
  const radice = dialogo ? document.querySelector('mat-dialog-container') : document.body;
  if (!radice) return [{ g: 'nota', t: 'nessuna-finestra', d: '' }];
  const vis = e => {
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1;
  };
  const testo = e => { const c = e.cloneNode(true); c.querySelectorAll?.('mat-icon,style').forEach(i => i.remove()); return (c.textContent || '').replace(/\s+/g, ' ').trim(); };
  const nome = e => `${e.tagName.toLowerCase()}${typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).filter(c => !/^(mat-mdc|mdc|ng-|cdk)/.test(c)).slice(0, 2).join('.') : ''}`;
  const add = (g, t, e, d) => problemi.push({ g, t, d: `${nome(e)} "${testo(e).slice(0, 40)}"${d ? ' ' + d : ''}` });
  const scorre = (e, asse) => { for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/auto|scroll/.test(asse === 'x' ? s.overflowX : s.overflowY) && (asse === 'x' ? p.scrollWidth > p.clientWidth + 1 : p.scrollHeight > p.clientHeight + 1)) return p; } return null; };

  if (document.scrollingElement.scrollWidth > W + 1) problemi.push({ g: 'grave', t: 'pagina-piu-larga', d: `${document.scrollingElement.scrollWidth}px su ${W}` });
  const tutti = [...radice.querySelectorAll('*')].filter(vis);
  const conTesto = tutti.filter(e => !e.closest('mat-icon,style,script') && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));

  // Un testo già accorciato coi puntini dalla sua cella non è "fuori schermo".
  const conPuntini = e => { for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.textOverflow === 'ellipsis' && s.overflowX !== 'visible') return p.getBoundingClientRect().right <= W + 1; } return false; };
  for (const e of conTesto) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect(), t = testo(e);
    if (/^[a-z][A-Za-z]+(\.[a-zA-Z0-9_]+){1,}$/.test(t) && !/\.(it|com|xml|pdf|db|csv|json)$/.test(t) || /\{\{|\}\}|undefined|\bNaN\b|\[object/.test(t)) add('grave', 'testo-grezzo', e);
    if (/hidden|clip/.test(s.overflowX) && s.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 2) add('grave', 'testo-tagliato', e, `${e.scrollWidth}>${e.clientWidth}`);
    if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && e.matches('th, th *, button, button *, .page-title, .kpi-label, .kpi-value, mat-label, .mat-mdc-floating-label, .dialog-hero-title')) add('medio', 'etichetta-coi-puntini', e, `${e.scrollWidth}>${e.clientWidth}`);
    if ((r.right > W + 2 || r.left < -2) && !scorre(e, 'x') && !e.closest('.cdk-visually-hidden') && !conPuntini(e)) add('grave', 'fuori-schermo', e, `destra ${Math.round(r.right)}`);
    if (parseFloat(s.fontSize) < 11) add('medio', 'testo-minuscolo', e, s.fontSize);
  }
  // Tabelle che scorrono in orizzontale: su PC non deve succedere.
  for (const e of tutti.filter(e => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 200))
    add(touch ? 'nota' : 'medio', 'scorre-in-orizzontale', { tagName: e.tagName, className: e.className, cloneNode: () => ({ textContent: '' }) }, `${e.scrollWidth}>${e.clientWidth}`);

  // Bottoni con etichetta spezzata su due righe.
  const premibili = tutti.filter(e => e.matches('button, a[href], [role=button], [role=tab], mat-checkbox input, input, select') && !e.disabled);
  for (const b of premibili.filter(e => e.matches('button.mat-mdc-button-base, .mat-mdc-button'))) {
    const l = b.querySelector('.mdc-button__label'); if (!l) continue;
    if (l.getBoundingClientRect().height > parseFloat(getComputedStyle(b).fontSize) * 2.4) add('medio', 'bottone-su-due-righe', b);
  }
  for (const b of premibili.filter(e => e.matches('button, [role=button]'))) {
    const n = b.getAttribute('aria-label') || testo(b) || b.title || b.getAttribute('aria-labelledby');
    if (!n) add('medio', 'bottone-senza-nome', b, b.querySelector('mat-icon')?.textContent || '');
    // L'interruttore è alto 32 px ma si preme anche dalla sua etichetta.
    if (touch && !b.matches('.mdc-switch')) { const r = b.getBoundingClientRect(); if (r.height < 36 || r.width < 36) add('medio', 'piccolo-per-il-dito', b, `${Math.round(r.width)}×${Math.round(r.height)}`); }
  }
  // Tasti coperti da altro.
  for (const b of premibili) {
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > W || y > innerHeight || b.type === 'checkbox' || b.type === 'radio') continue;
    const sopra = document.elementFromPoint(x, y);
    if (sopra && sopra !== b && !b.contains(sopra) && !sopra.contains(b) && !sopra.closest('.cdk-overlay-container, label, mat-form-field') ) {
      const c = scorre(b, 'y'); if (c) { const k = c.getBoundingClientRect(); if (y < k.top || y > k.bottom) continue; }
      add('grave', 'coperto', b, `da ${nome(sopra)}`);
    }
  }
  // Contrasto.
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const parse = c => (c.match(/[\d.]+/g) || [0, 0, 0]).map(Number);
  const sfondo = e => { const strati = []; for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== 'none') return null; const c = parse(s.backgroundColor); const a = c[3] ?? 1; if (a > 0) { strati.push([c, a]); if (a === 1) break; } } let b = [255, 255, 255]; for (const [c, a] of strati.reverse()) b = b.map((v, i) => v * (1 - a) + c[i] * a); return b; };
  for (const e of conTesto) {
    if (e.closest('[disabled],[aria-disabled=true],.mat-mdc-form-field-disabled,.mdc-button:disabled')) continue;
    const s = getComputedStyle(e), f = parse(s.color); if (s.color.startsWith('color(') || (f[3] ?? 1) < .9) continue;
    const b = sfondo(e); if (!b) continue;
    const a = lum(f), z = lum(b), k = (Math.max(a, z) + .05) / (Math.min(a, z) + .05);
    const grande = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && +s.fontWeight >= 700);
    if (k < (grande ? 3 : 4.5) - .05) add(k < 3 ? 'grave' : 'medio', 'contrasto', e, `${k.toFixed(1)}:1`);
  }
  // Campi attaccati: l'etichetta di uno copre il bordo di quello sopra.
  const campi = tutti.filter(e => e.matches('.mat-mdc-text-field-wrapper')).map(e => [e, e.getBoundingClientRect()]);
  for (const [e, r] of campi) for (const [f, q] of campi) {
    const vuoto = q.top - r.bottom, comune = Math.min(r.right, q.right) - Math.max(r.left, q.left);
    if (e !== f && vuoto > -12 && vuoto < 5 && comune > 20) add('grave', 'campi-attaccati', f, `${Math.round(vuoto)}px`);
  }
  // Tabelle: titolo sopra i suoi numeri, testo tagliato con spazio libero accanto.
  for (const tab of tutti.filter(e => e.tagName === 'TABLE')) {
    const righe = [...tab.querySelectorAll('tbody tr')].filter(r => r.cells.length > 2).slice(0, 12), th = [...(tab.tHead?.rows[0]?.cells || [])];
    if (!righe.length || !th.length) continue;
    const largo = c => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect(); };
    let avanza = 0; const tagliate = [];
    th.forEach((h, i) => {
      const celle = righe.map(r => r.cells[i]).filter(c => c && testo(c));
      if (!celle.length || !vis(h)) return;
      const max = Math.max(largo(h).width, ...celle.map(c => c.scrollWidth > c.clientWidth + 1 ? c.scrollWidth : largo(c).width));
      if (celle.some(c => c.scrollWidth > c.clientWidth + 1)) tagliate.push(h); else avanza += Math.max(0, h.clientWidth - max - 44);
      if (testo(h) && /right|end/.test(getComputedStyle(celle[0]).textAlign)) {
        const a = [...h.querySelectorAll('.mat-sort-header-content')][0] || h, diff = Math.abs(largo(celle[0]).right - largo(a).right);
        if (diff > 26) add('medio', 'titolo-non-sopra-i-numeri', h, `${Math.round(diff)}px`);
      }
    });
    if (tagliate.length && avanza > 90) add('medio', 'tagliato-con-spazio-libero', tagliate[0], `${Math.round(avanza)}px liberi`);
  }
  // Finestre: azioni sempre raggiungibili.
  if (dialogo) {
    const r = radice.getBoundingClientRect();
    if (r.bottom > innerHeight + 1 || r.right > W + 1) problemi.push({ g: 'grave', t: 'finestra-fuori-schermo', d: `${Math.round(r.width)}×${Math.round(r.height)}` });
  }
  const visti = new Set();
  return problemi.filter(p => { const k = p.t + p.d.replace(/\d+/g, '#'); if (visti.has(k)) return false; visti.add(k); return true; });
}

const RUMORE = /favicon|service.?worker|DevTools|Errore di caricamento simulato|500 \(|PREVIEW_MOCK/i;

async function main() {
  mkdirSync(OUT, { recursive: true });
  const rotte = leggiRotte().filter(r => !elenco('ROTTE') || elenco('ROTTE').includes(r));
  const viste = Object.entries(VISTE).filter(([n]) => !elenco('VISTE') || elenco('VISTE').includes(n));
  const lavori = rotte.flatMap(rotta => viste.map(([vista, v]) => ({ rotta, vista, v })));
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const esiti = [];
  await Promise.all(Array.from({ length: IN_PARALLELO }, async () => {
    for (let l; (l = lavori.shift());) {
      const { rotta, vista, v } = l;
      const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h }, hasTouch: !!v.touch, locale: 'it-IT', reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      const console_ = new Set();
      page.on('console', m => { if (m.type() === 'error' && !RUMORE.test(m.text())) console_.add(m.text().slice(0, 200)); });
      page.on('pageerror', e => { if (!RUMORE.test(e.message)) console_.add('eccezione: ' + e.message.slice(0, 200)); });
      let problemi = [];
      try {
        await page.goto(`${BASE}/${rotta}?app=1&state=${v.state || 'full'}&latency=0&dark=${v.dark || 0}`, { waitUntil: 'load', timeout: 45000 });
        await page.waitForSelector('router-outlet + *', { state: 'attached', timeout: 20000 });
        await page.waitForTimeout(900);
        // Con un errore di compilazione il server mostra ancora le pagine vecchie: ogni misura sarebbe falsa.
        if (await page.locator('vite-error-overlay').count()) { console.error('Anteprima con errori di compilazione: correggili e rilancia.'); process.exit(2); }
        let salta = false;
        if (v.dialog) {
          const b = page.locator('.page-header .mat-mdc-unelevated-button').first();
          if (await b.count()) { await b.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(900); }
          salta = !(await page.locator('mat-dialog-container').count());
        }
        if (!salta) {
          problemi = await page.evaluate(controlla, { touch: !!v.touch, dialogo: !!v.dialog });
          // Lettura fallita: dire "non c'è ancora niente" farebbe credere di aver perso i dati.
          if (v.state === 'error-load') problemi.push(...await page.evaluate(() =>
            [...document.querySelectorAll('app-empty-state .empty-state:not(.errore)')].filter(e => e.offsetParent)
              .map(e => ({ g: 'grave', t: 'errore-come-vuoto', d: e.innerText.replace(/\s+/g, ' ').slice(0, 80) }))));
          await page.screenshot({ path: join(OUT, `${rotta}--${vista}.png`) });
        }
      } catch (e) { problemi.push({ g: 'grave', t: 'non-si-apre', d: e.message.split('\n')[0] }); }
      // Nella vista "errore" la lettura fallisce apposta: conta solo ciò che non è quella risposta.
      if (v.state === 'error-load') for (const d of [...console_]) if (/HttpErrorResponse/.test(d)) console_.delete(d);
      for (const d of console_) problemi.push({ g: 'grave', t: 'errore-console', d });
      esiti.push({ rotta, vista, problemi });
      await ctx.close();
    }
  }));
  await browser.close();

  // Lo stesso problema su più viste e schermate si legge una volta sola.
  const gruppi = new Map();
  for (const { rotta, vista, problemi } of esiti) for (const p of problemi) {
    const k = `${p.g}|${p.t}|${p.d.replace(/\d+/g, '#')}`;
    const x = gruppi.get(k) || { ...p, dove: new Map() };
    x.dove.set(rotta, [...(x.dove.get(rotta) || []), vista]); gruppi.set(k, x);
  }
  const peso = { grave: 0, medio: 1, nota: 2 };
  const righe = [...gruppi.values()].sort((a, b) => peso[a.g] - peso[b.g] || a.t.localeCompare(b.t) || b.dove.size - a.dove.size);
  const conta = {}; for (const r of righe) conta[`${r.g} ${r.t}`] = (conta[`${r.g} ${r.t}`] || 0) + 1;
  writeFileSync(join(OUT, 'problemi.json'), JSON.stringify(esiti, null, 1));
  writeFileSync(join(OUT, 'problemi.md'), ['# Revisione UI', '', ...Object.entries(conta).map(([k, n]) => `- ${k}: ${n}`), '',
    ...righe.map(r => `- **${r.g} ${r.t}** ${r.d} — ${[...r.dove].slice(0, 6).map(([a, b]) => `${a} (${b.join(',')})`).join('; ')}${r.dove.size > 6 ? ` … +${r.dove.size - 6}` : ''}`)].join('\n') + '\n');
  console.log(`${esiti.length} viste`); console.table(conta);
  process.exitCode = righe.some(r => r.g === 'grave') ? 1 : 0;
}
main();
