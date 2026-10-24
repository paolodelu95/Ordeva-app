import { Routes } from '@angular/router';
import { environment } from '../environments/environment';

/** Pagine del sito pubblico SaaS (prezzi, prova gratuita, documenti legali con
 *  segnaposto): nell'edizione desktop non esistono, l'indirizzo ricade sulla
 *  rotta jolly. Gli script di audit saltano le rotte marcate `soloOnline`. */
const soloOnline = () => !environment.offline;

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  // ── Public routes (accessibili senza login) ──────────────────────────────
  { path: 'faq',     canMatch: [soloOnline], loadComponent: () => import('./components/faq/faq').then(m => m.FaqComponent) },
  // Niente canMatch sui redirect (Angular lo vieta): offline 'faq' non esiste e si ricade sulla jolly.
  { path: 'guida',   redirectTo: 'faq', pathMatch: 'full' },
  { path: 'termini', canMatch: [soloOnline], loadComponent: () => import('./components/legal/legal').then(m => m.LegalDocComponent), data: { mode: 'terms' } },
  { path: 'privacy', canMatch: [soloOnline], loadComponent: () => import('./components/legal/legal').then(m => m.LegalDocComponent), data: { mode: 'privacy' } },
  { path: 'cookie',  canMatch: [soloOnline], loadComponent: () => import('./components/legal/legal').then(m => m.LegalDocComponent), data: { mode: 'cookies' } },
  // ─────────────────────────────────────────────────────────────────────────
  { path: 'dashboard',    loadComponent: () => import('./components/dashboard/dashboard').then(m => m.DashboardComponent) },
  { path: 'prodotti',     loadComponent: () => import('./components/prodotti/prodotti').then(m => m.ProdottiComponent) },
  { path: 'clienti',      loadComponent: () => import('./components/clienti/clienti').then(m => m.ClientiComponent) },
  { path: 'fornitori',    loadComponent: () => import('./components/fornitori/fornitori').then(m => m.FornitoriComponent) },
  { path: 'agenti',       loadComponent: () => import('./components/agenti/agenti').then(m => m.AgentiComponent) },
  { path: 'ddt',          loadComponent: () => import('./components/ddt/ddt').then(m => m.DdtComponent) },
  { path: 'conto-vendita', loadComponent: () => import('./components/conto-vendita/conto-vendita').then(m => m.ContoVenditaComponent) },
  { path: 'fatture',      loadComponent: () => import('./components/fatture/fatture').then(m => m.FattureComponent) },
  { path: 'fatture-elettroniche', loadComponent: () => import('./components/fatture-elettroniche/fatture-elettroniche').then(m => m.FattureElettronicheComponent) },
  { path: 'note-credito', loadComponent: () => import('./components/note-credito/note-credito').then(m => m.NoteCreditoComponent) },
  { path: 'ordini',       loadComponent: () => import('./components/ordini/ordini').then(m => m.OrdiniComponent) },
  { path: 'preventivi',   loadComponent: () => import('./components/preventivi/preventivi').then(m => m.PreventiviComponent) },
  { path: 'acquisti',     loadComponent: () => import('./components/acquisti/acquisti').then(m => m.AcquistiComponent) },
  { path: 'ordini-fornitore', loadComponent: () => import('./components/ordini-fornitore/ordini-fornitore').then(m => m.OrdiniFornitoreComponent) },
  { path: 'pagamenti',    loadComponent: () => import('./components/pagamenti/pagamenti').then(m => m.PagamentiComponent) },
  { path: 'scadenzario', loadComponent: () => import('./components/scadenzario/scadenzario').then(m => m.ScadenzarioComponent) },
  { path: 'scadenze-fiscali', loadComponent: () => import('./components/scadenze-fiscali/scadenze-fiscali').then(m => m.ScadenzeFiscaliComponent) },
  { path: 'magazzino',      loadComponent: () => import('./components/magazzino/magazzino').then(m => m.MagazzinoComponent) },
  { path: 'arrivi-merce',   loadComponent: () => import('./components/arrivi-merce/arrivi-merce').then(m => m.ArriviMerceComponent) },
  { path: 'vendita-banco',  loadComponent: () => import('./components/vendita-banco/vendita-banco').then(m => m.VenditaBancoComponent) },
  { path: 'buoni',          loadComponent: () => import('./components/buoni/buoni').then(m => m.BuoniComponent) },
  { path: 'report',       loadComponent: () => import('./components/report/report').then(m => m.ReportComponent) },
  { path: 'impostazioni', loadComponent: () => import('./components/impostazioni/impostazioni').then(m => m.ImpostazioniComponent) },
  { path: 'archivi',      loadComponent: () => import('./components/archivi/archivi').then(m => m.ArchiviComponent) },
  { path: 'listini',      loadComponent: () => import('./components/listini/listini').then(m => m.ListiniComponent) },
  { path: 'prima-nota',   loadComponent: () => import('./components/prima-nota/prima-nota').then(m => m.PrimaNotaComponent) },
  { path: 'fatture-ricorrenti', loadComponent: () => import('./components/fatture-ricorrenti/fatture-ricorrenti').then(m => m.FattureRicorrentiComponent) },
  { path: 'storico', loadComponent: () => import('./components/storico/storico').then(m => m.StoricoComponent) },
  { path: 'compliance', loadComponent: () => import('./components/compliance/compliance').then(m => m.ComplianceComponent) },
  { path: 'riconciliazione', loadComponent: () => import('./components/riconciliazione/riconciliazione').then(m => m.RiconciliazioneComponent) },
  { path: 'reports', loadComponent: () => import('./components/reports/reports').then(m => m.ReportsComponent) },
  { path: 'marketplace', loadComponent: () => import('./components/marketplace/marketplace').then(m => m.MarketplaceComponent) },
  { path: 'sdi-passive', loadComponent: () => import('./components/sdi-passive/sdi-passive').then(m => m.SdiPassiveComponent) },
  { path: 'autofatture', loadComponent: () => import('./components/autofatture/autofatture').then(m => m.AutofattureComponent) },
  { path: 'ocr-fatture', loadComponent: () => import('./components/ocr-fatture/ocr-fatture').then(m => m.OcrFattureComponent) },
  { path: 'agenda', loadComponent: () => import('./components/agenda/agenda').then(m => m.AgendaComponent) },
  { path: 'portachiavi', loadComponent: () => import('./components/portachiavi/portachiavi').then(m => m.PortachiaviComponent) },
  { path: 'rubrica', loadComponent: () => import('./components/rubrica/rubrica').then(m => m.RubricaComponent) },
  { path: 'lavagna', loadComponent: () => import('./components/lavagna/lavagna').then(m => m.LavagnaComponent) },
  { path: 'aiuto',  loadComponent: () => import('./components/aiuto/aiuto').then(m => m.AiutoComponent) },
  // Rotta sconosciuta → Dashboard. Senza questa, un indirizzo non valido lasciava
  // il guscio dell'app con l'area contenuti vuota: nessuna spiegazione, nessuna
  // via d'uscita. Deve restare l'ULTIMA voce dell'elenco.
  { path: '**', redirectTo: 'dashboard' },
];
