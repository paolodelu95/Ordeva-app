# Revisione UI/UX — PC e tablet

> **Obiettivo:** ogni pagina e ogni finestra di Ordeva deve essere leggibile, coerente e
> funzionante su PC e tablet, con l'aspetto di un gestionale aziendale.
>
> **Perimetro** (dal 21/12/2026): PC da 1280 a 1440 px e oltre, tablet in orizzontale e in
> verticale (820 px). **Il telefono è escluso.**

Le regole di stile sono in [`UI-COERENZA-WORKFLOW.md`](UI-COERENZA-WORKFLOW.md). Qui c'è il
**metodo**: come si controlla tutto, ogni volta, senza affidarsi alla memoria.

## Il giro

1. **Fotografa e misura.** Avvia l'anteprima con dati finti e lo strumento:

   ```bash
   cd frontend && npx ng serve --configuration preview --port 4300
   ```

   ```bash
   cd scripts && VISTE=pc,tablet-v,finestra,finestra-tablet node revisione-ui.mjs
   ```

   Il risultato è in `scripts/audit-output/revisione/`: `problemi.md` e una foto per pagina.
2. **Guarda le foto.** Lo strumento trova ciò che si misura, non ciò che è brutto o confuso.
3. **Correggi il motivo comune**, non la singola pagina: se un difetto è in cinque liste, va
   sistemato in `styles.scss` o nel componente condiviso.
4. **Prova l'app vera** su una *copia* dei dati (`banco_di_prova` in `src-tauri/src/server.rs`):
   crea, salva, riapri, stampa, elimina.
5. **Ripeti** finché restano solo voci accettate (vedi in fondo).

## Viste

| Vista | Cosa mostra |
|---|---|
| `pc`, `pc-min` | 1440 e 1280 px, elenchi pieni |
| `pc-scuro` | tema scuro |
| `tablet-o`, `tablet-v` | tablet orizzontale e verticale, a tocco |
| `finestra`, `finestra-tablet` | la finestra "Nuovo…" di ogni pagina |
| `vuoto` | archivio appena creato |
| `errore` | la lettura dei dati fallisce |

## Cosa misura

- **Grave:** testo tagliato o fuori schermo, tasto coperto, contrasto sotto 3:1, chiavi di
  traduzione a vista, errori nella console, **lettura fallita mostrata come "vuoto"**.
- **Medio:** contrasto sotto 4,5:1, titolo di colonna non sopra i suoi numeri, bottone senza
  nome, etichetta coi puntini, tasto sotto i 36 px su tablet, elenco che scorre di lato su PC.
- **Nota:** scorrimento laterale su tablet.

## Regole nate da questa revisione

- **Lettura fallita ≠ elenco vuoto.** `<app-empty-state [letturaKo]="caricamentoKo" …>` mostra
  "Dati non caricati" con *Riprova* al posto dell'invito a creare il primo elemento. I totali
  della stessa lettura non mostrano `0,00 €`: spariscono, o diventano `—`.
- **Non si salva ciò che non si è letto.** La Lavagna salva l'intera bacheca: se la lettura è
  fallita, il salvataggio è bloccato, altrimenti cancellerebbe i post-it esistenti.
- **I dati aziendali si salvano solo da `save()`** in Impostazioni: il PUT riscrive ogni colonna.
  "Test SMTP" ne aveva uno suo, incompleto, che azzerava prefissi di numerazione e grafica.
- **Esc e clic fuori chiedono conferma** se nella finestra si è scritto qualcosa
  (`chiusura-protetta.service.ts`, un punto solo per tutte le finestre). "Annulla" chiude subito.
  Una finestra che salva e resta aperta chiama `salvato(dialogRef)`.
- **Tablet in verticale:** si nascondono le colonne secondarie (`hide-tablet`); nelle righe dei
  documenti i tasti restano fermi a destra se la tabella scorre.
- **Colori solo da variabili** `var(--…)`. Nei grafici si leggono con `coloreToken()`. Fanno
  eccezione i documenti stampati, dove i colori sono fissi.

## Voci accettate

- Oggetto PEC lungo coi puntini: il testo intero è nel messaggio aperto.
- La tela della Lavagna scorre: è più grande dello schermo per scelta.
- Su tablet i nomi dei clienti vanno a capo: il testo intero nel suggerimento col dito non si apre.
- Righe di Arrivi merce e menu delle Impostazioni scorrono di lato sul tablet in verticale.
- `mm/dd/yyyy` nei campi data delle foto: dipende dal browser usato per i controlli.
