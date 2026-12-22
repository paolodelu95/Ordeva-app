#!/usr/bin/env node
/**
 * Raccoglie le licenze di tutto ciò che finisce negli installer di Ordeva e le scrive in
 * frontend/public/licenze-componenti.json, letto dalla pagina "Licenze" dell'app.
 *
 *   node scripts/genera-licenze.mjs              rigenera (dopo aver cambiato dipendenze o LICENSE)
 *   node scripts/genera-licenze.mjs --verifica   exit 1 se il file non è più aggiornato
 *
 * Serve `npm ci` in frontend/ e le dipendenze Rust scaricate (`cargo fetch`).
 * Ciò che cargo e npm non sanno di includere va aggiunto in lib/licenze-altri.mjs.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALTRI, COMMENTI, SOLO_NODE, STESSO_PROGETTO } from './lib/licenze-altri.mjs';

const RADICE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const USCITA = path.join(RADICE, 'frontend/public/licenze-componenti.json');
const PIATTAFORME = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc'];

const leggiFile = (p) => fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');
const leggi = (p) => leggiFile(path.join(RADICE, p));
const hash = (...parti) => createHash('sha256').update(parti.join('\0')).digest('hex');

const E_LICENZA = /(licen[sc]e|copying|copyright|notice)/i;
const E_CODICE = /\.(rs|[cm]?[jt]s|c|h|cc|cpp|py|sh|map|toml|yml|yaml|html)$/i;
const HA_COPYRIGHT = /copyright\s*(\(c\)|©|[12]\d{3})|\(c\)\s*[12]\d{3}|SPDX-FileCopyrightText/i;
const APACHE = /^\s*Apache License\s+Version 2\.0, January 2004/;
const GPL = /^\s*GNU (LESSER |LIBRARY )?GENERAL PUBLIC LICENSE/;

/** Da cosa dipende il file. La versione di Ordeva non conta: cambia a ogni release. */
function impronta() {
  const cargo = leggi('src-tauri/Cargo.lock').replace(/(name = "ordeva-desktop"\nversion = )"[^"]*"/, '$1""');
  const npm = Object.entries(JSON.parse(leggi('frontend/package-lock.json')).packages)
    .filter(([k, p]) => k && !p.dev && !p.devOptional).map(([k, p]) => `${k}@${p.version}`).join('\n');
  const testi = fs.readdirSync(path.join(RADICE, 'scripts/lib/licenze')).sort().map((f) => f + leggi(`scripts/lib/licenze/${f}`));
  return hash(cargo, npm, leggi('LICENSE'), leggi('scripts/genera-licenze.mjs'), leggi('scripts/lib/licenze-altri.mjs'), ...testi);
}

function* percorri(cartella, estensione = null) {
  for (const f of fs.readdirSync(cartella, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(cartella, f.name);
    if (f.isDirectory()) { if (!['node_modules', 'tests', 'test', 'examples', 'benches', '.git'].includes(f.name)) yield* percorri(p, estensione); }
    else if (f.isFile() && (estensione ? f.name.endsWith(estensione) : true)) yield p;
  }
}

/** Righe di copyright scritte nei sorgenti, per i pacchetti che nella licenza non ne hanno. */
function copyrightDaiSorgenti(cartella) {
  const righe = new Set();
  for (const f of percorri(cartella, '.rs')) {
    for (const r of leggiFile(f).split('\n', 15)) {
      if (r.trimStart().startsWith('*') || r.trimStart().startsWith('//')) {
        const m = /(?:SPDX-FileCopyrightText:\s*|Copyright\s*(?:\(c\)|©|[12]\d{3})).*$/i.exec(r);
        if (m) righe.add(m[0].replace(/^SPDX-FileCopyrightText:\s*/i, 'Copyright ').trim());
      }
    }
  }
  return [...righe];
}

/** I blocchi `@license` e di copyright nei commenti di un file di codice. */
function licenzeNeiCommenti(file) {
  const blocchi = leggiFile(file).match(/\/\*\*[\s\S]*?\*\//g) ?? [];
  return [...new Set(blocchi.filter((b) => /@license|copyright/i.test(b)))].join('\n\n');
}

/** I testi di licenza di un pacchetto, comprese le licenze di ciò che contiene. */
function testiDi({ nome, cartella, licenza, autori }) {
  const file = [...percorri(cartella)].filter((f) => {
    const dentro = path.relative(cartella, f);
    return !E_CODICE.test(f) && (E_LICENZA.test(path.basename(f)) || /^licen[sc]es?\//i.test(dentro));
  });
  // (gli avvisi sui soli file di prova di un pacchetto non riguardano ciò che si distribuisce)
  let testi = file.map((f) => leggiFile(f).trim()).filter((x) => x && !/^These test files/.test(x));
  // "MIT OR Apache-2.0": si sceglie MIT. "Apache-2.0 OR GPL-2.0": mai la GPL.
  const scelta = /\bOR\b|\//.test(licenza) && !/\bAND\b/.test(licenza);
  if (scelta) {
    const conMit = testi.some((x) => /Permission is hereby granted, free of charge/.test(x));
    testi = testi.filter((x) => !GPL.test(x) && !(conMit && /\bMIT\b/.test(licenza) && APACHE.test(x)));
  }
  if (COMMENTI[nome]) testi.push(licenzeNeiCommenti(path.join(cartella, COMMENTI[nome])));
  if (testi.some((x) => HA_COPYRIGHT.test(x) && !APACHE.test(x))) return testi;

  const trovate = copyrightDaiSorgenti(cartella);
  if (trovate.length) return [trovate.join('\n'), ...testi];
  return autori ? [`Autori dichiarati dal pacchetto, che non riporta un avviso di copyright:\n${autori}`, ...testi] : testi;
}

function crateDi(piattaforma) {
  const d = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', piattaforma,
    '--manifest-path', path.join(RADICE, 'src-tauri/Cargo.toml')], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] }));
  const nodi = new Map(d.resolve.nodes.map((n) => [n.id, n]));
  const visti = new Set();
  const coda = [d.resolve.root];
  while (coda.length) {
    const id = coda.pop();
    if (visti.has(id)) continue;
    visti.add(id);
    // Le dipendenze di soli test o di sola compilazione non finiscono nel programma.
    for (const x of nodi.get(id).deps) if (x.dep_kinds.some((k) => k.kind === null)) coda.push(x.pkg);
  }
  visti.delete(d.resolve.root);
  return d.packages.filter((p) => visti.has(p.id)).map((p) => ({
    nome: p.name, versione: p.version, licenza: p.license ?? 'vedi testo', autori: p.authors.join(', '),
    link: `https://crates.io/crates/${p.name}/${p.version}`, cartella: path.dirname(p.manifest_path),
  }));
}

function npm() {
  const lock = JSON.parse(leggi('frontend/package-lock.json')).packages;
  return Object.entries(lock).filter(([k, p]) => k && !p.dev && !p.devOptional).flatMap(([k, p]) => {
    const nome = k.replace(/^.*node_modules\//, '');
    if (SOLO_NODE.test(nome)) return [];
    const cartella = path.join(RADICE, 'frontend', k);
    if (!fs.existsSync(cartella)) throw new Error(`${k} non installato: esegui npm ci in frontend/`);
    const pkg = JSON.parse(leggiFile(path.join(cartella, 'package.json')));
    return [{ nome, versione: p.version, licenza: String(p.license ?? pkg.license ?? 'vedi testo'),
      autori: typeof pkg.author === 'string' ? pkg.author : pkg.author?.name ?? '',
      link: `https://www.npmjs.com/package/${nome}/v/${p.version}`, cartella }];
  });
}

function genera() {
  const testi = [];
  const indice = new Map();
  const registra = (x) => {
    const chiave = x.replace(/\s+/g, ' ');
    if (!indice.has(chiave)) indice.set(chiave, testi.push(x) - 1);
    return indice.get(chiave);
  };

  const pacchetti = new Map([...PIATTAFORME.flatMap(crateDi), ...npm()].map((c) => [`${c.nome}@${c.versione}`, c]));
  const trovati = [...pacchetti.values()].map((c) => ({ ...c, testi: testiDi(c) }));
  const vera = (x) => !x.startsWith('Autori dichiarati') && x.length > 300;
  const standard = {
    MIT: leggi('scripts/lib/licenze/mit.txt').trim(),
    'Apache-2.0': trovati.flatMap((c) => c.testi).find((x) => APACHE.test(x) && x.includes('END OF TERMS')),
    'MPL-2.0': trovati.flatMap((c) => c.testi).find((x) => x.startsWith('Mozilla Public License Version 2.0')),
  };

  const senzaTesto = [];
  const componenti = trovati.map((c) => {
    let mie = c.testi;
    if (!mie.some(vera)) {
      const id = Object.keys(standard).find((x) => c.licenza.includes(x) && standard[x]);
      const parente = trovati.find((x) => x.nome === STESSO_PROGETTO[c.nome]);
      if (parente) mie = parente.testi;
      else if (id) mie = [...mie, standard[id]];
      else senzaTesto.push(`${c.nome} ${c.versione} (${c.licenza})`);
    }
    return { nome: c.nome, versione: c.versione, licenza: c.licenza, link: c.link, testi: [...new Set(mie.map(registra))] };
  });
  if (senzaTesto.length) throw new Error(`Licenza senza testo, da aggiungere a mano:\n  ${senzaTesto.join('\n  ')}`);

  for (const a of ALTRI) {
    const suoi = [a.nota, ...(a.file ?? []).map((f) => leggi(f).trim()), a.standard && standard[a.standard]].filter(Boolean);
    componenti.push({ nome: a.nome, versione: '', licenza: a.licenza, link: a.link, testi: suoi.map(registra) });
  }
  componenti.sort((a, b) => a.nome.localeCompare(b.nome, 'it') || a.versione.localeCompare(b.versione));
  return { ordeva: leggi('LICENSE').trim(), componenti, testi };
}

if (process.argv.includes('--verifica')) {
  const { impronta: i, controllo, ...dati } = fs.existsSync(USCITA) ? JSON.parse(leggiFile(USCITA)) : {};
  if (i !== impronta() || controllo !== hash(JSON.stringify(dati))) {
    console.error('Elenco licenze non aggiornato: esegui `node scripts/genera-licenze.mjs` e salva il risultato.');
    process.exit(1);
  }
  console.log('Elenco licenze aggiornato.');
} else {
  const dati = genera();
  fs.writeFileSync(USCITA, JSON.stringify({ impronta: impronta(), controllo: hash(JSON.stringify(dati)), ...dati }));
  console.log(`${dati.componenti.length} componenti, ${dati.testi.length} testi, ${Math.round(fs.statSync(USCITA).size / 1024)} KB`);
}
