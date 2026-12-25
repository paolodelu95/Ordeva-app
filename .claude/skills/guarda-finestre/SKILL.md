---
name: guarda-finestre
description: Fotografa e prova le pagine e le finestre di Ordeva su PC e tablet. Usala dopo ogni modifica all'interfaccia (componenti, stili, traduzioni) e quando serve vedere com'è una schermata prima di cambiarla.
---

# Guardare le finestre

Il codice non dice se una schermata è chiara: va vista. Gli script stanno in `scripts/finestre/`, le
immagini finiscono in `scripts/audit-output/finestre/` (fuori da git).

## Prima

Le immagini mostrano l'ultima build, non il codice: dopo ogni modifica rifalla.

```bash
cd frontend && npx ng build --configuration demo       # per fotografa e documenti
cd frontend && npx ng build --configuration offline    # per salva-davvero e iva-uguale, insieme a cargo build
```

## Cosa lanciare

| Hai toccato | Comando |
|---|---|
| una pagina o una finestra | `node scripts/finestre/fotografa.mjs --viste clienti,prodotti` |
| stili comuni | `node scripts/finestre/fotografa.mjs`, poi di nuovo con `--w 1024 --h 768` e con `--scuro` |
| fatture, preventivi, DDT, ordini, acquisti | `node scripts/finestre/documenti.mjs` |
| campi o salvataggio di una finestra | `node scripts/finestre/salva-davvero.mjs` |
| aliquote IVA delle righe o del cliente | `node scripts/finestre/iva-uguale.mjs` |
| totali, prezzi e sconti, "Porta il totale a…", righe del file XML | `node scripts/finestre/porta-totale.mjs` |
| costi d'acquisto, avviso di vendita sottocosto | `node scripts/finestre/guadagno.mjs` |
| avviso sul guadagno prima di salvare o stampare | `node scripts/finestre/avviso-guadagno.mjs` |
| casella "Scarico" e giacenze | `node scripts/finestre/scarico.mjs` |

Per confrontare prima e dopo: `--prefisso prima-` sulla build vecchia, `--prefisso dopo-` su quella nuova.

## Poi

1. Apri le immagini e guardale: `foglio-*.png` per l'insieme, quelle singole per i dettagli.
2. Cerca testi tagliati o sovrapposti, campi troppo stretti, più cose che gridano insieme, colori illeggibili
   nel tema scuro. L'elenco stampato deve dire che il cursore parte dal campo principale.
3. Lancia `bash scripts/ui-guard.sh`.
4. Fai vedere il risultato a chi l'ha chiesto e di' cosa non hai guardato. L'app installata usa WebKit:
   anteprime PDF e trascinamento dei file vanno provati lì.
