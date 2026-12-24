/**
 * Regole della PROVA ONLINE per le aree in cui "salva la riga così com'è" non basta:
 * scadenzario e saldi, buoni, listini, commesse, agenda. Imitano in piccolo il backend,
 * quanto basta perché ciò che la schermata annuncia sia anche ciò che poi si vede.
 *
 * `undefined` = nessuna regola speciale: decide il comportamento generico di memoria.ts.
 */
import { analisiMagazzino, generaArrivo } from './carico-acquisto';
import { ErroreProva, Riga, anno, cent, elenco, inserisci, modifica, muoviMagazzino, oggi, originale, trova } from './dati';

// ── Scadenzario e saldi ──────────────────────────────────────────────────────

/** Incassato/pagato durante la prova, per documento ("FATTURA:12"). */
const pagato = new Map<string, number>();

function piuGiorni(data: string, giorni: number): string {
  const d = new Date(`${data}T12:00:00`);
  d.setDate(d.getDate() + giorni);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const giorniDaOggi = (data: string) => Math.round((Date.parse(`${data}T12:00:00`) - Date.parse(`${oggi()}T12:00:00`)) / 86_400_000);

function vociAperte(): Riga[] {
  const voci = (nome: string, tipoEntry: string, stati: string[]) => elenco(nome)!
    .filter((d) => stati.includes(d['stato']))
    .map((d) => {
      const pagamento = trova('tipi-pagamento', d['tipoPagamentoId']);
      const importoPagato = pagato.get(`${tipoEntry}:${d['id']}`) ?? 0;
      return {
        id: d['id'], numero: d['numero'], dataEmissione: d['dataEmissione'],
        dataScadenza: d['dataScadenza'] || piuGiorni(d['dataEmissione'] || oggi(), pagamento?.['giorniScadenza'] ?? 30),
        controparte: d['controparteNome'] ?? '', tipoPagamentoNome: d['tipoPagamentoNome'] ?? '', conto: pagamento?.['conto'] ?? 'BANCA',
        importoTotale: d['totale'], importoPagato, rimanente: cent(d['totale'] - importoPagato), tipoEntry,
      };
    });
  return [...voci('fatture', 'FATTURA', ['EMESSA']), ...voci('acquisti', 'ACQUISTO', ['RICEVUTA', 'EMESSA'])]
    .filter((v) => v.rimanente > 0)
    .sort((a, b) => a.dataScadenza.localeCompare(b.dataScadenza));
}

/** I documenti vecchi si considerano già saldati: un'azienda sana ha poche voci scadute. */
export function saldaVecchi(): void {
  for (const [nome, giorni] of [['fatture', 65], ['acquisti', 40]] as const) {
    for (const d of elenco(nome)!) {
      if (['EMESSA', 'RICEVUTA'].includes(d['stato']) && giorniDaOggi(d['dataEmissione']) < -giorni) d['stato'] = 'PAGATA';
    }
  }
}

function scadenzarioCompleto(mese: string | null): Riga[] {
  return vociAperte().filter((v) => !mese || v['dataScadenza'].startsWith(mese)).map((v) => {
    const mancano = giorniDaOggi(v['dataScadenza']);
    const fattura = v['tipoEntry'] === 'FATTURA';
    return {
      id: v['id'], numero: v['numero'], tipo: fattura ? 'fattura' : 'acquisto', direzione: fattura ? 'ENTRATA' : 'USCITA',
      dataEmissione: v['dataEmissione'], dataScadenza: v['dataScadenza'], totale: v['rimanente'],
      stato: mancano < 0 ? 'SCADUTA' : v['importoPagato'] > 0 ? 'PARZIALE' : 'EMESSA',
      controparte: v['controparte'], giorniMancanti: Math.abs(mancano), scaduto: mancano < 0,
    };
  });
}

/** Registra (segno +1) o annulla (-1) un pagamento sul documento collegato e ne aggiorna lo stato. */
function applicaPagamento(p: Riga, segno: 1 | -1): void {
  const fattura = !!p['fatturaId'];
  const id = p['fatturaId'] ?? p['acquistoId'];
  const doc = id ? trova(fattura ? 'fatture' : 'acquisti', id) : null;
  if (!doc) return;
  const chiave = `${fattura ? 'FATTURA' : 'ACQUISTO'}:${id}`;
  const totale = cent(Math.max(0, (pagato.get(chiave) ?? 0) + segno * Number(p['importo'] || 0)));
  pagato.set(chiave, totale);
  if (totale >= doc['totale'] - 0.01) doc['stato'] = 'PAGATA';
  else if (doc['stato'] === 'PAGATA') doc['stato'] = fattura ? 'EMESSA' : 'RICEVUTA';
}

function creaPagamento(body: Riga): Riga {
  const nuovo = inserisci('pagamenti', body);
  const doc = body['fatturaId'] ? trova('fatture', body['fatturaId']) : body['acquistoId'] ? trova('acquisti', body['acquistoId']) : null;
  if (doc) nuovo[body['fatturaId'] ? 'fatturaNumero' : 'acquistoNumero'] = doc['numero'];
  applicaPagamento(nuovo, 1);
  return { success: true, ...nuovo };
}

// ── Buoni ────────────────────────────────────────────────────────────────────

function nuovoBuono(body: Riga, origine: string): Riga {
  const buoni = [...elenco('buoni')!, ...elenco('buoni/storico')!];
  const ultimo = buoni.reduce((m, b) => Math.max(m, Number(/(\d+)$/.exec(b['codice'])?.[1] ?? 0)), 0);
  return inserisci('buoni', { ...body, codice: `BA-${ultimo + 1}`, dataEmissione: body['dataEmissione'] || oggi(), stato: 'ATTIVO', origine });
}

function verificaBuono(codice: string): Riga {
  const buono = elenco('buoni')!.find((b) => b['codice'].toUpperCase() === codice.trim().toUpperCase());
  if (!buono) throw new ErroreProva('Buono non trovato o già usato.');
  return buono;
}

function chiudiBuono(buono: Riga, esito: string, altro: Riga = {}): void {
  modifica('DELETE', 'buoni', buono['id'], {});
  elenco('buoni/storico')!.unshift({ ...buono, dataUtilizzo: oggi(), esito, ...altro });
}

function vendiAlBanco(body: Riga): Riga {
  const buono = body['buono']?.codice ? verificaBuono(body['buono'].codice) : null;
  const vendita = inserisci('vendite-banco', body);
  muoviMagazzino(vendita['righe'], -1);
  if (!buono) return { success: true, ...vendita };
  const avanzo = cent(buono['importo'] - vendita['totale']);
  const residuo = avanzo > 0 ? nuovoBuono({ importo: avanzo, clienteNome: buono['clienteNome'] }, 'RESIDUO') : null;
  chiudiBuono(buono, residuo ? 'REDENTO_CON_RESIDUO' : 'REDENTO', {
    venditaBancoId: vendita['id'], buonoResiduoCodice: residuo?.['codice'], importoResiduo: residuo?.['importo'],
  });
  return { success: true, ...vendita, ...(residuo ? { buonoResiduo: residuo } : {}) };
}

// ── Listini ──────────────────────────────────────────────────────────────────

function rigaListino(r: Riga): Riga {
  const p = trova('prodotti', r['prodottoId']) ?? {};
  return {
    ...r, prodottoCodice: p['codice'], prodottoDescrizione: p['descrizione'], prodottoCategoria: p['categoria'], prodottoUm: p['unitaMisura'],
    prodottoPrezzoBase: p['prezzo'], prodottoIva: p['iva'], prodottoPeso: p['peso'] ?? null,
  };
}

function prossimoOrdine(listino: string): number {
  return [...elenco(`listini/${listino}/prezzi`)!, ...elenco(`listini/${listino}/sezioni`)!]
    .reduce((m, r) => Math.max(m, Number(r['ordine'] || 0)), 0) + 1;
}

function salvaPrezzo(listino: string, body: Riga): Riga {
  const path = `listini/${listino}/prezzi`;
  const gia = elenco(path)!.find((r) => r['prodottoId'] === body['prodottoId']);
  if (gia) Object.assign(gia, body);
  const riga = gia ?? inserisci(path, { listinoId: Number(listino), ordine: prossimoOrdine(listino), ...body });
  return { success: true, id: riga['id'] };
}

function aggiungiProdotti(listino: string, body: Riga): Riga {
  const presenti = new Set(elenco(`listini/${listino}/prezzi`)!.map((r) => r['prodottoId']));
  const nuovi = ((body['prodottoIds'] ?? []) as number[]).filter((id) => !presenti.has(id));
  nuovi.forEach((prodottoId) => salvaPrezzo(listino, { prodottoId, prezzo: null, sconto: body['sconto'] ?? null }));
  return { aggiunti: nuovi.length };
}

function riordina(listino: string, items: Riga[]): Riga {
  items.forEach((x, i) => {
    const riga = trova(`listini/${listino}/${x['tipo'] === 'sezione' ? 'sezioni' : 'prezzi'}`, x['id']);
    if (riga) riga['ordine'] = i + 1;
  });
  return { success: true };
}

function prezzoPerCliente(clienteId: string, prodottoId: string): Riga {
  const p = trova('prodotti', prodottoId);
  const base = { prezzo: p?.['prezzo'] ?? 0, sconto: 0, iva: p?.['iva'] ?? 22, sorgente: 'BASE' };
  const listino = trova('listini', trova('clienti', clienteId)?.['listinoId']);
  const riga = listino && elenco(`listini/${listino['id']}/prezzi`)!.find((r) => r['prodottoId'] === Number(prodottoId));
  if (!listino || !riga) return base;
  const dove = { listinoId: listino['id'], listinoNome: listino['nome'] };
  if (riga['prezzo'] != null) return { ...base, ...dove, prezzo: riga['prezzo'], sconto: riga['sconto'] ?? 0, sorgente: 'LISTINO_OVERRIDE' };
  const sconto = riga['sconto'] ?? listino['scontoDefault'] ?? 0;
  return sconto ? { ...base, ...dove, sconto, sorgente: 'LISTINO_SCONTO' } : base;
}

// ── Commesse ─────────────────────────────────────────────────────────────────

function conDettaglio(c: Riga): Riga {
  c['costi'] ??= c['costiDiretti']
    ? [{ id: 1, commessaId: c['id'], data: oggi(), tipo: 'ORE', descrizione: 'Manodopera di cantiere', quantita: 1, costoUnitario: c['costiDiretti'], totale: c['costiDiretti'] }]
    : [];
  return c;
}

function ricalcola(c: Riga): void {
  c['costiDiretti'] = cent(c['costi'].reduce((s: number, x: Riga) => s + x['totale'], 0));
  c['costiTotali'] = cent(Number(c['costiAcquisti'] || 0) + c['costiDiretti']);
  c['margine'] = cent(Number(c['ricavi'] || 0) - c['costiTotali']);
  c['marginePerc'] = c['ricavi'] ? cent((c['margine'] / c['ricavi']) * 100) : null;
}

/** I documenti collegati: i ricavi della commessa divisi sulle fatture che dichiara di avere. */
function dettaglioCommessa(id: string): Riga {
  const c = trova('commesse', id);
  if (!c) throw new ErroreProva('Commessa non trovata.');
  const n = Number(c['numDocumenti'] || 0);
  const imponibile = n ? cent(c['ricavi'] / n) : 0;
  const documenti = elenco('fatture')!.slice(c['id'], c['id'] + n).map((f) => ({
    tipo: 'FATTURA', id: f['id'], numero: f['numero'], data: f['dataEmissione'], stato: 'EMESSA',
    imponibile, totale: cent(imponibile * 1.22), controparte: c['clienteNome'] ?? '',
  }));
  return { ...conDettaglio(c), documenti };
}

function aggiungiCosto(id: string, body: Riga): Riga {
  const c = conDettaglio(trova('commesse', id) ?? {});
  const costo: Riga = {
    ...body, commessaId: Number(id), id: c['costi'].reduce((m: number, x: Riga) => Math.max(m, x['id']), 0) + 1,
    totale: cent(Number(body['quantita'] || 0) * Number(body['costoUnitario'] || 0)),
  };
  c['costi'] = [costo, ...c['costi']];
  ricalcola(c);
  return { id: costo['id'], totale: costo['totale'] };
}

function togliCosto(id: string, costoId: string): Riga {
  const c = conDettaglio(trova('commesse', id) ?? {});
  c['costi'] = c['costi'].filter((x: Riga) => x['id'] !== Number(costoId));
  ricalcola(c);
  return { ok: true };
}

function creaCommessa(body: Riga): Riga {
  const progressivo = elenco('commesse')!.length + 1;
  const codice = body['codice'] || `COM-${anno()}-${String(progressivo).padStart(3, '0')}`;
  const nuova = inserisci('commesse', {
    stato: 'APERTA', ricavi: 0, costiAcquisti: 0, costiDiretti: 0, costiTotali: 0, margine: 0, marginePerc: null, numDocumenti: 0, ...body, codice,
  });
  return { id: nuova['id'], codice };
}

// ── Agenda ───────────────────────────────────────────────────────────────────

function calendario(): Riga[] {
  const scadenze = (originale('agenda/calendario') as Riga[]).filter((e) => e['source'] !== 'APPUNTAMENTO');
  const appuntamenti = elenco('agenda/appuntamenti')!.map((a) => ({
    id: `app-${a['id']}`, source: 'APPUNTAMENTO', sourceId: a['id'], titolo: a['titolo'], inizio: a['inizio'], fine: a['fine'],
    tuttoGiorno: !!a['tuttoGiorno'], colore: a['colore'] || '#3b82f6', stato: a['stato'],
  }));
  return [...appuntamenti, ...scadenze];
}

function imminenti(): Riga {
  const a = piuGiorni(oggi(), 7);
  const eventi = calendario()
    .filter((e) => e['inizio'].slice(0, 10) >= oggi() && e['inizio'].slice(0, 10) <= a)
    .sort((x, y) => x['inizio'].localeCompare(y['inizio']));
  return { da: oggi(), a, eventi };
}

// ── Fatture e DDT ────────────────────────────────────────────────────────────

/** Una fattura che raccoglie dei DDT li segna fatturati; eliminandola tornano da fatturare. */
function collegaDdt(fattura: Riga, collega: boolean): void {
  for (const id of (fattura['ddtIds'] ?? []) as number[]) {
    const ddt = trova('ddt', id);
    if (ddt) Object.assign(ddt, collega ? { fatturaId: fattura['id'], fatturaNumero: fattura['numero'] } : { fatturaId: null, fatturaNumero: null });
  }
}

// ── Ingressi ─────────────────────────────────────────────────────────────────

export function leggiRegola(path: string, query: URLSearchParams): unknown {
  if (path === 'pagamenti/scadenzario') return vociAperte();
  if (path === 'scadenzario') return scadenzarioCompleto(query.get('mese'));
  if (path === 'stats/cashflow') {
    const somma = (t: string) => cent(vociAperte().filter((v) => v['tipoEntry'] === t).reduce((s, v) => s + v['rimanente'], 0));
    return { daIncassare: somma('FATTURA'), daPagare: somma('ACQUISTO') };
  }
  if (path === 'ordini/count-aperti') return elenco('ordini')!.filter((o) => o['tipo'] === 'CLIENTE' && o['stato'] === 'APERTO').length;
  if (path === 'agenda/calendario') return calendario();
  if (path === 'agenda/imminenti') return imminenti();

  const analisi = /^acquisti\/(\d+)\/analisi-magazzino$/.exec(path);
  if (analisi) return analisiMagazzino(analisi[1]);
  const buono = /^buoni\/verifica\/(.+)$/.exec(path);
  if (buono) return verificaBuono(decodeURIComponent(buono[1]));
  const prezzi = /^listini\/\d+\/prezzi$/.test(path);
  if (prezzi) return elenco(path)!.map(rigaListino);
  const prezzo = /^listini\/resolve\/(\d+)\/(\d+)$/.exec(path);
  if (prezzo) return prezzoPerCliente(prezzo[1], prezzo[2]);
  const commessa = /^commesse\/(\d+)$/.exec(path);
  if (commessa) return dettaglioCommessa(commessa[1]);
  return undefined;
}

export function scriviRegola(method: string, path: string, body: Riga): unknown {
  switch (`${method} ${path}`) {
    case 'POST pagamenti': return creaPagamento(body);
    case 'POST buoni': return nuovoBuono(body, 'EMISSIONE');
    case 'POST vendite-banco': return vendiAlBanco(body);
    case 'POST commesse': return creaCommessa(body);
    case 'POST fatture': {
      const fattura = inserisci('fatture', body);
      collegaDdt(fattura, true);
      return { success: true, ...fattura };
    }
  }
  const eliminato = method === 'DELETE' ? /^(pagamenti|buoni|fatture)\/(\d+)$/.exec(path) : null;
  if (eliminato) return elimina(eliminato[1], eliminato[2]);

  const carico = /^acquisti\/(\d+)\/genera-arrivo-merce$/.exec(path);
  if (carico) return generaArrivo(carico[1], body['personalizzazioni'] ?? {});
  if (/^pagamenti\/\d+\/salda$/.test(path)) return { success: true };
  const listino = /^listini\/(\d+)\/(prezzi|prezzi\/bulk|riordina|sezioni)$/.exec(path);
  if (listino?.[2] === 'prezzi') return salvaPrezzo(listino[1], body);
  if (listino?.[2] === 'prezzi/bulk') return aggiungiProdotti(listino[1], body);
  if (listino?.[2] === 'riordina') return riordina(listino[1], body['items'] ?? []);
  if (listino?.[2] === 'sezioni') return { id: inserisci(path, { ...body, listinoId: Number(listino[1]), ordine: prossimoOrdine(listino[1]) })['id'] };
  const costo = /^commesse\/(\d+)\/costi(?:\/(\d+))?$/.exec(path);
  if (costo) return costo[2] ? togliCosto(costo[1], costo[2]) : aggiungiCosto(costo[1], body);
  return undefined;
}

function elimina(nome: string, id: string): unknown {
  const riga = trova(nome, id);
  if (!riga) return { success: true };
  if (nome === 'buoni') { chiudiBuono(riga, 'ANNULLATO'); return { success: true }; }
  if (nome === 'pagamenti') applicaPagamento(riga, -1);
  if (nome === 'fatture') collegaDdt(riga, false);
  return modifica('DELETE', nome, Number(id), {});
}
