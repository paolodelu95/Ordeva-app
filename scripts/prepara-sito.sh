#!/usr/bin/env bash
# Prepara in dist/sito tutto ciò che va su ordeva.it: le pagine di site/ e, sotto
# /prova, l'app con dati finti. NON pubblica nulla: vedi docs/SITO-PUBBLICO.md §2.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -d frontend/node_modules ] || (cd frontend && npm ci)
(cd frontend && npx ng build --configuration demo)

prova=frontend/dist/demo/browser
uscita=dist/sito

# Il codice è privato: niente mappe dei sorgenti sul sito.
if find "$prova" -name '*.map' | grep -q .; then
  echo "Errore: la build contiene file .map, non vanno pubblicati." >&2
  exit 1
fi
grep -q '<base href="/prova/"' "$prova/index.html" || { echo "Errore: base href diverso da /prova/." >&2; exit 1; }

rm -rf "$uscita"
mkdir -p "$uscita/prova"
cp -R site/. "$uscita/"
cp LICENSE "$uscita/licenza.txt"   # il testo completo, collegato da /termini
cp -R "$prova/." "$uscita/prova/"
find "$uscita" -name .DS_Store -delete

echo "Pronto: $uscita ($(find "$uscita" -type f | wc -l | tr -d ' ') file, $(du -sh "$uscita" | cut -f1))"
