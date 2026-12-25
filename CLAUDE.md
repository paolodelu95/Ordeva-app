# Ordeva

Gestionale per piccole imprese italiane: app desktop offline, interfaccia Angular 21 (`frontend/`)
e motore Rust con Tauri 2 e SQLite (`src-tauri/`). Licenza AGPL-3.0-or-later.

Rispondi sempre in italiano, con parole semplici. Anche commit e commenti nel codice sono in italiano.

## I due repository

| Repository | Contiene | Regola |
|---|---|---|
| `paolodelu95/Ordeva-app` (questo) | il codice, ramo `offline-electron` | è **pubblico**, cronologia compresa |
| `paolodelu95/Ordeva` | solo le versioni pubblicate e `latest.json` | non caricarci mai codice |

Ciò che si carica qui è subito di tutti: niente dati personali o di clienti, niente chiavi, niente
dettagli su falle non ancora corrette, niente runner GitHub sul computer di casa.
La chiave che firma gli aggiornamenti esiste **solo** tra i segreti di questo repository: non
cancellare né il repository né i segreti, e non stamparla mai.

I commit non caricati si sono già persi una volta. Prima di chiudere guarda
`git log origin/offline-electron..HEAD`: se c'è qualcosa dillo e chiedi se caricarlo.

## Dati

Prove e script girano solo su archivi usa e getta (`DATA_DIR` temporanea) o sulla build `demo`, mai
sugli archivi veri di chi usa l'app.

## Comandi

```bash
cd frontend && npm test                                    # calcoli dell'interfaccia, licenze, dati di prova
cd frontend && npx tsc --noEmit -p tsconfig.app.json
cd frontend && npx ng build --configuration offline        # oppure demo, per la prova online
bash scripts/ui-guard.sh                                   # regole dell'interfaccia e 5 lingue allineate
cd src-tauri && cargo test --locked --offline
cd src-tauri && cargo clippy --locked --offline --all-targets -- -D warnings
```

- Uso continuo sul motore vero: `node scripts/uso-continuo.mjs --cicli 50` (vedi `docs/USO-CONTINUO.md`).
- Vedere le finestre: skill `guarda-finestre`. Fare una versione: skill `rilascio`, solo se richiesta.
- `cargo update` non va mai in pipe con `head`: si interrompe prima di scrivere `Cargo.lock`.
- Non lanciare Prettier su file interi: quasi tutto il codice non lo segue e le differenze diventano illeggibili.

## Codice

- I calcoli fiscali esistono due volte e devono dare lo stesso risultato: `src-tauri/src/fiscale.rs` e
  `frontend/src/app/utils/doc-calc.ts`. Chi ne tocca uno guarda l'altro. Dopo modifiche a IVA, totali,
  numerazione, XML o scadenze usa l'agente `controllo-fiscale`.
- Ogni testo visibile passa dalle traduzioni e va aggiunto in tutte e cinque le lingue.
- Finestre di conferma con `ConfirmService`, mai `alert`/`confirm`/`prompt`.
- Dopo aver cambiato dipendenze: `node scripts/genera-licenze.mjs`. Niente librerie GPL-2.0-only o proprietarie.
- Le anteprime PDF nell'app usano WebKit e lo schema `ordeva://`: che funzionino in Chromium non basta.

## Interfaccia

Conta l'uso su PC (da 1280 px) e tablet (820 px). Regole in `docs/UI-COERENZA-WORKFLOW.md`, metodo in
`docs/UI-REVISIONE-PC-TABLET.md`.

- Una cosa sola in evidenza per schermata, il resto un gradino sotto.
- Nelle finestre di inserimento il dato principale ha la classe `.campo-principale` e riceve il cursore
  all'apertura (`utils/focus-principale.ts`). Stili comuni in `styles-schede.scss`; documenti a pagina
  intera in `styles-documento.scss`.
- Da evitare: etichette tutte maiuscole, testi uniti da "·", frecce nei link, griglie di riquadri uguali.
