import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggle, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { RicezionePec } from '../../models';
import { TPipe } from '../../pipes/t.pipe';
import { DataService } from '../../services/data.service';
import { I18nService } from '../../services/i18n.service';

/** Impostazioni → SDI: far arrivare da sole le fatture dei fornitori dalla PEC. */
@Component({
  selector: 'app-ricezione-pec',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, MatSlideToggleModule, TPipe],
  template: `
    <div class="card">
      <h3 class="section-title">{{ 'sdiPassive.pec.titolo' | t }}</h3>
      <p>{{ 'sdiPassive.pec.descr' | t }}</p>
      <mat-slide-toggle [checked]="!!pec()?.attiva" [disabled]="salva() || !pec()" (change)="cambia($event.checked, $event.source)">{{ 'sdiPassive.pec.attiva' | t }}</mat-slide-toggle>
      @if (pec()?.attiva) {
        <div class="riga">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>{{ 'sdiPassive.pec.daData' | t }}</mat-label>
            <input matInput type="date" [(ngModel)]="daData" (change)="cambia(true)">
          </mat-form-field>
          <a mat-button routerLink="/sdi-passive">{{ 'sdiPassive.pec.vediRicevute' | t }}</a>
        </div>
      }
      <p class="nota">{{ 'sdiPassive.pec.comeArrivano' | t }}</p>
    </div>
  `,
  styles: [`
    .card { max-width: 700px; margin-top: 12px; }
    p { margin: 0 0 14px; font-size: 13px; line-height: 1.5; color: var(--text-secondary); }
    .riga { display: flex; align-items: center; gap: 12px; margin-top: 14px; }
    .nota { margin: 14px 0 0; }
  `],
})
export class RicezionePecComponent implements OnInit {
  private readonly ds = inject(DataService);
  private readonly snack = inject(MatSnackBar);
  private readonly i18n = inject(I18nService);

  readonly pec = signal<RicezionePec | null>(null);
  readonly salva = signal(false);
  daData = `${new Date().getFullYear()}-01-01`;

  ngOnInit() {
    // Senza risposta l'interruttore resta spento e non si può toccare.
    this.ds.getRicezionePec().subscribe({ next: r => this.applica(r), error: () => this.pec.set(null) });
  }

  private applica(r: RicezionePec) {
    this.pec.set(r);
    if (r.daData) this.daData = r.daData;
  }

  cambia(attiva: boolean, interruttore?: MatSlideToggle) {
    this.salva.set(true);
    this.ds.setRicezionePec(attiva, this.daData).subscribe({
      next: r => {
        this.salva.set(false);
        this.applica(r);
        this.avviso(this.i18n.t(attiva ? 'sdiPassive.pec.attivata' : 'sdiPassive.pec.disattivata'), 'snack-ok');
        // La prima lettura parte subito; l'esito si vede in "Fatture ricevute".
        if (attiva) this.ds.controllaEsitiPec().subscribe({ error: e => this.avviso(this.testoErrore(e), 'snack-error') });
      },
      error: e => {
        this.salva.set(false);
        // L'interruttore si è già spostato da solo al clic: torna allo stato vero.
        if (interruttore) interruttore.checked = !!this.pec()?.attiva;
        this.avviso(this.testoErrore(e), 'snack-error');
      },
    });
  }

  private testoErrore(e: { error?: { error?: string } }): string {
    return e?.error?.error || this.i18n.t('sdiPassive.pec.erroreControllo');
  }

  private avviso(testo: string, panelClass: string) {
    this.snack.open(testo, 'OK', { duration: 4500, panelClass });
  }
}
