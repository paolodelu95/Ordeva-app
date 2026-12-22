/**
 * Componenti che finiscono negli installer ma che cargo e npm non elencano da soli:
 * librerie C dentro i file .wasm, codice copiato dentro altri pacchetti, pezzi aggiunti
 * da chi costruisce gli installer, dati. I testi stanno in scripts/lib/licenze/.
 */
const t = (...nomi) => nomi.map((n) => `scripts/lib/licenze/${n}.txt`);
const OCR = 'dentro il motore OCR';

export const ALTRI = [
  // tesseract-core-*.wasm: vedi i sottomoduli di github.com/naptha/tesseract.js-core
  { nome: `Leptonica (${OCR})`, licenza: 'BSD-2-Clause', link: 'http://www.leptonica.org/', file: t('leptonica') },
  { nome: `libtiff (${OCR})`, licenza: 'libtiff', link: 'https://libtiff.gitlab.io/libtiff/', file: t('libtiff') },
  { nome: `libpng (${OCR})`, licenza: 'libpng-2.0', link: 'http://www.libpng.org/', file: t('libpng') },
  { nome: `libjpeg (${OCR})`, licenza: 'IJG', link: 'https://ijg.org/', file: t('libjpeg'),
    nota: 'This software is based in part on the work of the Independent JPEG Group.' },
  { nome: `libwebp (${OCR})`, licenza: 'BSD-3-Clause', link: 'https://developers.google.com/speed/webp', file: t('libwebp', 'libwebp-patents') },
  { nome: `giflib (${OCR})`, licenza: 'MIT', link: 'https://giflib.sourceforge.net/', file: t('giflib') },
  { nome: `zlib (${OCR})`, licenza: 'Zlib', link: 'https://zlib.net/', file: t('zlib') },
  { nome: `OpenLibm (${OCR})`, licenza: 'MIT, ISC, BSD-2-Clause', link: 'https://openlibm.org/', file: t('openlibm') },
  { nome: `Emscripten, libreria di base (${OCR})`, licenza: 'MIT OR NCSA', link: 'https://emscripten.org/', file: t('emscripten') },
  // worker.min.js di tesseract.js
  { nome: `buffer (${OCR})`, licenza: 'MIT', link: 'https://github.com/feross/buffer', file: t('buffer') },
  { nome: `ieee754 (${OCR})`, licenza: 'BSD-3-Clause', link: 'https://github.com/feross/ieee754', file: t('ieee754') },
  { nome: `regenerator-runtime (${OCR})`, licenza: 'MIT', link: 'https://github.com/facebook/regenerator', file: t('regenerator') },
  { nome: `zlib.js (${OCR})`, licenza: 'MIT', link: 'https://github.com/imaya/zlib.js', file: t('zlibjs') },
  { nome: 'Tesseract, dati per la lingua italiana (tessdata)', licenza: 'Apache-2.0', link: 'https://github.com/tesseract-ocr/tessdata_fast', standard: 'Apache-2.0' },
  { nome: 'Caratteri Foxit (lettura PDF)', licenza: 'BSD-3-Clause', link: 'https://pdfium.googlesource.com/pdfium/',
    file: ['frontend/node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT'] },
  // Compilati o aggiunti da chi costruisce il programma
  { nome: 'SQLite', licenza: 'Public domain', link: 'https://www.sqlite.org/copyright.html', nota: 'The author disclaims copyright to this source code.' },
  { nome: 'Libreria standard di Rust', licenza: 'MIT OR Apache-2.0', link: 'https://www.rust-lang.org/', file: t('rust') },
  { nome: 'WebView2 Loader (Windows)', licenza: 'BSD-3-Clause', link: 'https://www.nuget.org/packages/Microsoft.Web.WebView2', file: t('webview2-loader') },
  { nome: 'NSIS (installer per Windows)', licenza: 'Zlib, bzip2, CPL-1.0', link: 'https://nsis.sourceforge.io/', file: t('nsis') },
  { nome: 'WebKitGTK, GTK, GLib e altre librerie di sistema (pacchetti AppImage e snap per Linux)', licenza: 'LGPL-2.1-or-later e altre',
    link: 'https://webkitgtk.org/', file: t('lgpl-2.1'),
    nota: 'Librerie condivise prese dai pacchetti Ubuntu 22.04, separate dal programma e sostituibili.\nSorgenti: https://packages.ubuntu.com/jammy/ e https://webkitgtk.org/releases/\nPer riceverli in altro modo: info@ordeva.it' },
  // Dati
  { nome: 'Comuni italiani e province (ISTAT)', licenza: 'CC-BY-4.0', link: 'https://www.istat.it',
    nota: 'Elenco dei codici e delle denominazioni delle unità territoriali, ISTAT. Dati rielaborati.\nLicenza: https://creativecommons.org/licenses/by/4.0/deed.it' },
  { nome: 'CAP e località (GeoNames)', licenza: 'CC-BY-4.0', link: 'https://www.geonames.org',
    nota: 'Dati GeoNames, rielaborati.\nLicenza: https://creativecommons.org/licenses/by/4.0/deed.it' },
];

/** Pacchetti pubblicati senza file di licenza: il testo sta in un pacchetto dello stesso progetto. */
export const STESSO_PROGETTO = { 'alloc-stdlib': 'alloc-no-stdlib' };

/** Pacchetti che riportano licenze di altri dentro i commenti del proprio codice. */
export const COMMENTI = { jspdf: 'dist/jspdf.es.js' };

/** Dipendenze npm facoltative che servono solo a Node e non finiscono nella build. */
export const SOLO_NODE = /^@napi-rs\//;
