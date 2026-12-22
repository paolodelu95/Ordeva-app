<div align="center">

<img src="https://ordeva.it/assets/ordeva-logo.png" width="88" alt="Ordeva">

# Ordeva

**Gestionale ERP desktop, 100% locale e senza abbonamenti.**  
Anagrafiche, magazzino, ciclo attivo e passivo, fatturazione elettronica (anche via PEC diretta allo SdI), contabilità e agenda — tutto sul tuo computer.

[**ordeva.it**](https://ordeva.it) · [**Scarica l'ultima versione**](https://github.com/paolodelu95/Ordeva/releases/latest) · [Codice sorgente](https://github.com/paolodelu95/Ordeva-app) · [Segnala un problema](https://github.com/paolodelu95/Ordeva/issues)

[![Versione](https://img.shields.io/github/v/release/paolodelu95/Ordeva?label=versione&color=11769b)](https://github.com/paolodelu95/Ordeva/releases/latest)
[![Download](https://img.shields.io/github/downloads/paolodelu95/Ordeva/total?label=download&color=15a4a2)](https://github.com/paolodelu95/Ordeva/releases)
![Piattaforme](https://img.shields.io/badge/piattaforme-Windows%20%7C%20macOS%20%7C%20Linux-475569)
![Licenza](https://img.shields.io/badge/licenza-AGPL%20v3-0e6480)

<br>

<img src="https://ordeva.it/assets/screenshot-dashboard.png" width="880" alt="Dashboard di Ordeva">

</div>

---

> Questo repository ospita gli **installer ufficiali**, gli **aggiornamenti automatici firmati** (`latest.json`) e il **tracciamento segnalazioni** di Ordeva. Il codice sorgente completo (AGPL-3.0) è su [**paolodelu95/Ordeva-app**](https://github.com/paolodelu95/Ordeva-app).

## Scarica Ordeva

Scarica il pacchetto per il tuo sistema operativo dalla pagina **[Releases](https://github.com/paolodelu95/Ordeva/releases/latest)**:

| Sistema | Installer | Note |
|---|---|---|
| **Windows (64 bit)** | `Ordeva_x.y.z_x64-setup.exe` (consigliato) · `Ordeva_x.y.z_x64_en-US.msi` | Aggiornamenti automatici attivi |
| **macOS (Apple Silicon M1/M2/M3/M4)** | `Ordeva_x.y.z_aarch64.dmg` | Aggiornamento manuale finché non firmato Apple |
| **macOS (Intel)** | `Ordeva_x.y.z_x64.dmg` | Aggiornamento manuale finché non firmato Apple |
| **Linux** | `Ordeva_x.y.z_amd64.AppImage` · `ordeva_x.y.z_amd64.deb` · `Ordeva-x.y.z-1.x86_64.rpm` | Aggiornamenti automatici attivi su AppImage |

---

## Primo avvio: avviso "app non riconosciuta"

Gli installer **non sono firmati digitalmente** (certificati Authenticode / Apple Developer a pagamento non ancora attivi), quindi il sistema operativo mostra un avviso alla prima apertura. **Non è un virus**: è l'avviso standard per gli eseguibili senza editore certificato.

- **Windows (SmartScreen — *"Windows ha protetto il tuo PC"*)**  
  Clicca **Ulteriori informazioni** → **Esegui comunque**.
- **macOS (Gatekeeper — *"sviluppatore non identificato"* o *"l'app è danneggiata"*)**  
  1. Fai **tasto destro** su `Ordeva.app` → **Apri** → conferma **Apri**.  
  2. Se macOS blocca ancora l'apertura: **Impostazioni di Sistema → Privacy e sicurezza** → **Apri comunque**.  
  3. Da terminale: `xattr -cr /Applications/Ordeva.app`
- **Linux (AppImage)**  
  ```bash
  chmod +x Ordeva_*_amd64.AppImage
  ./Ordeva_*_amd64.AppImage
  ```

---

## Cosa include Ordeva

- **Zero account, zero cloud obbligatorio**: un singolo file SQLite sul tuo PC, nessuna sottoscrizione.
- **Multi-archivio con password**: gestisci più aziende o esercizi separati, ognuno con la propria password e i propri backup cifrati (**AES-256-GCM**) su cartella locale, Google Drive o Dropbox.
- **Anagrafiche**: clienti, fornitori, agenti, doppio ruolo sincronizzato, validazione P.IVA/CF, comuni e CAP offline, import Excel.
- **Prodotti e magazzino**: varianti taglia/colore, barcode con scanner da fotocamera, magazzini multipli, lotti/scadenze, proposte di riordino, inventario a scansione, import listini fornitore.
- **Vendite (ciclo attivo)**: preventivi, ordini cliente, DDT (con colli/pesi, conto vendita, prezzi in bolla per cliente), fatture immediate e differite, note di credito, fatture ricorrenti, vendita al banco con buoni acquisto e pagamenti misti, listini PDF personalizzabili.
- **Fatturazione elettronica (FatturaPA)**: generazione e validazione XML (TD01, TD04, TD24, autofatture estere), copia PDF allegata nell'XML, invio tramite intermediario API oppure **canale PEC diretto verso lo SdI**, import fatture passive XML.
- **Acquisti e lettura documenti offline**: ordini fornitore, arrivi merce, estrazione dati da PDF/scansioni/scontrini con **OCR locale** (nessun dato inviato a servizi esterni).
- **Contabilità e analisi**: pagamenti, scadenzario, scadenze fiscali, prima nota, riconciliazione bancaria OFX/CSV, dashboard con cashflow a 60 giorni, analisi ABC e margini.
- **Marketplace e agenda**: import ordini in sola lettura da eBay, Shopify e Amazon; sincronizzazione Google Calendar / Google Tasks; agenda, promemoria, portachiavi cifrato e lavagna.
- **Cinque lingue e due temi**: italiano, inglese, tedesco, spagnolo, francese — tema chiaro e scuro.

<details>
<summary>Altre schermate (Fatture e Magazzino)</summary>
<br>
<p align="center">
  <img src="https://ordeva.it/assets/screenshot-fatture.png" width="840" alt="Gestione Fatture in Ordeva">
</p>
<p align="center">
  <img src="https://ordeva.it/assets/screenshot-magazzino.png" width="840" alt="Magazzino in Ordeva">
</p>
</details>

---

## Aggiornamenti e dati

- **Aggiornamenti automatici**: all'avvio Ordeva controlla le release pubblicate qui, verifica la firma crittografica minisign del pacchetto e aggiorna l'app senza toccare i tuoi dati.
- **Dove sono i tuoi archivi**: nella cartella `Documenti/Ordeva` (spostabile da *Impostazioni → Dati*, ad esempio dentro Dropbox o Google Drive), con snapshot di ripristino e backup automatici cifrati.

---

## Segnalazioni, idee e licenza

Hai trovato un bug o vuoi proporre un miglioramento? Apri una **[Issue](https://github.com/paolodelu95/Ordeva/issues)** indicando sistema operativo, versione di Ordeva (visibile nella barra in alto) e i passi per riprodurre il problema.

**Licenza**: AGPL-3.0-or-later © Paolo De Luca. Per licenze commerciali dedicate: [info@ordeva.it](mailto:info@ordeva.it).
