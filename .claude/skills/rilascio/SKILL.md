---
name: rilascio
description: Pubblica una nuova versione di Ordeva (controlli, numero di versione, tag, verifica dei pacchetti, sito). La avvia solo chi gestisce il progetto.
disable-model-invocation: true
argument-hint: "[X.Y.Z]"
---

# Rilascio di Ordeva

Versione richiesta: $ARGUMENTS (se manca, proponi la successiva all'ultimo tag e chiedi conferma).

L'invio del tag pubblica da solo la versione a chi usa l'app: non esiste un passo intermedio.
Fermati e racconta cosa succede se un controllo fallisce.

## 1. Punto di partenza

`git fetch`, poi `git status -sb`: ramo `offline-electron`, niente di sospeso, niente di nuovo sul server.
Riassumi in italiano cosa entra (`git log <ultimo tag>..HEAD --oneline`).

## 2. Numero di versione

1. Cambialo in `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`.
2. `cd src-tauri && cargo update -p ordeva-desktop --offline` (mai in pipe con `head`).
3. `git diff --stat` deve mostrare tutti e tre i file, `Cargo.lock` compreso.

## 3. Controlli

Interfaccia e motore sono indipendenti: lanciali insieme.

- `frontend/`: `npm test`, `npx tsc --noEmit -p tsconfig.app.json`, `npx ng build --configuration offline`; poi `bash scripts/ui-guard.sh`.
- `src-tauri/`: `cargo build`, `cargo clippy --locked --offline --all-targets -- -D warnings`, `cargo test --locked --offline`.
- Alla fine, con le due build pronte: `caffeinate -i node scripts/uso-continuo.mjs --cicli 50` e
  `node scripts/finestre/salva-davvero.mjs`. I `GET fatture → 404` dell'uso continuo sono previsti.
  Se manca il browser, indica il percorso con `CHROMIUM=`.

## 4. Pubblicazione

```bash
git commit -am "chore: versione X.Y.Z"
git tag -a vX.Y.Z -m "Ordeva X.Y.Z"
git push origin offline-electron vX.Y.Z
```

Il flusso `tauri-release` impiega 20–25 minuti e pubblica su `paolodelu95/Ordeva`.

- Lavoro Mac **annullato** dopo 15 minuti con "not acquired by Runner": GitHub non aveva Mac liberi.
  `gh run rerun <id> --repo paolodelu95/Ordeva-app --failed`, anche più volte. Intanto la versione resta in bozza.
- Lavoro **fallito**: leggi il registro, non rilanciare alla cieca.

## 5. Verifica

- La versione su `paolodelu95/Ordeva` non è una bozza ed è l'ultima.
- `latest.json` riporta X.Y.Z e ogni indirizzo che contiene risponde 200.

## 6. Sito e prova online

Solo dopo un sì esplicito, anche se la versione è già uscita:

```bash
./scripts/prepara-sito.sh
npx wrangler@4.176.2 pages deploy dist/sito --project-name ordeva --branch offline-electron --commit-dirty=true
```

Dopo circa mezzo minuto il nome del file `main-*.js` su `ordeva.it/prova` deve essere quello di `dist/sito/prova`.

## Alla fine

Racconta in poche righe cosa è uscito, quali controlli sono passati con i numeri veri e cosa non è stato
provato (di solito l'installazione dei pacchetti sui tre sistemi).
