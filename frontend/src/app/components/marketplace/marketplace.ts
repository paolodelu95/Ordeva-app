import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EmptyStateComponent } from '../shared/empty-state';
import { tap } from 'rxjs';
import { DataService } from '../../services/data.service';
import { MarketplaceStatistica } from '../../models';
import { TPipe } from '../../pipes/t.pipe';

/**
 * Vendite per canale (eBay/Amazon/Shopify) — sola lettura. La connessione dei
 * canali e le sincronizzazioni vivono invece in Impostazioni → Sincronizzazione
 * (vedi MarketplaceCanaliComponent): questa è una pagina di report vendite,
 * per questo sta sotto il menu Vendite e non dentro Impostazioni.
 */
@Component({
  selector: 'app-marketplace',
  standalone: true,
  imports: [CommonModule, EmptyStateComponent, TPipe],
  template: `
    <div class="page">
      <div class="page-header">
        <div class="page-heading">
          <h1 class="page-title">{{ 'marketplace.title' | t }}</h1>
          <p class="page-sub">{{ 'marketplace.hint' | t }}</p>
        </div>
      </div>

      <div class="card">
        <h3 class="section-title">{{ 'marketplace.statistiche.titolo' | t }}</h3>
        @if (statistiche.length) {
          <table class="mkt-stats-table">
            <thead>
              <tr>
                <th>{{ 'marketplace.statistiche.data' | t }}</th>
                <th>{{ 'marketplace.statistiche.canale' | t }}</th>
                <th class="mkt-num">{{ 'marketplace.statistiche.numeroVendite' | t }}</th>
                <th class="mkt-num">{{ 'marketplace.statistiche.totale' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (r of statistiche; track r.data + r.canale) {
                <tr>
                  <td>{{ r.data | date:'dd/MM/yyyy' }}</td>
                  <td>{{ canaleLabel(r.canale) }}</td>
                  <td class="mkt-num">{{ r.numeroVendite }}</td>
                  <td class="mkt-num">{{ r.totale | currency:'EUR' }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <app-empty-state [letturaKo]="caricamentoKo" compact icon="storefront" [title]="'marketplace.empty.title' | t" [message]="'marketplace.statistiche.vuoto' | t" />
        }
      </div>
    </div>
  `,
  styles: [`
    .section-title {
      font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
      color: var(--text-secondary); margin: 0 0 8px; padding-bottom: 6px; border-bottom: 1px solid var(--border);
    }
    .mkt-stats-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .mkt-stats-table .mkt-num { text-align: right; }
  `],
})
export class MarketplaceComponent implements OnInit {
  /** Ultima lettura fallita: "non caricato" non è "vuoto" (vedi app-empty-state). */
  caricamentoKo = false;
  private ds = inject(DataService);

  statistiche: MarketplaceStatistica[] = [];

  ngOnInit() {
    this.ds.getMarketplaceStatistiche().pipe(tap({ error: () => { this.caricamentoKo = true; } })).subscribe(r => this.statistiche = r ?? []);
  }

  canaleLabel(canale: string): string {
    return canale === 'EBAY' ? 'eBay' : canale === 'SHOPIFY' ? 'Shopify' : canale === 'AMAZON' ? 'Amazon' : canale;
  }
}
