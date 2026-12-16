#!/usr/bin/env bash
# Presidio anti-regressione per la qualità UI/UX (§7 del workflow).
#
# Le bonifiche di Fase B si disfano da sole se nulla le protegge — è già successo:
# M2 (popup nativi) era stato dichiarato "0 ✅" e sono rientrati due volte, l'ultima
# volta 9 punti in 6 file mai coperti dal primo giro di audit.
#
# USO
#   ./scripts/ui-guard.sh          # solo i controlli bloccanti (exit 1 se falliscono)
#   ./scripts/ui-guard.sh --all    # anche i controlli informativi (mai bloccanti)
#
# Va lanciato prima di ogni release, insieme a `ng build`. Vedi
# docs/UI-UX-QUALITY-WORKFLOW.md §7 per il perché di ogni regola.

set -uo pipefail
# Percorso degli script accessori, preso PRIMA di spostarsi nella radice del repo:
# dopo il cd, `dirname $0` non punta più dove serve.
QUI="$(cd "$(dirname "$0")" && pwd)"
cd "$QUI/.."

FRONTEND=frontend/src/app
RED='\033[31m'; GREEN='\033[32m'; YELLOW='\033[33m'; DIM='\033[2m'; BOLD='\033[1m'; RESET='\033[0m'

fail=0
mostra_tutto=0
[ "${1:-}" = "--all" ] && mostra_tutto=1

echo -e "${BOLD}ui-guard — controlli anti-regressione${RESET}\n"

# ── 1. Popup di sistema nativi — BLOCCANTE (deve essere 0) ──────────────────────
# alert()/confirm()/prompt() sono fuori tema e sostituiti da ConfirmService
# (frontend/src/app/components/shared/confirm-dialog.ts): ask/alert/askTyping/prompt.
native_popups=$(grep -rEn '\bwindow\.(alert|confirm|prompt)\(' "$FRONTEND" --include='*.ts' 2>/dev/null \
  | grep -vE ':[0-9]+: *(\*|//)')
n_popups=$(echo -n "$native_popups" | grep -c . || true)
if [ "$n_popups" -gt 0 ]; then
  echo -e "${RED}✗ popup nativi (alert/confirm/prompt): $n_popups${RESET}"
  echo "$native_popups" | sed 's/^/    /'
  fail=1
else
  echo -e "${GREEN}✓ popup nativi: 0${RESET}"
fi

# ── 1-bis. Intestazione dei dialog — BLOCCANTE (deve essere 0) ─────────────────
# Tutte le finestre usano lo stesso blocco `.dialog-hero` (icona + titolo +
# sottotitolo): vedi P8 del workflow di coerenza. Il modello vecchio era
# `mat-dialog-title` con icona e colori scritti a mano nel template — sbagliati
# in tema scuro. Al 22/09/2026 sono 63 su 63; questa regola impedisce che ne
# rientri uno di nascosto.
titoli_vecchi=$(grep -rn 'mat-dialog-title' "$FRONTEND" --include='*.ts' --include='*.html' 2>/dev/null \
  | grep -v 'dialog-hero')
n_titoli=$(echo -n "$titoli_vecchi" | grep -c . || true)

# Cercare `mat-dialog-title` non basta: una finestra può avere un'intestazione fatta
# a mano senza quella direttiva e sfuggire al controllo — è successo col cheat-sheet
# delle scorciatoie. Il secondo controllo parte dall'altro capo: chi viene aperto con
# `dialog.open()` deve avere `.dialog-hero`. Eccezioni dichiarate nello script.
# Niente `2>/dev/null`: se il controllo non parte deve VEDERSI. Un presidio che
# tace quando è rotto è peggio di nessun presidio — sembra che vada tutto bene.
controllo_hero_ok=1
if ! senza_hero=$(python3 "$QUI/lib/dialoghi-senza-hero.py" "$FRONTEND"); then
  echo -e "${RED}✗ controllo intestazioni dialog non eseguito (script non avviato)${RESET}"
  fail=1
  controllo_hero_ok=0
  senza_hero=""
fi
n_senza=$(echo -n "$senza_hero" | grep -c . || true)

if [ "$n_titoli" -gt 0 ] || [ "$n_senza" -gt 0 ]; then
  if [ "$n_titoli" -gt 0 ]; then
    echo -e "${RED}✗ dialog con l'intestazione vecchia (mat-dialog-title fuori da .dialog-hero): $n_titoli${RESET}"
    echo "$titoli_vecchi" | sed 's/^/    /'
  fi
  if [ "$n_senza" -gt 0 ]; then
    echo -e "${RED}✗ dialog senza l'intestazione condivisa (.dialog-hero): $n_senza${RESET}"
    echo "$senza_hero" | sed 's/^/    /'
  fi
  fail=1
elif [ "$controllo_hero_ok" = 1 ]; then
  echo -e "${GREEN}✓ intestazione dei dialog: tutte .dialog-hero${RESET}"
fi

# ── 2. Colori esadecimali nei .scss dei componenti — BLOCCANTE (deve essere 0) ──
# Tutti i token colore vivono in frontend/src/styles.scss (chiaro + scuro).
# I .scss dei componenti usano solo variabili CSS così il tema scuro e i contrasti
# restano coerenti ovunque.
hex_scss_files=$(grep -rlEo '#[0-9a-fA-F]{3,8}\b' "$FRONTEND" --include='*.scss' 2>/dev/null || true)
hex_scss=$(echo -n "$hex_scss_files" | grep -c . || true)
if [ "$hex_scss" -gt 0 ]; then
  echo -e "${RED}✗ file .scss di componenti con colori esadecimali (usa i token di styles.scss): $hex_scss${RESET}"
  echo "$hex_scss_files" | sed 's/^/    /'
  fail=1
else
  echo -e "${GREEN}✓ token colore nei .scss dei componenti: 0 colori fissi${RESET}"
fi

# ── 2-bis. Parità chiavi i18n (it/en/fr/es/de) — BLOCCANTE ─────────────────────
# Ogni chiave presente in it.ts deve esistere in tutte le altre lingue (e viceversa),
# evitando etichette grezze o traduzioni mancanti nell'app multilingua.
if i18n_diff=$(python3 - "$FRONTEND/i18n" <<'PY'
import os, re, sys
root = sys.argv[1]
def keys(lang):
    with open(os.path.join(root, f"{lang}.ts"), encoding="utf-8") as f:
        return set(re.findall(r"^\s*'([^']+)'", f.read(), re.M))
base = keys("it")
errs = []
for lang in ("en", "fr", "es", "de"):
    cur = keys(lang)
    miss, extra = sorted(base - cur), sorted(cur - base)
    if miss:
        errs.append(f"{lang}.ts: mancano {len(miss)} chiavi ({', '.join(miss[:5])}{'…' if len(miss) > 5 else ''})")
    if extra:
        errs.append(f"{lang}.ts: {len(extra)} chiavi extra non presenti in it.ts ({', '.join(extra[:5])}{'…' if len(extra) > 5 else ''})")
if errs:
    print("\n".join(errs))
    sys.exit(1)
PY
); then
  echo -e "${GREEN}✓ parità chiavi i18n (it/en/fr/es/de): allineate${RESET}"
else
  echo -e "${RED}✗ disallineamento chiavi i18n:${RESET}"
  echo "$i18n_diff" | sed 's/^/    /'
  fail=1
fi

# ── 3. Bottoni-icona senza nome accessibile — BLOCCANTE (deve essere 0) ─────────
# Analisi multi-riga dei tag `<button ... mat-icon-button ...>`: ogni bottone
# solo-icona deve esporre almeno uno tra `aria-label`, `title` o `matTooltip`.
if icon_btns_senza_nome=$(python3 - "$FRONTEND" <<'PY'
import os, re, sys
root = sys.argv[1]
missing = []
for dp, _, fns in os.walk(root):
    for fn in sorted(fns):
        if not fn.endswith((".html", ".ts")):
            continue
        p = os.path.join(dp, fn)
        txt = open(p, encoding="utf-8").read()
        for m in re.finditer(r"<button\b[^>]*\bmat-icon-button\b[^>]*>", txt, re.S):
            tag = m.group(0)
            if not re.search(r"aria-label|matTooltip|\btitle\b", tag, re.I):
                line = txt.count("\n", 0, m.start()) + 1
                missing.append(f"{p}:{line}")
if missing:
    print("\n".join(missing))
    sys.exit(1)
PY
); then
  echo -e "${GREEN}✓ bottoni-icona: tutti etichettati (aria-label/title/matTooltip)${RESET}"
else
  n_icon=$(echo -n "$icon_btns_senza_nome" | grep -c . || true)
  echo -e "${RED}✗ bottoni-icona senza aria-label/title/matTooltip: $n_icon${RESET}"
  echo "$icon_btns_senza_nome" | sed 's/^/    /'
  fail=1
fi

# ── 4. Scritture HTTP senza ramo error: — BLOCCANTE (deve essere 0) ─────────────
# Controlla le chiamate `this.ds.*` / `this.api.*` sottoscritte con callback
# vuota `subscribe(() => ...)`, che ignorerebbero errori e rischierebbero di
# lasciare spinner/stati bloccati.
http_sub_senza_error=$(grep -rEn '\bthis\.(ds|api)\.[^;\n]*\.subscribe\(\(\) *=>' "$FRONTEND" --include='*.ts' 2>/dev/null \
  | grep -vE ':[0-9]+: *(\*|//)' || true)
n_http_sub=$(echo -n "$http_sub_senza_error" | grep -c . || true)
if [ "$n_http_sub" -gt 0 ]; then
  echo -e "${RED}✗ chiamate HTTP .subscribe(() => …) senza ramo error: $n_http_sub${RESET}"
  echo "$http_sub_senza_error" | sed 's/^/    /'
  fail=1
else
  echo -e "${GREEN}✓ chiamate HTTP .subscribe(() => …): tutte con ramo error${RESET}"
fi

echo
if [ "$fail" = 1 ]; then
  echo -e "${RED}${BOLD}ui-guard: FALLITO${RESET} — correggi i punti bloccanti sopra prima di rilasciare."
  exit 1
else
  echo -e "${GREEN}${BOLD}ui-guard: OK${RESET}$([ "$mostra_tutto" = 0 ] && echo " ${DIM}(usa --all per i controlli informativi)${RESET}")"
fi
