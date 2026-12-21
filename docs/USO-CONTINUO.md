# Uso continuo — il software che si usa da solo

Un automatismo che **usa Ordeva come lo userebbe un'azienda** e controlla che i conti
tornino. Non è un test di regressione sui casi che conosciamo già: crea dati sempre
diversi e lascia che siano gli **invarianti** a dire se qualcosa non torna.

Il giro comprende: anagrafiche (clienti, fornitori, prodotti), fatture immediate con
righe assortite, pagamenti parziali e totali, note di credito, **DDT con scarico di
magazzino**, **fatturazione differita** che raggruppa più DDT in una fattura,
**ordini a fornitore**, **arrivi merce** che caricano il magazzino, **rettifiche di
giacenza** da inventario, la **chiusura di fine mese** che fattura in blocco tutti i
DDT rimasti raggruppandoli per cliente, e il ritorno su documenti già fatti per
**modificarli** o **eliminarli**.

I test mirati coprono quello a cui abbiamo pensato. Questo copre il resto.

- Lo strumento: [`scripts/uso-continuo.mjs`](../scripts/uso-continuo.mjs)
- Si lancia a mano, sul proprio computer. Il giro notturno su GitHub è stato tolto il
  22/12/2026: consumava minuti di Actions senza trovare difetti

---

## In due minuti

```bash
cd frontend && npm run build          # serve la SPA compilata
cd ../src-tauri && cargo build        # e il binario
cd ../scripts && node uso-continuo.mjs
```

```
uso continuo — seme 171618717, dati in /var/folders/.../ordeva-uso-anclsR
  ciclo 80/80 · 0 problemi
fatto: 80 cicli, 594 chiamate API, 80 fatture
nessun problema (seme 171618717)
```

| Opzione | Cosa fa |
|---|---|
| `--cicli 200` | quante giornate di lavoro simulare (default 30) |
| `--minuti 30` | va a tempo invece che a cicli |
| `--seme 12345` | ripete **identica** una sequenza già vista |
| `--visibile` | mostra il browser mentre lavora |
| `--tieni-dati` | non cancella l'archivio creato, per aprirlo dopo |

---

## Come fa a usare l'app vera

Nell'uso quotidiano Ordeva **non ha nessuna porta TCP aperta**: il Router axum è
innestato nel protocollo `ordeva://` della WebView (vedi `src-tauri/src/server.rs`).
È una scelta giusta — niente firewall, niente conflitti di porta — ma significa che
nessuno strumento esterno ha un indirizzo a cui bussare.

Per questo il binario ha una **modalità diagnostica**: con `ORDEVA_DIAG_PORT` non apre
nessuna finestra e mette lo *stesso* Router (API + interfaccia) in ascolto su
`127.0.0.1`. Da lì un browser normale usa l'applicazione vera: Rust vero, SQLite vero,
Angular vero.

```bash
DATA_DIR=/tmp/prova ORDEVA_DIAG_PORT=4400 \
  ORDEVA_SPA_DIR=$PWD/frontend/dist/frontend/browser \
  ./src-tauri/target/debug/ordeva-desktop
# → DIAGNOSTICA PRONTA http://127.0.0.1:4400
```

Due paletti, perché non possa mai toccare i dati di chi lavora:

1. **`DATA_DIR` è obbligatorio** — senza, il processo si rifiuta di partire: non può
   finire per sbaglio sull'archivio vero;
2. **ascolta solo su loopback** — nessuno dalla rete può raggiungerlo.

Non avvia heartbeat, backup automatico e scheduler: in un test servono risultati
ripetibili, non lavori che partono per conto loro.

---

## Gli invarianti (il giudice)

Un automatismo che clicca a caso trova solo i crash. Quello che trova i difetti veri
è avere delle **cose che devono essere sempre vere**, e controllarle dopo ogni azione.

| | Invariante | Perché |
|---|---|---|
| **I1** | il totale di un documento = somma delle righe (imponibile + IVA) | è il numero che il cliente paga |
| **I2** | quello che salvi è quello che rileggi | un salvataggio che perde pezzi è il difetto peggiore: silenzioso |
| **I3** | niente numeri di documento duplicati | due fatture con lo stesso numero sono un problema fiscale |
| **I4** | scadenzario: residuo = totale − pagato | è la base di "chi mi deve dei soldi" |
| **I5** | ogni fattura emessa produce un XML che il backend stesso dichiara valido | una fattura che lo SdI scarta non è emessa |
| **I6** | nessuna risposta 5xx, nessun errore JavaScript, nessuna pagina vuota | il minimo sindacale |
| **I7** | la variazione di giacenza = la somma dei movimenti registrati | il magazzino non deve perdere pezzi per strada |
| **I8** | una fattura differita contiene le righe dei suoi DDT, i DDT risultano fatturati e il documento è TD24; la chiusura di fine mese non lascia indietro nessun DDT e il totale è la somma dei DDT | fatturare due volte la stessa merce, o non fatturarla, è il danno peggiore |
| **I9** | modificare una riga cambia il totale esattamente di quanto deve, senza toccare numero e righe | i dati si rovinano in silenzio: chi salva non riguarda |
| **I10** | un documento eliminato non resta né leggibile, né nell'elenco, né nello scadenzario | gli strascichi sono la causa dei numeri che "non tornano" |
| **I11** | scrivendo i prezzi IVA inclusa il totale è quello che ti aspetti (15×65 + 10×75 ivati = 1.725,00) | lo scorporo arrotondato faceva comparire centesimi dal nulla |

Il giro nel browser (I6) apre le pagine **con i dati appena creati**, non con le
fixture dell'anteprima: è lì che saltano fuori i casi che i dati finti non hanno.

I7 non guarda il valore assoluto della giacenza (dipende da com'è nato il prodotto) ma
la **variazione**: fotografa magazzino e movimenti prima e dopo ogni azione che tocca
le quantità, e pretende che le due variazioni coincidano. Così l'invariante vale anche
per prodotti creati con una giacenza iniziale.

---

## Quando trova qualcosa

Il referto finisce in `docs/audit/uso-continuo/<data>/` con dentro:

- `problemi.json` — cosa non tornava, a quale ciclo, con i dati della richiesta;
- `backend.log` — cosa diceva il server in quel momento;
- `archivio/` — copia del database SQLite, apribile con l'app;
- e soprattutto il **seme**, per ripetere la stessa sequenza:

```bash
node scripts/uso-continuo.mjs --seme 171618717 --cicli 80
```

Se la sequenza non si ripete identica, il difetto dipende dal tempo o dall'ordine di
esecuzione — e quella è già un'informazione.

### Se crea poco, il guasto è nell'automatismo

Il referto conta anche le richieste **rifiutate dal server** (4xx). Un server che dice
di no sta facendo il suo mestiere, ma se i no sono tanti l'automatismo sta girando a
vuoto e va sistemato lui, non il software. Lo dice esplicitamente:

```
⚠ poche fatture create: l'automatismo sta girando a vuoto, controlla i 4xx qui sopra
```

---

## Cosa ha già trovato

Alla prima esecuzione utile, due difetti veri:

1. **La verifica della fattura elettronica mentiva.** Diceva "Indirizzo azienda
   incompleto (via/CAP/citta)" su *ogni* fattura, anche con la sede compilata, e
   l'utente non aveva modo di farla smettere — mentre nell'XML l'indirizzo c'era.
   Leggeva la colonna `via`, che per l'azienda si chiama `indirizzo`: era un difetto
   del vecchio backend Node, replicato nel porting "per parità". Corretto, con un test
   che blocca la query sulla colonna giusta.

2. **Un documento poteva essere salvato senza numero.** L'API accettava `numero` vuoto:
   il documento veniva salvato, l'XML poi non era valido, e tutti i documenti successivi
   si scontravano con un messaggio incomprensibile ("Il numero ␣ è già utilizzato").
   Dall'interfaccia non succedeva — il numero è sempre precompilato — ma l'API è una
   porta come le altre. Ora sette tipi di documento rifiutano il numero vuoto.

---

3. **Dei DDT fatturati insieme, uno solo risultava fatturato.** Con la fatturazione
   differita (più DDT in una fattura sola) l'elenco dei documenti di trasporto mostrava
   il numero della fattura **solo accanto al primo**: gli altri sembravano ancora da
   fatturare. Il legame sta in due posti — la colonna storica `fatture.ddt_id`, di
   quando era uno-a-uno, e la tabella `fatture_ddt` usata dalla fatturazione differita
   — e l'elenco guardava solo la prima. Nessuna doppia fatturazione (l'elenco "da
   fatturare" usa la tabella giusta), ma l'utente non vedeva dove fosse finita la
   merce. Corretto, con un test che fattura tre DDT insieme e pretende di ritrovarli
   tutti e tre collegati.

## Verificare che gli invarianti sappiano fallire

Un rilevatore rotto dice sempre che va tutto bene, ed è peggio di non averlo. Ogni
tanto — e sempre dopo aver toccato un invariante — gli si mette davanti un guasto
finto e si controlla che lo veda.

```rust
// src-tauri/src/fiscale.rs, in calcola_totali_fiscali: due centesimi di troppo
let imponibile = round2(imponibile) + 0.02; // GUASTO FINTO — da togliere
```

```bash
cargo build && node scripts/uso-continuo.mjs --cicli 3 --seme 1
#   ✗ [I1] fattura 1: totale 49379.59 ma le righe fanno 49379.57
#   ✗ [I1] fattura 2: totale 30242.25 ma le righe fanno 30242.23
```

Poi si rimette com'era e si ricontrolla che torni pulito.

**Attenzione a dove si inietta.** Il primo tentativo l'avevo messo in
`totale_righe_fattura`, che non è la funzione dietro al totale esposto dall'API:
il guasto non arrivava in superficie e sembrava che l'invariante fosse cieco. Il
totale che si legge da `GET /api/fatture/:id` nasce in `calcola_totali_fiscali`
(`fiscale.rs`), chiamata da `to_dto`. Se la prova non fallisce, prima di dare la
colpa all'invariante si controlla che il guasto sia davvero arrivato fin lì.

---

## Aggiungere un'azione o un invariante

Le azioni stanno tutte insieme nello script, sotto *"quello che farebbe una persona in
una giornata"*: sono funzioni brevi che chiamano l'API con gli stessi payload
dell'interfaccia. Per aggiungerne una (un DDT, un ordine fornitore, una rettifica di
magazzino) basta scrivere la funzione e chiamarla nel ciclo.

Gli invarianti stanno sotto *"il giudice"*. Uno nuovo è una funzione che, quando trova
qualcosa che non torna, chiama `segnala('I9', 'cosa non torna', { dettagli })`.

**Regola:** un invariante deve poter fallire solo per colpa del software. Se può
fallire perché l'automatismo non ha preparato bene i dati (l'azienda senza P.IVA, un
codice IVA senza natura), prima si sistema la preparazione — altrimenti il referto si
riempie di rumore e smette di essere creduto.

---

## Limiti, detti chiaramente

- **Non guida l'interfaccia per creare i documenti**: le azioni passano dall'API, come
  fa l'interfaccia stessa. Il giro nel browser controlla che le pagine reggano i dati
  veri, non simula la compilazione a mano dei dialog.
- **Non copre i pezzi che parlano col mondo**: invio allo SdI vero, OCR, marketplace.
- **In modalità diagnostica non girano scheduler e backup automatico**, quindi i difetti
  che vivono lì non li vede.
- **Gira su Chromium**, non sulla WebView di sistema: i difetti
  specifici di WebKit restano appannaggio dell'autotest `ORDEVA_SELFTEST` e delle prove
  a mano (vedi le differenze tra WebView nelle note di progetto).
