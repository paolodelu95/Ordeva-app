# Workflow — Uniformare tutte le schermate (desktop)

> **Obiettivo:** che ogni schermata di Ordeva sembri fatta dalla stessa mano. Stesso
> scheletro, stessi elementi negli stessi posti, stessi colori con lo stesso significato,
> in chiaro e in scuro. Poi che siano belle da guardare e comode da usare.
>
> **Perimetro** (dal 21/12/2026): PC e tablet. Finestra PC minima **1280 px**, riferimento
> **1440 px**, verifica anche a **1920 px**; tablet a **820 px** in verticale. Il telefono è
> escluso. Controlli automatici e metodo: [`UI-REVISIONE-PC-TABLET.md`](UI-REVISIONE-PC-TABLET.md).

Complementare a [`UI-UX-QUALITY-WORKFLOW.md`](UI-UX-QUALITY-WORKFLOW.md), che lavora **per
schermata** (bug, stati, usabilità). Questo documento lavora **per pattern**: un elemento
alla volta (l'intestazione, i filtri, le tabelle…), portato allo standard **su tutte le
schermate insieme**. È l'unico modo di ottenere coerenza. Sistemando una schermata alla
volta, ognuna diventa bella a modo suo.

Valgono le regole di §0 dell'altro documento: nessun cambio di comportamento, nessuna
rinomina di campi o chiavi, commit `style(…)` separati dai `fix(…)`, verifica in chiaro
e in scuro.

---

## 1. Gli strumenti

| Strumento | Cosa fa | Quando |
|---|---|---|
| **Galleria** (`cd frontend && npm run anteprima`) | ogni schermata senza backend, dati finti deterministici, 4 stati dei dati | per guardare e per lavorare |
| **`scripts/coerenza-audit.mjs`** | apre tutte le rotte a 1280/1440/1920, in chiaro e in scuro, con dati pieni e vuoti, e apre i dialog "Nuovo…". Misura sul DOM intestazione, bottoni, tabelle, campi, card, tipografia, colori fuori token, contrasto, bersagli piccoli e overflow. Per ogni elemento ricava lo **standard** (il valore più usato) ed elenca chi devia | prima e dopo ogni passo |
| `docs/audit/coerenza/report.md` | il risultato dell'audit, versionato: il diff tra due commit mostra cosa è migliorato | a ogni passo |
| `docs/audit/coerenza/screenshot/`, `provini/` | screenshot di ogni schermata e fogli 2×2 per passarle in rassegna (non versionati) | revisione a occhio |
| `scripts/preview-smoke.mjs` | ogni rotta monta, senza errori | dopo ogni passo |
| `scripts/ui-guard.sh` | regole binarie (niente popup nativi, …), in CI | sempre |

### Vedere la grafica senza fare una release

```bash
cd frontend && npm run anteprima      # apre da solo http://localhost:4300
```

La galleria è l'app vera con le chiamate `/api/…` servite da fixture: elenco di
tutte le schermate a sinistra, e in alto i selettori **dati** (pieni, vuoti,
scritture KO, letture KO), **schermo** (1440/1280/768/375), **tema** (chiaro,
scuro) e **attesa** (per vedere gli scheletri di caricamento). Si ricarica da
sola a ogni salvataggio: si guarda una modifica di stile in un paio di secondi,
senza compilare Tauri e senza pubblicare niente.

Per aprire una singola schermata a tutto schermo:
`http://localhost:4300/scadenze-fiscali?app=1&state=full` (`state=empty|error|error-load`,
`dark=1`).

```bash
cd scripts
BASE=http://localhost:4300 node coerenza-audit.mjs          # tutto (~6 min)
BASE=http://localhost:4300 ROTTE=fatture,agenti node coerenza-audit.mjs   # solo alcune
```

> **Il DOM propone, lo screenshot dispone.** Le misure trovano i candidati, ma ogni
> deviazione va confermata guardando la schermata. Esempio: il primo giro segnalava
> contrasto 1,2:1 nello Scadenzario, ma era la misura a confondersi con lo sfondo
> semitrasparente delle righe. A video il testo si leggeva benissimo.

---

## 2. Il catalogo dei pattern (lo standard)

Ogni pattern ha una regola, i mattoni da usare e il campo dell'audit che lo misura. Dove non
c'è una decisione di gusto, lo standard è quello **già usato dalla maggioranza delle
schermate**: uniformare verso la maggioranza tocca meno file e lascia l'app riconoscibile.
Le voci marcate **(da decidere)** sono scelte di design: la raccomandazione è indicata,
ma finché non è confermata non si applicano.

### P0 — Densità e sobrietà (deciso il 21/09/2026)
Ordeva è un gestionale: si guardano centinaia di righe al giorno. L'interfaccia
"gonfia" (numeri enormi, pillole colorate su ogni cella, righe da 46 px, angoli molto
arrotondati, ombre) toglieva righe alla vista e svuotava il colore di significato.

- **Riga di tabella 34 px**, testo 13 px, intestazioni 11 px maiuscole.
- **Titolo pagina 17 px**, margini pagina 14×18, card con padding 12×14.
- **Bordi al posto delle ombre** (`--shadow-xs: none`), angoli piccoli (card 8 px,
  bottoni 6 px, etichette 4 px).
- **Il colore dice qualcosa, altrimenti non c'è.** Stati come pallino + testo; il
  riempimento tenue resta solo su annullato, rifiutato, bloccato e scaduto. Tipi e
  frequenze come testo neutro, al più con una freccia colorata.
- **Niente tinte su intere righe**: lo scaduto è una barretta a sinistra, non un
  fondo rosa su tutta la tabella.
- Dialog documento: campi bassi (densità -4), sezioni senza pannelli colorati,
  righe compatte.

### P1 — Scheletro della pagina
- `.page` › `.page-header` › contenuto in una o più `.card`.
- Pagine operative **a tutta larghezza**. Le pagine "di focus" (primo avvio di un modulo,
  zona di trascinamento file, guida) possono centrare il **contenuto**, ma l'intestazione
  resta quella standard, in alto a sinistra.
- Distanza del titolo dal bordo del contenuto: **uguale ovunque** (oggi 20×24 px nella
  maggioranza). Navigando tra le voci del menu il titolo non deve "saltare".
- *Audit:* `Intestazione: usa .page-header`, `Titolo: posizione`, `Contenuto in .card`.

### P2 — Intestazione
- Titolo con `.page-title`, in **maiuscolo solo all'iniziale** ("Note di credito", non
  "Note di Credito"). **Stesse parole della voce di menu**, al più rese esplicite quando il
  menu si appoggia al gruppo ("Ricorrenti" sotto Vendite → "Fatture ricorrenti";
  "Emesse (SDI)" → "Fatture emesse (SDI)"). Mai un nome diverso.
- Intestazione allineata in alto (`align-items: flex-start`), titolo alto quanto i
  bottoni: così non si sposta secondo i controlli che ha accanto.
- Descrizione facoltativa in `.page-sub`, **sotto** il titolo, una riga, dentro
  `.page-heading` (classi globali in `styles.scss`). Le spiegazioni lunghe vanno in un aiuto
  contestuale, non in un paragrafo fisso sopra la lista.
- Azioni in `.header-actions`: **una sola** azione piena (`mat-flat-button color=primary`),
  le altre a contorno (`mat-stroked-button`).
- **Ordine delle azioni (deciso il 18/09/2026):** *azione piena per prima, a sinistra del
  gruppo*, come nelle 12 schermate più usate (Fatture, Clienti, Prodotti…).
- "Aggiorna": sempre `mat-icon-button` con `refresh` e tooltip, ultimo del gruppo.
- *Audit:* `Titolo: classe .page-title`, `Azione primaria`.

### P3 — Filtri e ricerca (deciso il 18/09/2026: tutto dentro la card)
Lo schema di Fatture elettroniche e Rubrica, esteso a tutte le liste:
- **una riga di filtri dentro la card**, in alto, sopra la tabella: prima la ricerca
  testuale (campo riquadrato, si allarga), poi le tendine (Anno, Mese, Cliente, Stato…),
  riquadrate e della stessa altezza;
- i filtri rapidi (chip o bottoni a interruttore: "Da pagare", "Scaduti"…) nella stessa
  riga, a destra; se non ci stanno, in una seconda riga subito sotto, sempre dentro la card;
- sopra la card restano solo intestazione e, se ci sono, i riquadri KPI;
- la riga si scrive `<div class="filter-bar">` come **primo figlio della card**: lo stile
  (altezza 40 px, riquadro, larghezze, allineamento a destra con `.filtri-destra`) arriva
  tutto da `styles.scss`, qualunque sia il controllo (campo Material, `mat-select` nuda,
  data nativa, bottone, gruppo a interruttore). La ricerca ha la classe `.search-field`.
- **Eccezioni** (non sono filtri di una lista, restano dove sono): i moduli di
  Impostazioni, Riconciliazione, Vendita al banco e Compliance; l'anno di Andamento e la
  vista dell'Agenda, che comandano tutta la pagina e stanno nell'intestazione; la ricerca
  della guida in Aiuto. Se una schermata ha due viste con due card (Pagamenti), la riga
  filtri si scrive una volta in un `ng-template` e si richiama in entrambe.

### P4 — Tabelle
- **Stesso aspetto per tutte**, a tutta larghezza della card: lo dà `styles.scss`
  (`.card table:not(.mat-mdc-table)` replica font, altezze e bordi di `mat-table`).
- `mat-table` resta lo standard per le liste vere; le 8 tabelle HTML semplici
  (Agenti, Listini, Storico, Compliance, Marketplace, Autofatture, Vendita al banco,
  Magazzino) **si convertono quando servono ordinamento o paginazione**, non per il solo
  aspetto: la riscrittura rischierebbe di rompere comportamenti che oggi funzionano.
- Le colonne corte che non devono andare a capo prendono `.col-stretta`.
- Intestazioni colonna 11 px / 600 / maiuscolo. Altezza riga unica (standard 46 px).
- **Importi allineati a destra** con cifre tabulari. Date nel formato `dd/MM/yyyy`.
- Una colonna non va a capo per mancanza di spazio se accanto ce n'è una con spazio in
  avanzo: larghezze minime alle colonne corte (metodo, conto, documento).
- *Audit:* tutte le voci `Tabella:`, colonna "Importi non a destra".

### P5 — Azioni di riga
- Menu **⋮** (`mat-icon-button` + `mat-menu`) in ultima colonna, con nome accessibile che
  dice la riga ("Azioni per Rossi S.r.l.").
- Al massimo **una** azione rapida visibile accanto al ⋮ quando è l'operazione della
  schermata (es. "segna pagato" nello Scadenzario), come `mat-icon-button` con tooltip.
  Mai bottoni pieni ripetuti su ogni riga.
- Niente matita e cestino affiancati su ogni riga.

### P6 — Stati e colori con significato
- Stati come pillola (stessa classe ovunque): colore di sfondo tenue più testo del colore
  semantico (`--success-soft`/`--success-on`, …).
- **Colore = significato, uguale ovunque:** entrate e ricavi verdi, uscite e costi rossi,
  scaduto rosso, in scadenza ambra. Mai il verde per un'uscita.
- Solo token (`var(--…)`): niente esadecimali, niente palette arcobaleno.
- *Audit:* sezione "Colori fuori dai token", per tema.

### P7 — Riquadri KPI (deciso il 20/09/2026: barretta colorata)
- `.kpi-grid` › `.kpi-card` con, in quest'ordine: `.kpi-accent` (barretta del significato),
  `.kpi-label` (piccola, maiuscola), `.kpi-value` (grande).
- La barretta è **l'unica decorazione**: niente icone, niente tinte di sfondo. Classi:
  `is-entrata` (verde), `is-uscita` (rosso), `is-attesa` (ambra), `is-info` (blu); senza
  classe resta neutra.
- Il colore del valore si mette solo se ha un significato (`.euro` / `.euro-neg`).

### P8 — Dialog
- Intestazione **hero** (`.dialog-hero`: icona, titolo, sottotitolo), già usata da 12
  dialog su 18.
- Sezioni del modulo con titolo e icona, come in "Nuovo cliente".
- Azioni in basso a destra: `Annulla` (testo), poi **una** azione piena, ultima. Azioni
  secondarie ("Salva e stampa") a contorno, prima di quella piena.
- *Audit:* `Dialog: schema intestazione`, `bottone principale per ultimo`.

### P9 — Stati vuoti, caricamento, errore
- Lista vuota → `app-empty-state` con cosa fare ("Nessuna fattura. Crea la prima");
  `compact` per le sotto-liste dentro una card o una scheda.
- Caricamento → `app-loading-skeleton`.
- **Lettura fallita ≠ elenco vuoto**: `app-empty-state error` con "Dati non caricati",
  altrimenti l'utente legge "Ancora nessun dato" e crede di aver perso l'archivio.
- Pagina che parte vuota (es. Report tabellari) → spiega cosa scegliere, non uno spazio bianco.
- **Eccezioni**: Compliance (riepiloghi con righe "nessuna vendita" dentro tabelle di
  dettaglio) e Vendita al banco (l'editor della vendita, non una lista).

### P10 — Tipografia, icone, bottoni
- Font Inter; monospace solo per codici (IBAN, XML, chiavi).
- Scala di testo corta: 11 (etichette maiuscole), 12, 13 (corpo tabelle), 14 (corpo),
  16, 19/24 (titoli). Niente 11,5 / 12,5 / 13,5 px.
- Icone 16 / 18 / 20 / 24 px.
- Una combinazione di altezza e raggio per variante di bottone (più una compatta).

### P11 — Tema scuro
- Ogni superficie da token: nessun bianco o giallo cablato (vedi Agenda).
- Contrasto ≥ 4,5:1 per il testo, anche sul bottone principale e sui testi rossi e ambra.

---

## 3. Fotografia di partenza (18 settembre 2026)

Misurata con `coerenza-audit.mjs` su 42 rotte (38 nel perimetro) e confermata guardando
gli screenshot. Il dettaglio completo è in [`audit/coerenza/report.md`](audit/coerenza/report.md).

**Cosa è già coerente.** Le sei liste documento (Fatture, DDT, Note di credito, Ordini,
Preventivi, Acquisti) sono quasi identiche tra loro, ed è il modello da cui partire.
Font unico, campi Material tutti "outline", raggio dei dialog uniforme, azioni dei dialog
sempre in basso a destra.

**Cosa non lo è.**

| ID | Pattern | Difetto | Dove | Gravità |
|---|---|---|---|---|
| C1 ✅ | P11 | Celle del calendario **bianche e gialle** in tema scuro (giorni fuori mese, oggi) | Agenda | alta |
| C2 ✅ | P11 | Bottone principale in tema scuro: testo bianco su verde acqua, **contrasto 3,1:1** | tutte le liste | alta |
| C3 ✅ | P11 | Testo rosso scuro su fondo scuro poco leggibile: banner "fatture da sistemare", motivi di scarto SDI, date scadute | Fatture elettroniche, SDI ricevute, Scadenzario | alta |
| C4 ✅ | P6 | Importi in **uscita verdi** come le entrate | Scadenzario | alta |
| C5 ✅ | P3 | Filtri in 4 schemi diversi (tendine fuori dalla card, campi riquadrati dentro, bottoni a interruttore nell'intestazione, tab) | Fatture elettroniche, SDI ricevute, Rubrica, Pagamenti, Scadenzario, Magazzino… | media |
| C6 ✅ | P5 | Azioni di riga: matita e cestino invece di ⋮; un bottone pieno "Registra" ripetuto su ogni riga | Agenti, Rubrica, SDI ricevute | media |
| C7 ✅ | P7 | Tre stili di riquadri KPI; in Pagamenti gli importi cambiano allineamento nella stessa fila | Dashboard, Scadenzario, Pagamenti, Report, Compliance, Prima nota | media |
| C8 ✅ | P8 | Due schemi di dialog: hero (12) e titolo Material semplice (6) | Pagamenti, Magazzino, Arrivi merce, Listini, Agenda, Rubrica | media |
| C9 ✅ | P8 | **Due** bottoni pieni nello stesso dialog | Arrivi merce ("Salva in attesa", "Conferma ricezione") | media |
| C10 | P1 | Layout a colonna stretta centrata con molto spazio vuoto | Scadenze fiscali, Marketplace | media |
| C11 ✅ | P4 | Tabelle che non riempiono la card | Agenti, Storico, Marketplace | media |
| C12 ✅ | P4 | Colonne che vanno a capo per mancanza di spazio ("Bonifico 30 / gg", "Fatt. / 2026/0200"); 105 importi non allineati a destra | Pagamenti | media |
| C13 ✅ | P1 | Titolo a distanze diverse dal bordo (16, 21, 24, 26, 29 px): la pagina "salta" | 19 schermate su 38 | bassa |
| C14 ✅ | P2 | Ordine delle azioni nell'intestazione invertito (azione piena ultima invece che prima) | Listini, Prima nota, SDI ricevute, Magazzino, Autofatture | bassa |
| C15 ✅ | P2 | Maiuscole nei titoli ("Note di Credito", "Arrivi Merce", "Fatturazione Ricorrente") | 3 schermate | bassa |
| C16 ✅ | P2 | "Aggiorna" a volte icona, a volte bottone con testo | Storico, Report vs Scadenzario, Fatture elettroniche | bassa |
| C17 ✅ | P2 | Descrizione della pagina in 4 posizioni diverse (sotto, a destra, paragrafo lungo, assente) | Listini, Archivi, Report tabellari, Autofatture, Marketplace | bassa |
| C18 ✅ | P6 | Dashboard: chip di avviso e icone KPI in sei colori diversi, senza significato | Dashboard | bassa |
| C19 ✅ | P9 | Report tabellari parte da una pagina bianca con una sola tendina | Report tabellari | bassa |
| C20 ✅ | P4 | Contatti grigio chiaro su bianco, contrasto 2,6:1 | Agenti | media |
| C21 ✅ | P10 | 25 dimensioni di testo e 13 di icone in uso | ovunque | bassa |
| C22 ✅ | — | Falso allarme, verificato: il campo data nativo segue la **lingua dell'interfaccia** del motore, non della pagina. Con WebKit (macOS) e Chromium avviato in italiano mostra `21/09/2026`; l'anteprima mostrava `mm/dd/yyyy` solo perché il browser di test parte in inglese. Per controllare le date nella galleria: avviare il browser con lingua italiana | — | risolto |
| C23 ✅ | — | Pagine del vecchio sito SaaS (FAQ con prezzi e "14 giorni di prova", Termini, Privacy e Cookie con segnaposto `[DA COMPILARE]`) raggiungibili per indirizzo | /faq, /termini, /privacy, /cookie | decisione: rimuovere dall'edizione desktop |
| C24 ✅ | P9 | Con le letture che falliscono, Storico e Portachiavi mostrano quasi nulla (smoke test "letture KO", già presente prima dell'onda 1) | Storico, Portachiavi | media |
| C25 ✅ | P2 | Descrizione di Listini lunga tre righe: va accorciata a una, il resto in un aiuto contestuale | Listini | bassa |
| C26 | P4 | Altezza riga diversa per contenuto su due righe (Ricorrenti 53 px) o padding proprio (Dashboard e Magazzino 44 px) | 3 schermate | bassa |
| C27 ✅ | — | Galleria: in Prima nota mancano i dati finti, i KPI restano vuoti e la lista pure — la schermata non si può giudicare | anteprima | media |
| C28 | P8 | Dialog secondari portati all'intestazione hero: restano **16** titoli su 48 (quelli con titolo su più righe o dentro strutture particolari), che hanno comunque titolo e separatore uguali all'hero | 16 dialog | bassa |
| C29 ✅ | P7 | I valori KPI con `.euro` finivano a destra mentre l'etichetta stava a sinistra (la classe serve alle celle di tabella) | tutti i KPI | media |

---

## 4. Il ciclo, un pattern alla volta

Per ogni pattern del catalogo, in quest'ordine:

1. **Misura.** `coerenza-audit.mjs` e lettura della riga del pattern nel report: chi
   devia e di quanto.
2. **Guarda.** Apri i provini (`docs/audit/coerenza/provini/`) delle schermate che
   deviano, in chiaro e in scuro. Scarta i falsi positivi e annota quelli veri.
3. **Mattone condiviso.** Se lo standard non ha già una classe globale o un componente
   (es. P7 KPI), crealo **prima**, in `styles.scss` o `components/shared/`. Uniformare
   copiando CSS in ogni schermata rende coerente oggi e incoerente domani.
4. **Applica** a tutte le schermate che deviano. Un commit `style(<pattern>): …` per
   pattern, o per gruppo di schermate se il diff è grande.
5. **Verifica.**
   - l'audit ridà adesione piena sul pattern, oppure spiega perché no (eccezione motivata);
   - provini "dopo" a confronto con "prima", in chiaro **e** in scuro;
   - `preview-smoke.mjs` verde in tutti gli stati;
   - le funzioni della schermata sono invariate (inventario §0.2 dell'altro documento).
6. **Registra.** `report.md` aggiornato nel commit; qui la voce C… spuntata.

### Ordine consigliato

| Onda | Pattern | Perché prima |
|---|---|---|
| 1 ✅ | **P11 + P6**: C1, C2, C3, C4, C20 (+ C23) | difetti che si vedono subito e fanno sembrare l'app rotta; pochi file. **Fatta il 18/09/2026:** contrasto scuro a zero su tutte le schermate toccate |
| 2 ✅ | **P1 + P2**: C13, C14, C15, C16, C17 | l'intestazione è la prima cosa che si vede in ogni schermata: uniformarla dà subito l'impressione di un'app sola. **Fatta il 19/09/2026:** intestazione standard 38/38 (era 33), titolo nella stessa posizione 38/38 (era 19), raggio card 35/35 |
| 3 ✅ | **P3**: C5 | il pattern più visibile dopo l'intestazione. **Fatta il 20/09/2026** su 17 liste: filtri e ricerca dentro la card, 40 px, niente sbordamenti a 1280 px |
| 4 ✅ | **P4 + P5**: C6, C11, C12 | tabelle e azioni di riga: dove si passa il tempo. **Fatta il 20/09/2026:** intestazioni colonna 25/25, font celle 24/24, altezza riga 21/24 (le tre restanti dipendono dal contenuto), importi di Pagamenti a destra |
| 5 ✅ | **P7**: C7, C18 | serve un componente KPI unico. **Fatta il 20/09/2026:** barretta in tutti i KPI di 6 schermate, via icone e tinte della Dashboard, chip di avviso da 6 colori a 4 semantici |
| 6 ✅ | **P8**: C8, C9 | sei dialog da portare allo schema hero. **Fatta il 20/09/2026:** i 18 dialog principali hanno tutti intestazione hero e una sola azione piena, per ultima |
| 7 ✅ | **P1 layout, P9, P10**: C10, C19, C21, C24 | rifiniture. **Fatta il 20/09/2026:** stati vuoti 23/25 (le 2 restanti sono eccezioni motivate), scala tipografica senza misure a mezzo pixel, Report tabellari non parte più da una pagina bianca, letture fallite distinte dagli elenchi vuoti |

### Oltre le misure: la revisione a occhio

L'audit dice se due schermate sono uguali, non se sono belle. Alla fine di ogni onda si
passano i provini di **tutte** le schermate chiedendosi:

- **Gerarchia:** in un secondo si capisce qual è la cosa principale della pagina e qual è
  l'azione da fare?
- **Densità:** né troppo vuota (colonne strette in mezzo al bianco) né affollata (dieci
  colori, venti bottoni)?
- **Allineamenti:** i bordi sinistri di titolo, filtri, card e tabella cadono sulla stessa
  linea?
- **Colore:** ogni colore significa qualcosa? Tolto il colore, si capisce lo stesso?
- **Scuro:** la stessa pagina in scuro è altrettanto leggibile, senza macchie chiare?
- **1280 px:** tutto sta nella finestra più piccola, senza tagli e senza colonne a capo?

---

## 4-ter. Passata del 22 settembre 2026

Dopo il giro sulle liste, tre punti rimasti indietro:

- **Fatture elettroniche (SdI emesse e ricevute)**: erano elenchi costruiti a mano
  con griglie CSS, righe da 65-100 px. Ora tabelle da 34 px come Fatture; stati a
  punto + testo, fondo pieno solo su scartata/rifiutata/mancata consegna.
- **Dashboard**: titoli dei widget da 15 a 13 px (a 15 competevano col titolo della
  pagina), righe di Agenda e Da fare da riquadri grigi a righe con filetto, niente
  più colori esadecimali scritti a mano nel template, riga "sotto soglia" senza
  fondo rosa (resta la barretta).
- **Dialog**: `subscriptSizing: 'dynamic'` come default dell'app. Col default
  `fixed` ogni campo si portava dietro 20 px vuoti per l'eventuale hint: in "Nuovo
  cliente" (18 campi) erano ~360 px di aria. Campi da ~62 px a ~40. Sottotitolo
  aggiunto ai sette dialog che ne erano senza (P8 vuole icona + titolo +
  sottotitolo).

**Le righe a 41 px: risolte.** Non era la regola di altezza (applicata e giusta),
né la checkbox, né uno zoom: in Prodotti, Arrivi merce e Ricorrenti una colonna di
testo libero (descrizione, ragione sociale) andava **a capo**, e due righe da 20 px
fanno 41. Con `nowrap` la riga tornava esatta a 34: da qui la classe condivisa
`.cella-lunga` (una riga sola, i puntini, il testo intero nel `title`). Listini era
un caso a parte: `padding: 6px 8px` sulle celle, cioè 34 + 6 + 6 = 46; sotto
`html.density-compact` il padding verticale va a zero.

Risultato: **altezza riga 34 su 28 tabelle su 28**, intestazioni idem.

### Dialog: il conto vero (22/09, secondo giro)

L'audit diceva 19/19 perché apre solo i dialog "Nuovo…" raggiungibili dal
bottone primario. Contandoli nel codice sono **46 intestazioni**, e 14 usavano
ancora `mat-dialog-title` con icona colorata a mano, titolo da 16-18 px e
colori esadecimali nel template (conferma, email, info, copia righe, selettore
prodotto, scanner scontrino, registra acquisto, carico a magazzino, import
listino, scadenzario, bug report, fatture insolute, prefisso numerazione,
sincronizza calendario).

Fatto:
- tutte portate a `.dialog-hero` (icona + titolo 14 px + sottotitolo);
- l'icona del blocco non è più un quadretto con gradiente e alone azzurro ma un
  quadretto piatto col colore tenue del tema, con le varianti `is-danger`,
  `is-warning`, `is-info`;
- quando l'intestazione è anche `mat-dialog-title`, Material rimetteva
  `display: block` e uno pseudo-elemento alto 40 px: la regola condivisa ora li
  neutralizza (l'icona finiva sopra il testo);
- 33 sottotitoli nuovi nelle cinque lingue, così nessuna finestra resta col solo
  titolo — tranne le conferme, dove il messaggio È il contenuto;
- "Annulla" è sempre un bottone di testo, l'azione piena sempre ultima.

Non convertito di proposito: il dialog utenti di Impostazioni (residuo della
vecchia edizione SaaS, vedi decisione C23) e `doc-info-dialog`, che non è una
finestra di lavoro ma una scheda di sola lettura con una fascia sua.

---

## 4-bis. Dove siamo (21 settembre 2026)

Tutte e sette le onde sono chiuse. Misure dell'audit, su 38 schermate nel perimetro:

| Elemento | Prima | Dopo |
|---|---|---|
| Intestazione `.page-header` | 33/38 | **38/38** |
| Titolo nella stessa posizione | 19/38 | **38/38** |
| Azione primaria uguale | 21/22 | **25/25** |
| Raggio delle card | 31/35 | **35/35** |
| Intestazioni di colonna | 18/25 | **25/25** |
| Font delle celle | 22/24 | **25/25** |
| Altezza di riga | 10/24 | **22/25** |
| Stato vuoto nelle liste | 20/25 | **23/25** (2 eccezioni motivate) |
| Dialog: schema intestazione | 12/18 | **18/18** |
| Dialog: una sola azione piena, ultima | 17/18 | **18/18** |
| Contrasto sotto soglia in tema scuro | 251 | **47** |
| Righe visibili in una lista a 1440 px (Fatture) | 13 | **20** |
| Altezza di riga | 46 px | **34 px** |

Restano aperti, tutti di bassa gravità: 8 tabelle HTML da convertire a `mat-table`
quando serviranno ordinamento o paginazione (P4), 16 titoli di dialog con testo su più
righe (C28) e tre altezze di riga legate al contenuto (C26).

---

## 5. Presidio

Uniformare non basta: senza un presidio ogni schermata nuova riparte da zero.

- **Ogni schermata nuova** nasce copiando lo scheletro di Fatture (lista) o di "Nuovo
  cliente" (dialog), non da zero.
- Prima di ogni release: `coerenza-audit.mjs` e confronto di `report.md` con la versione
  precedente. **Un'adesione che scende è una regressione.**
- Quando un pattern arriva al 100%, la sua regola passa in `ui-guard.sh` se è verificabile
  sul codice (es. "nessun `mat-dialog-title` fuori da `.dialog-hero`", "nessun esadecimale
  negli SCSS dei componenti").
- **Fatto il 22/09/2026:** l'intestazione dei dialog è al 100% (63 su 63) ed è passata in
  `ui-guard.sh` come controllo bloccante — gira in CI prima di ogni release, quindi una
  finestra con l'intestazione vecchia non arriva a essere pubblicata.

---

## 6. Decisioni

Prese il 18/09/2026:
1. **P2 — ordine delle azioni:** azione piena per prima, a sinistra del gruppo.
2. **P3 — filtri:** tutto dentro la card (ricerca, tendine, filtri rapidi).
3. **C23 — pagine del vecchio sito SaaS:** rimosse dall'edizione desktop.

Aperta:
4. **C22 — formato data nei campi nativi.** Da verificare sull'app installata prima di decidere.
