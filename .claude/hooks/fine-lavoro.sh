#!/usr/bin/env bash
# A fine lavoro, se l'interfaccia è cambiata, lancia ui-guard (meno di un secondo).
# Se trova un problema lo rimanda a Claude con l'uscita 2, una volta sola per risposta.
set -uo pipefail
ingresso=$(cat)
case "$ingresso" in *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0 ;; esac
cd "$(dirname "$0")/../.." || exit 0
[ -n "$(git status --porcelain -- frontend/src 2>/dev/null)" ] || exit 0
if ! esito=$(bash scripts/ui-guard.sh 2>&1); then
  printf "ui-guard ha trovato un problema nell'interfaccia:\n%s\n" "$esito" >&2
  exit 2
fi
