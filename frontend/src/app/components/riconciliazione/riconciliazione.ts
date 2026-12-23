import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { catchError, firstValueFrom, forkJoin, map, of } from 'rxjs';
import { ApiService } from '../../services/api.service';
import { I18nService } from '../../services/i18n.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { decodificaTesto } from '../../utils/testo-file';
import { Candidato, Gruppo, Movimento, MovimentoAbbinato, chiave, occupato, proponi, scarto, testoDaFoglio } from '../../utils/riconciliazione';

const MAX_BYTE = 10 * 1024 * 1024;

@Component({
  selector: 'app-riconciliazione',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule, TPipe, TnPipe],
  templateUrl: './riconciliazione.html',
  styleUrl: './riconciliazione.scss',
})
export class RiconciliazioneComponent {
  private readonly api = inject(ApiService);
  private readonly snack = inject(MatSnackBar);
  readonly i18n = inject(I18nService);

  readonly movimenti = signal<MovimentoAbbinato[]>([]);
  readonly nomeFile = signal('');
  readonly occupata = signal(false);
  readonly sopra = signal(false);
  readonly errore = signal('');
  readonly incolla = signal(false);
  testo = '';

  readonly scelti = computed(() => this.movimenti().filter(m => m.scelto));
  readonly gruppi = computed(() => (['proposti', 'daScegliere', 'senza'] as Gruppo[])
    .map(id => ({ id, righe: this.movimenti().filter(m => m.gruppo === id) }))
    .filter(g => g.righe.length));
  readonly incassi = computed(() => this.somma(m => m.importo > 0));
  readonly pagamenti = computed(() => this.somma(m => m.importo < 0));

  readonly chiave = chiave;
  readonly scarto = scarto;
  readonly abs = Math.abs;

  private somma(quali: (m: MovimentoAbbinato) => boolean): number {
    return this.scelti().filter(quali).reduce((t, m) => t + Math.abs(m.importo), 0);
  }

  trascina(e: DragEvent, dentro: boolean) { e.preventDefault(); this.sopra.set(dentro); }

  lascia(e: DragEvent) {
    e.preventDefault();
    this.sopra.set(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) this.apri(file);
  }

  sceltoFile(e: Event) {
    const campo = e.target as HTMLInputElement;
    const file = campo.files?.[0];
    campo.value = '';
    if (file) this.apri(file);
  }

  async apri(file: File) {
    if (this.occupata()) return;
    if (file.size > MAX_BYTE) { this.errore.set(this.i18n.t('riconciliazione.errore.grande')); return; }
    if (/\.pdf$/i.test(file.name)) { this.errore.set(this.i18n.t('riconciliazione.errore.pdf')); return; }
    this.occupata.set(true);
    this.errore.set('');
    try {
      const dati = new Uint8Array(await file.arrayBuffer());
      const testo = /\.xlsx?$/i.test(file.name) ? await this.testoExcel(dati) : decodificaTesto(dati);
      await this.leggi(testo, file.name);
    } catch {
      this.errore.set(this.i18n.t('riconciliazione.errore.illeggibile'));
    } finally {
      this.occupata.set(false);
    }
  }

  async leggiIncollato() {
    if (!this.testo.trim() || this.occupata()) return;
    this.occupata.set(true);
    this.errore.set('');
    try { await this.leggi(this.testo, ''); }
    catch { this.errore.set(this.i18n.t('riconciliazione.errore.illeggibile')); }
    finally { this.occupata.set(false); }
  }

  /** La libreria dei fogli pesa: si carica solo quando arriva un Excel. */
  private async testoExcel(dati: Uint8Array): Promise<string> {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(dati, { type: 'array', cellDates: true });
    return testoDaFoglio(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true }));
  }

  private async leggi(testo: string, nome: string) {
    const r = await firstValueFrom(this.api.post<{ transazioni: Movimento[] }>('riconciliazione/leggi', testo));
    if (!r.transazioni.length) { this.errore.set(this.i18n.t('riconciliazione.errore.vuoto')); return; }
    const candidati = await firstValueFrom(forkJoin(r.transazioni.map(t => this.candidati(t))));
    this.movimenti.set(proponi(r.transazioni, candidati));
    this.nomeFile.set(nome);
    this.testo = '';
    this.incolla.set(false);
  }

  private candidati(t: Movimento) {
    // Se la ricerca di uno fallisce resta "senza corrispondenza": gli altri valgono lo stesso.
    return this.api.post<{ candidati: Candidato[] }>('riconciliazione/match', { data: t.data, importo: t.importo, descrizione: t.descrizione })
      .pipe(map(r => r.candidati ?? []), catchError(() => of([] as Candidato[])));
  }

  scegli(m: MovimentoAbbinato, quale: string | null) {
    const scelto = m.candidati.find(c => chiave(c) === quale) ?? null;
    this.movimenti.update(tutti => tutti.map(x => x.id === m.id ? { ...x, scelto } : x));
  }

  preso(c: Candidato, m: MovimentoAbbinato): boolean { return occupato(c, m, this.movimenti()); }

  ricomincia() {
    this.movimenti.set([]);
    this.nomeFile.set('');
    this.errore.set('');
  }

  registra() {
    const scelti = this.scelti();
    if (!scelti.length || this.occupata()) return;
    this.occupata.set(true);
    const transazioni = scelti.map(m => ({
      movimento: m.id,
      tipoEntry: m.scelto!.tipoEntry,
      id: m.scelto!.id,
      data: m.data,
      importo: m.importo,
      note: this.i18n.t('riconciliazione.notaPagamento', { descrizione: m.descrizione || '' }).trim().slice(0, 200),
    }));
    this.api.post<{ creati: number; errori: { item: { movimento: number } }[] }>('riconciliazione/conferma', { transazioni }).subscribe({
      next: r => {
        this.occupata.set(false);
        // Restano in elenco quelli non registrati, compresi quelli andati storti.
        const falliti = new Set(r.errori.map(e => e.item?.movimento));
        const fatti = new Set(scelti.filter(m => !falliti.has(m.id)).map(m => m.id));
        this.movimenti.update(tutti => tutti.filter(m => !fatti.has(m.id)));
        const msg = this.i18n.tn('riconciliazione.msg.pagamentiRegistrati', r.creati)
          + (r.errori.length ? this.i18n.tn('riconciliazione.msg.erroriSuffix', r.errori.length) : '');
        this.snack.open(msg, 'OK', { duration: 4000, panelClass: r.errori.length ? 'snack-error' : 'snack-ok' });
      },
      error: e => {
        this.occupata.set(false);
        this.snack.open(this.i18n.t('riconciliazione.msg.erroreConferma', { err: e.error?.error || e.message }), 'OK', { duration: 5000, panelClass: 'snack-error' });
      },
    });
  }
}
