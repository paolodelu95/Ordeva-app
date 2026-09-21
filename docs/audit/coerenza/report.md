# Audit di coerenza delle schermate

Generato da `scripts/coerenza-audit.mjs` il 2026-09-21 20:36 — 38 rotte, desktop 1280/1440/1920, chiaro e scuro, dati pieni e vuoti.

## Standard e deviazioni

| Elemento | Standard (più usato) | Adesione | Schermate che deviano |
|---|---|---|---|
| Intestazione: usa .page-header | `true` | 38/38 | — |
| Titolo: classe .page-title | `true` | 38/38 | — |
| Titolo: dimensione/peso | `"17px/700"` | 38/38 | — |
| Titolo: posizione nel contenuto (sx,alto) | `"18,14"` | 38/38 | — |
| Azione primaria: altezza/raggio/font | `"38px r8px 13px"` | 25/25 | — |
| Contenuto in .card | `true` | 35/38 | /portachiavi `false`, /lavagna `false`, /aiuto `false` |
| Raggio card | `"8px"` | 35/35 | — |
| Tabella: Material | `true` | 17/25 | /agenti `false`, /vendita-banco `false`, /listini `false`, /storico `false`, /compliance `false`, /marketplace `false` … (+2) |
| Tabella: intestazione colonne (font/peso/maiusc.) | `"11px/600/MAIUSC"` | 25/25 | — |
| Tabella: altezza intestazione | `34` | 22/25 | /prodotti `41`, /arrivi-merce `41`, /fatture-ricorrenti `41` |
| Tabella: altezza riga | `34` | 23/25 | /listini `46`, /fatture-ricorrenti `41` |
| Tabella: font celle | `13` | 25/25 | — |
| Campi: aspetto Material | `"outline"` | 27/27 | — |
| Font: famiglia unica | `"Inter"` | 36/38 | /sdi-passive `"Inter+monospace"`, /aiuto `"Inter+SF Mono"` |
| Liste: stato vuoto dedicato | `true` | 23/25 | /vendita-banco `false`, /compliance `false` |
| Dialog: schema intestazione | `"dialog-hero"` | 19/19 | — |
| Dialog: titolo font/peso | `"14px/700"` | 19/19 | — |
| Dialog: azioni allineate | `"flex-end"` | 19/19 | — |
| Dialog: bottone principale per ultimo | `true` | 19/19 | — |
| Dialog: raggio | `"10px"` | 19/19 | — |

## Bottoni: combinazioni per variante

Una variante coerente ha **una** combinazione (due al massimo: normale e compatta).

- **pieno** — 1 combinazioni: `38px r8px 13px/600` (33 schermate)
- **contorno** — 1 combinazioni: `38px r8px 13px/600` (24 schermate)
- **testo** — 2 combinazioni: `30px r4px 12px/600` (1 schermate) · `32px r9999px 13px/500` (1 schermate)
- **icona** — 1 combinazioni: `32px r9999px 24px/400` (28 schermate)
- **toggle** — 2 combinazioni: `40px r0px 14px/500` (1 schermate) · `30px r0px 14px/500` (1 schermate)
- **custom** — 10 combinazioni: `20px r0px 11px/600 MAIUSC` (16 schermate) · `14px r0px 11px/600 MAIUSC` (4 schermate) · `40px r0px 11px/600 MAIUSC` (2 schermate) · `32px r0px 13.3px/400` (2 schermate) · `38px r10px 16px/400` (1 schermate) · `80px r6px 12px/700` (1 schermate) · `32px r9px 14px/600` (1 schermate) · `32px r9px 14px/400` (1 schermate)

**Bottoni fuori da Material** (stile fatto a mano): 3 schermate — /fatture-elettroniche (9), /vendita-banco (5), /impostazioni (14)

## Tipografia e icone

- Dimensioni di testo in uso: 13px×3438, 12px×934, 11px×802, 14px×608, 24px×488, 16px×391, 18px×222, 15px×55, 20px×47, 17px×38, 19px×25, 10px×16, 26px×5, 18.7px×2, 44px×2, 32px×1, 56px×1, 36px×1
- Dimensioni icone in uso: 24px×486, 14px×274, 18px×214, 16px×74, 20px×36, 15px×25, 12px×25, 26px×5, 44px×2, 11px×1, 32px×1, 56px×1, 36px×1

## Colori fuori dai token

Colori calcolati che non corrispondono a nessuna variabile di `:root` (per tema).

| Tema, proprietà, colore | Occorrenze | Schermate | Esempio |
|---|---|---|---|
| chiaro sfondo rgb(239, 68, 68) | 11 | 8 | `.kpi-accent` |
| scuro sfondo rgb(239, 68, 68) | 11 | 8 | `.kpi-accent` |
| scuro testo rgb(100, 116, 139) | 18 | 5 | `.mat-icon` |
| chiaro sfondo rgb(245, 158, 11) | 5 | 4 | `.kpi-accent` |
| scuro sfondo rgb(245, 158, 11) | 5 | 4 | `.kpi-accent` |
| chiaro testo rgb(21, 128, 61) | 22 | 3 | `.mat-icon` |
| scuro testo rgb(21, 128, 61) | 22 | 3 | `.mat-icon` |
| chiaro sfondo rgb(219, 234, 254) | 21 | 2 | `span` |
| scuro sfondo rgb(219, 234, 254) | 21 | 2 | `span` |
| chiaro testo rgb(30, 64, 175) | 1 | 1 | `span` |
| chiaro sfondo rgba(239, 68, 68, 0.04) | 41 | 1 | `.mat-mdc-row` |
| scuro testo rgb(30, 64, 175) | 1 | 1 | `span` |
| scuro sfondo rgba(239, 68, 68, 0.04) | 30 | 1 | `.mat-mdc-row` |
| chiaro testo rgb(7, 89, 133) | 3 | 1 | `.chip` |
| chiaro testo rgb(15, 118, 110) | 2 | 1 | `.mat-icon` |
| chiaro testo rgb(220, 38, 38) | 3 | 1 | `.warn` |
| chiaro testo rgb(91, 33, 182) | 1 | 1 | `.chip` |
| chiaro testo rgb(153, 27, 27) | 1 | 1 | `.chip` |
| chiaro testo rgb(51, 65, 85) | 1 | 1 | `.chip` |
| chiaro sfondo rgb(238, 242, 247) | 1 | 1 | `.chip` |
| scuro testo rgb(7, 89, 133) | 3 | 1 | `.chip` |
| scuro sfondo rgb(224, 242, 254) | 3 | 1 | `.chip` |
| scuro testo rgb(15, 118, 110) | 2 | 1 | `.mat-icon` |
| scuro testo rgb(220, 38, 38) | 3 | 1 | `.warn` |
| scuro testo rgb(185, 28, 28) | 3 | 1 | `.ritardo` |
| scuro testo rgb(91, 33, 182) | 1 | 1 | `.chip` |
| scuro sfondo rgb(237, 233, 254) | 1 | 1 | `.chip` |
| scuro testo rgb(153, 27, 27) | 1 | 1 | `.chip` |
| scuro sfondo rgb(254, 226, 226) | 1 | 1 | `.chip` |
| scuro testo rgb(51, 65, 85) | 1 | 1 | `.chip` |
| scuro sfondo rgb(238, 242, 247) | 1 | 1 | `.chip` |
| chiaro testo rgb(203, 213, 225) | 25 | 1 | `span` |
| scuro bordo rgba(21, 164, 162, 0.3) | 1 | 1 | `.form-section` |
| chiaro testo rgb(245, 158, 11) | 1 | 1 | `.mat-icon` |
| scuro testo rgb(245, 158, 11) | 1 | 1 | `.mat-icon` |
| chiaro testo rgb(148, 163, 184) | 4 | 1 | `.nav-group-title` |
| chiaro sfondo rgb(230, 241, 245) | 1 | 1 | `.nav-item` |
| chiaro testo rgb(100, 116, 139) | 6 | 1 | `.section-title` |
| chiaro bordo rgb(226, 232, 240) | 1 | 1 | `div` |
| chiaro bordo rgba(0, 0, 0, 0.12) | 1 | 1 | `span` |

## Usabilità

| Schermata | Contrasto basso (chiaro / scuro) | Bersagli < 24px | Testo < 12px | Testo tagliato | Overflow 1280 | Stato vuoto | Importi non a destra |
|---|---|---|---|---|---|---|---|
| /dashboard | 11 / 0 | 0 | 42 | 0 | — | sì | — |
| /prodotti | 1 / 1 | 4 | 8 | 0 | — | sì | — |
| /clienti | 0 / 0 | 4 | 4 | 0 | — | sì | — |
| /fornitori | 0 / 0 | 4 | 4 | 0 | — | sì | — |
| /agenti | 0 / 0 | 4 | 6 | 0 | — | sì | — |
| /ddt | 0 / 0 | 5 | 32 | 0 | — | sì | — |
| /fatture | 1 / 1 | 5 | 33 | 0 | — | sì | — |
| /fatture-elettroniche | 2 / 0 | 0 | 5 | 0 | — | **no** | — |
| /note-credito | 0 / 0 | 5 | 30 | 0 | — | sì | — |
| /ordini | 0 / 0 | 5 | 30 | 0 | — | sì | — |
| /preventivi | 0 / 0 | 5 | 30 | 0 | — | sì | — |
| /acquisti | 0 / 0 | 6 | 31 | 0 | — | sì | — |
| /ordini-fornitore | 0 / 0 | 6 | 31 | 0 | — | sì | — |
| /pagamenti | 11 / 0 | 8 | 123 | 0 | — | sì | — |
| /scadenzario | 0 / 0 | 7 | 36 | 0 | — | sì | — |
| /scadenze-fiscali | 0 / 8 | 0 | 6 | 0 | — | **no** | — |
| /magazzino | 25 / 1 | 3 | 33 | 0 | — | sì | — |
| /arrivi-merce | 0 / 0 | 5 | 31 | 0 | — | sì | — |
| /vendita-banco | 0 / 1 | 0 | 9 | 0 | — | **no** | — |
| /report | 2 / 0 | 0 | 4 | 0 | — | **no** | — |
| /impostazioni | 5 / 7 | 0 | 4 | 0 | — | **no** | — |
| /archivi | 1 / 0 | 0 | 2 | 0 | — | **no** | — |
| /listini | 0 / 0 | 0 | 27 | 0 | — | sì | — |
| /prima-nota | 0 / 0 | 3 | 33 | 0 | — | sì | — |
| /fatture-ricorrenti | 0 / 0 | 4 | 29 | 0 | — | sì | — |
| /storico | 20 / 20 | 4 | 45 | 0 | — | sì | — |
| /compliance | 0 / 0 | 0 | 9 | 0 | — | **no** | — |
| /riconciliazione | 0 / 0 | 0 | 0 | 0 | — | **no** | — |
| /reports | 0 / 0 | 0 | 0 | 0 | — | sì | — |
| /marketplace | 8 / 0 | 0 | 28 | 0 | — | sì | — |
| /sdi-passive | 0 / 0 | 0 | 62 | 0 | — | **no** | — |
| /autofatture | 3 / 0 | 7 | 17 | 0 | — | sì | — |
| /ocr-fatture | 0 / 1 | 0 | 0 | 0 | — | **no** | — |
| /agenda | 0 / 7 | 0 | 20 | 0 | — | **no** | — |
| /portachiavi | 0 / 0 | 0 | 0 | 0 | — | **no** | — |
| /rubrica | 1 / 0 | 4 | 4 | 1 | — | sì | — |
| /lavagna | 0 / 0 | 0 | 0 | 0 | — | **no** | — |
| /aiuto | 0 / 0 | 0 | 10 | 0 | — | **no** | — |

### Dettaglio contrasto (primi casi)

- /dashboard: chiaro 4.5:1 "12/12", chiaro 4.5:1 "Fattura", chiaro 4.5:1 "Fattura", chiaro 4.5:1 "Fattura", chiaro 4.5:1 "Fattura" … (+6)
- /prodotti: chiaro 3.8:1 "2", scuro 3.8:1 "2"
- /fatture: chiaro 3.8:1 "74", scuro 3.8:1 "74"
- /fatture-elettroniche: chiaro 4.5:1 "schedule", chiaro 4.5:1 "0"
- /pagamenti: chiaro 4.5:1 "214,37 €", chiaro 4.5:1 "4.542,13 €", chiaro 4.5:1 "299,76 €", chiaro 4.5:1 "1.936,30 €", chiaro 4.5:1 "519,50 €" … (+6)
- /scadenze-fiscali: scuro 3.2:1 "account_balance", scuro 3.7:1 "scaduta", scuro 3.2:1 "account_balance", scuro 2.7:1 "warning_amber", scuro 2.7:1 "In ritardo di 118 giorni: il v" … (+3)
- /magazzino: chiaro 1.5:1 "—", chiaro 1.4:1 "—", chiaro 1.5:1 "—", chiaro 1.4:1 "—", chiaro 1.5:1 "—" … (+21)
- /vendita-banco: scuro 3.5:1 "expand_more"
- /report: chiaro 2.5:1 "star", chiaro 2.1:1 "calendar_month"
- /impostazioni: chiaro 2.4:1 "AZIENDA", chiaro 4.5:1 "business", chiaro 2.4:1 "DOCUMENTI", chiaro 2.4:1 "ANAGRAFICHE", chiaro 2.4:1 "SISTEMA" … (+7)
- /archivi: chiaro 4.5:1 "in uso"
- /storico: chiaro 4.2:1 "Update", chiaro 4.2:1 "Update", chiaro 4.2:1 "Update", chiaro 4.2:1 "Update", chiaro 4.2:1 "Update" … (+35)
- /marketplace: chiaro 4.5:1 "eBay", chiaro 4.5:1 "eBay", chiaro 4.5:1 "eBay", chiaro 4.5:1 "eBay", chiaro 4.5:1 "eBay" … (+3)
- /autofatture: chiaro 4.5:1 "TD18", chiaro 4.5:1 "TD17", chiaro 4.5:1 "TD19"
- /ocr-fatture: scuro 3.7:1 "PDF, foto o scansioni · max 20"
- /agenda: scuro 3.4:1 "09:30 Sopralluogo cantiere via", scuro 3:1 "Incasso fattura 2026/0188", scuro 3.4:1 "14:00 Consegna materiale Bianc", scuro 3.4:1 "11:00 Riunione fornitori", scuro 2:1 "Canone noleggio muletto" … (+2)
- /rubrica: chiaro 4.5:1 "Commerciale"

### Dettaglio bersagli piccoli e testo tagliato

- /prodotti: "CODICE" 73×20, "DESCRIZIONE" 489×20, "CATEGORIA" 82×20, "QTÀ" 40×20
- /clienti: "RAGIONE SOCIALE" 529×20, "P. IVA" 156×20, "TELEFONO" 135×20, "CITTÀ" 194×20
- /fornitori: "RAGIONE SOCIALE" 529×20, "P. IVA" 156×20, "TELEFONO" 135×20, "CITTÀ" 194×20
- /agenti: "NOME" 289×14, "CONTATTI" 348×14, "BASE" 204×14, "% DEFAULT" 141×14
- /ddt: "NUMERO" 104×20, "DATA" 121×20, "CLIENTE / FORNITORE" 267×20, "IMPORTO" 154×20, "STATO" 139×20
- /fatture: "NUMERO" 115×20, "DATA" 122×20, "CLIENTE" 291×20, "IMPORTO" 154×20, "STATO" 239×20
- /note-credito: "NUMERO" 126×20, "DATA" 147×20, "CLIENTE" 347×20, "IMPORTO" 186×20, "STATO" 136×20
- /ordini: "NUMERO" 68×20, "DATA" 79×20, "CLIENTE" 615×20, "IMPORTO" 102×20, "STATO" 78×20
- /preventivi: "NUMERO" 67×20, "DATA" 79×20, "CLIENTE" 615×20, "IMPORTO" 102×20, "STATO" 79×20
- /acquisti: "NUMERO" 110×20, "DATA" 125×20, "FORNITORE" 275×20, "PAGAMENTO" 138×20, "IMPORTO" 158×20 … (+1)
- /ordini-fornitore: "NUMERO" 108×20, "DATA" 127×20, "FORNITORE" 279×20, "STATO" 103×20, "FATTURA RICEVUTA" 196×20 … (+1)
- /pagamenti: "DATA" 79×20, "IMPORTO" 72×20, "CLIENTE / FORNITORE" 463×20, "NUMERO" 75×20, "EMISSIONE" 79×20 … (+3)
- /scadenzario: "TIPO" 116×20, "NUMERO" 102×20, "DATA SCADENZA" 148×20, "CONTROPARTE" 261×20, "IMPORTO" 99×20 … (+2)
- /magazzino: "DATA" 120×20, "PRODOTTO" 120×20, "QUANTITÀ" 115×20
- /arrivi-merce: "NUMERO" 67×20, "DATA" 79×20, "FORNITORE" 586×20, "VALORE" 61×20, "STATO" 90×20
- /prima-nota: "DATA" 137×20, "CAUSALE" 224×20, "IMPORTO" 125×20
- /fatture-ricorrenti: "CLIENTE" 561×20, "DESCRIZIONE" 172×20, "FREQUENZA" 85×20, "ATTIVA" 58×20
- /storico: "QUANDO" 213×14, "ENTITÀ" 129×14, "ID" 76×14, "AZIONE" 133×14
- /autofatture: "NUMERO" 118×14, "DATA" 92×14, "TIPO DOCUMENTO" 147×14, "FORNITORE ESTERO" 189×14, "FATTURA ESTERA" 140×14 … (+2)
- /rubrica: "NOME" 202×14, "REPARTO" 116×14, "TELEFONO" 79×14, "COLLEGATO A" 617×14, tagliato "people"

## Dialog "Nuovo…"

| Schermata | Larghezza | Titolo | Azioni | Etichette |
|---|---|---|---|---|
| /prodotti | 900px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /clienti | 860px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /fornitori | 860px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /agenti | 476px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /ddt | 1296px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva e stampa · Salva |
| /fatture | 1296px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva e stampa · Salva |
| /note-credito | 1296px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /ordini | 1296px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /preventivi | 1296px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /acquisti | 1200px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /ordini-fornitore | 1200px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /pagamenti | 720px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /magazzino | 440px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva rettifica |
| /arrivi-merce | 1100px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva in attesa · Conferma ricezione |
| /listini | 480px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Crea e apri editor |
| /prima-nota | 640px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /fatture-ricorrenti | 960px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /agenda | 640px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
| /rubrica | 589px | dialog-hero 14px/700 | flex-end, primario ultimo | Annulla · Salva |
