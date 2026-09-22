#!/usr/bin/env python3
"""Elenca i componenti aperti con `dialog.open()` che NON usano l'intestazione
condivisa `.dialog-hero`. Usato da ui-guard.sh.

Serve perché cercare `mat-dialog-title` non basta: una finestra può avere
un'intestazione fatta a mano senza quella direttiva, e sfuggire al controllo —
è successo col cheat-sheet delle scorciatoie. Qui si parte dall'altro capo:
chi viene aperto come dialog deve avere il blocco condiviso.

Le eccezioni sono dichiarate qui sotto, con il motivo: schede di sola lettura
con un'intestazione loro, non finestre di lavoro.
"""
import os
import re
import sys

ECCEZIONI = {
    'DocInfoDialogComponent': 'scheda documento in sola lettura, con fascia propria',
    'SchedaClienteDialogComponent': 'scheda cliente con avatar e riepilogo',
}


def main(radice: str) -> int:
    aperti = set()
    for root, _, files in os.walk(radice):
        for f in files:
            if f.endswith('.ts'):
                testo = open(os.path.join(root, f), encoding='utf-8').read()
                aperti |= set(re.findall(r'dialog\.open\(\s*([A-Za-z0-9_]+)', testo))

    mancanti = []
    for root, _, files in os.walk(radice):
        for f in sorted(files):
            if not f.endswith('.ts'):
                continue
            percorso = os.path.join(root, f)
            testo = open(percorso, encoding='utf-8').read()
            if 'dialog-hero' in testo:
                continue
            for nome in re.findall(r'export class ([A-Za-z0-9_]+)', testo):
                if nome in aperti and nome not in ECCEZIONI:
                    mancanti.append(f'{percorso} → {nome}')

    for riga in sorted(set(mancanti)):
        print(riga)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else 'frontend/src/app'))
