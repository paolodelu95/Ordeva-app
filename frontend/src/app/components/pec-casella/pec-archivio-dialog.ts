import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { firstValueFrom } from 'rxjs';
import { PecAnni, PecAnno } from '../../models';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';

type Fase = 'caricamento' | 'scelta' | 'lavoro' | 'finito';

/**
 * Sposta la posta di un anno concluso in `Archivio/<anno>` sul server. Il server
 * lavora a blocchi: qui si ripete finché non resta nulla. Si chiude con `true`
 * se almeno un messaggio è stato spostato.
 */
@Component({
  selector: 'app-pec-archivio-dialog',
  standalone: true,
  imports: [
    FormsModule, MatButtonModule, MatCheckboxModule, MatDialogModule, MatIconModule,
    MatProgressBarModule, MatRadioModule, TPipe, EmptyStateComponent, LoadingSkeletonComponent,
  ],
  template: `
    <div mat-dialog-title class="dialog-hero">
      <div class="dialog-hero-icon"><mat-icon>archive</mat-icon></div>
      <div class="dialog-hero-text">
        <span class="dialog-hero-title">{{ 'pec.archivio.titolo' | t }}</span>
        <span class="dialog-hero-sub">{{ 'pec.archivio.sub' | t }}</span>
      </div>
    </div>
    <mat-dialog-content class="contenuto">
      @switch (fase) {
        @case ('caricamento') { <app-loading-skeleton [rows]="3" /> }
        @case ('scelta') {
          @if (anni.length) {
            <mat-radio-group class="anni" [(ngModel)]="scelto" [attr.aria-label]="'pec.archivio.titolo' | t">
              @for (a of anni; track a.anno) {
                <mat-radio-button [value]="a">
                  <strong>{{ a.anno }}</strong> · {{ 'pec.archivio.conteggio' | t:{ arrivo: a.arrivo, inviata: a.inviata } }}
                </mat-radio-button>
              }
            </mat-radio-group>
            @if (cartellaInviata) {
              <mat-checkbox [(ngModel)]="ancheInviata">{{ 'pec.archivio.ancheInviata' | t:{ cartella: cartellaInviata } }}</mat-checkbox>
            }
            @if (scelto && fuoriRicezione.includes(scelto.anno)) {
              <p class="nota avviso">{{ 'pec.archivio.fuoriRicezione' | t:{ anno: scelto.anno } }}</p>
            }
            <p class="nota">{{ 'pec.archivio.nota' | t }}</p>
          } @else if (!errore && !mosso) {
            <app-empty-state compact icon="inventory_2" [title]="'pec.archivio.nessuno' | t" [message]="'pec.archivio.nessunoMsg' | t" />
          }
        }
        @case ('lavoro') {
          <p role="status">{{ (spostati ? 'pec.archivio.avanzamento' : 'pec.archivio.controllo') | t:{ n: spostati } }}</p>
          <mat-progress-bar mode="indeterminate" />
        }
        @case ('finito') {
          <p role="status">{{ (spostati ? 'pec.archivio.fatto' : 'pec.archivio.nulla') | t:{ n: spostati, cartella } }}</p>
          @if (saltati) { <p class="nota">{{ 'pec.archivio.saltati' | t:{ n: saltati } }}</p> }
        }
      }
      @if (errore) {
        <p class="errore" role="alert">{{ errore }}</p>
        @if (spostati) { <p class="nota">{{ 'pec.archivio.interrotto' | t:{ n: spostati } }}</p> }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" [disabled]="fase === 'lavoro'" (click)="chiudi()">
        {{ (fase === 'finito' ? 'pec.archivio.chiudi' : 'pec.azione.annulla') | t }}
      </button>
      @if (fase === 'scelta' && scelto) {
        <button mat-flat-button color="primary" type="button" [disabled]="!daSpostare" (click)="archivia(scelto)">
          <mat-icon>archive</mat-icon> {{ 'pec.archivio.sposta' | t:{ n: daSpostare } }}
        </button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    .contenuto { width: min(480px, 88vw); }
    .anni { display: flex; flex-direction: column; margin-bottom: 8px; }
    .nota { margin: 8px 0 0; font-size: 13px; color: var(--text-secondary); }
    .avviso { padding: 8px 12px; border-radius: var(--radius-sm); background: var(--warning-soft); color: var(--warning-on); }
    .errore { margin: 8px 0 0; font-size: 13px; color: var(--danger-on); overflow-wrap: anywhere; }
  `],
})
export class PecArchivioDialogComponent implements OnInit {
  private ds = inject(DataService);
  private i18n = inject(I18nService);
  private ref = inject(MatDialogRef<PecArchivioDialogComponent, boolean>);

  fase: Fase = 'caricamento';
  anni: PecAnno[] = [];
  scelto: PecAnno | null = null;
  ancheInviata = true;
  cartellaInviata: string | null = null;
  fuoriRicezione: number[] = [];
  /** Lo spostamento è partito: anche dopo un errore l'elenco va riletto. */
  mosso = false;
  spostati = 0;
  saltati = 0;
  cartella = '';
  errore = '';

  ngOnInit() {
    this.ds.getAnniPec().subscribe({
      next: r => {
        this.riempi(r);
        this.scelto = this.anni[0] ?? null;
        this.fase = 'scelta';
      },
      error: e => this.fallito(e),
    });
  }

  get daSpostare(): number {
    return this.scelto ? this.scelto.arrivo + (this.ancheInviata && this.cartellaInviata ? this.scelto.inviata : 0) : 0;
  }

  chiudi() { this.ref.close(this.mosso); }

  private riempi(r: PecAnni) {
    this.anni = r.anni ?? [];
    this.cartellaInviata = r.cartellaInviata;
    this.fuoriRicezione = r.fuoriRicezione ?? [];
  }

  async archivia(a: PecAnno) {
    this.fase = 'lavoro';
    this.errore = '';
    try {
      // Prima si leggono le fatture arrivate: il server non sposta quelle non ancora viste.
      await firstValueFrom(this.ds.controllaEsitiPec());
      this.mosso = true;
      for (;;) {
        const b = await firstValueFrom(this.ds.archiviaPec(a.anno, this.ancheInviata));
        this.spostati += b.spostati;
        this.saltati = b.nonLettiDaOrdeva;
        this.cartella = b.cartella || this.cartella;
        if (b.finito || !b.spostati) break;
      }
      this.fase = 'finito';
    } catch (e) {
      await this.aggiornaConteggi(a.anno);
      this.fallito(e);
    }
  }

  /** Dopo un'interruzione: quanti ne restano davvero (se la casella risponde). */
  private async aggiornaConteggi(anno: number) {
    try {
      this.riempi(await firstValueFrom(this.ds.getAnniPec()));
      // Mai passare da soli a un altro anno: il pulsante sposterebbe quello.
      this.scelto = this.anni.find(x => x.anno === anno) ?? null;
    } catch { /* restano i conteggi di prima: l'errore vero è già mostrato */ }
  }

  private fallito(e: any) {
    this.errore = e?.error?.error || this.i18n.t('pec.irraggiungibileMsg');
    this.fase = 'scelta';
  }
}
