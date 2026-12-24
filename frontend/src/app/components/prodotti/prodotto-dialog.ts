import { inject, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, AfterViewInit, Inject, ViewChild, ElementRef, HostListener } from '@angular/core';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { SelectionModel } from '@angular/cdk/collections';
import { ConfirmService } from '../shared/confirm-dialog';
import { EmptyStateComponent } from '../shared/empty-state';
import { LoadingSkeletonComponent } from '../shared/loading-skeleton';
import { FieldHelpComponent } from '../shared/field-help';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators, AbstractControl } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialogModule, MatDialog, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTabsModule } from '@angular/material/tabs';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { EtichetteDialogComponent } from './etichette-dialog';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { DataService } from '../../services/data.service';
import { ExcelService, ExcelColumn } from '../../services/excel.service';
import { ExportMenuComponent } from '../shared/export-menu';
import { Prodotto, CategoriaProdotto, UnitaMisura, AliquotaIva, Fornitore, ProdottoFornitore, CodiceAlias } from '../../models';
import { consumePrefill } from '../../utils/nav-prefill';
import { ImportMappingDialogComponent, FieldDef, MappingResult } from '../shared/import-mapping-dialog';
import { ColumnPickerComponent, ColDef } from '../shared/column-picker';
import { InfoDialogComponent, InfoDialogData } from '../shared/info-dialog';
import { QuickAddProdottoDialogComponent } from './quick-add-prodotto-dialog';
import { ImportListinoDialogComponent } from './import-listino-dialog';
import { BarcodeScannerDialogComponent } from '../shared/barcode-scanner-dialog';
import { TableKeyboardNavDirective } from '../shared/table-keyboard-nav.directive';
import { unitaFrazionabile, stepPerUnita, arrotondaPerUnita } from '../../utils/unita';
import { I18nService } from '../../services/i18n.service';
import { PrezzoFormatService } from '../../services/prezzo-format.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { selezionabili } from '../../utils/anagrafiche';

@Component({
  selector: 'app-prodotto-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MatDialogModule,
            MatFormFieldModule, MatInputModule, MatSelectModule, MatAutocompleteModule, MatButtonModule,
            MatIconModule, MatCheckboxModule, MatSlideToggleModule, MatTabsModule, MatButtonToggleModule, MatTooltipModule, FieldHelpComponent, TPipe],
  template: `
    <mat-dialog-content class="scheda">
      <div class="dialog-hero">
        <div class="dialog-hero-icon">
          <mat-icon>inventory_2</mat-icon>
        </div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ data?.id ? data!.codice : (('prodotti.dialog.new') | t) }}</span>
          <span class="dialog-hero-sub">{{ (data?.id ? 'prodotti.dialog.editSub' : 'prodotti.dialog.newSub') | t }}</span>
        </div>
      </div>

      <form [formGroup]="form">
      <mat-tab-group [(selectedIndex)]="tabIndex">

        <!-- ── TAB 1: Generale e prezzi ──────────────────── -->
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon class="tab-lead-icon">sell</mat-icon>
            {{ 'prodotti.tab.generalePrezzi' | t }}
          </ng-template>
          <div class="dialog-form" style="padding-top:14px">
            <div class="form-section is-primary">
              <div class="form-section-header">
                <mat-icon>label</mat-icon>
                <span>{{ 'prodotti.form.identita' | t }}</span>
                <span class="section-hint">{{ 'prodotti.form.identitaHint' | t }}</span>
              </div>
              <div class="form-row">
                <mat-form-field class="campo-principale"><mat-label>{{ 'prodotti.form.codiceInterno' | t }}</mat-label>
                  <input #codiceInput matInput formControlName="codice" required [placeholder]="'prodotti.form.codicePlaceholder' | t">
                  @if (form.get('codice')?.hasError('required') && form.get('codice')?.touched) {
                    <mat-error>{{ 'prodotti.form.codiceRichiesto' | t }}</mat-error>
                  } @else if (form.get('codice')?.hasError('duplicato')) {
                    <mat-error>{{ 'prodotti.form.codiceDuplicato' | t }}</mat-error>
                  }
                </mat-form-field>
                <mat-form-field class="campo-principale" style="flex:2.2"><mat-label>{{ 'prodotti.form.descrizione' | t }}</mat-label>
                  <textarea matInput cdkTextareaAutosize cdkAutosizeMinRows="1" formControlName="descrizione" [placeholder]="'prodotti.form.descrizionePlaceholder' | t"></textarea>
                </mat-form-field>
              </div>
              <div class="form-row">
                <mat-form-field>
                  <mat-label>{{ 'prodotti.form.categoria' | t }}</mat-label>
                  <mat-select formControlName="categoria">
                    <mat-option value="">{{ 'prodotti.form.nessunaCategoria' | t }}</mat-option>
                    @for (c of categorie; track c.id) {
                      <mat-option [value]="c.nome">{{ c.nome }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
                <div class="input-with-action" style="flex:1">
                  <mat-form-field>
                    <mat-label>{{ 'prodotti.form.barcode' | t }}</mat-label>
                    <input matInput formControlName="barcode" [placeholder]="'prodotti.form.barcodePlaceholder' | t">
                  </mat-form-field>
                  <button mat-icon-button type="button" [matTooltip]="'prodotti.form.scansionaBarcode' | t"
                          [attr.aria-label]="'prodotti.form.scansionaBarcode' | t"
                          (click)="scannerBarcode()">
                    <mat-icon>qr_code_scanner</mat-icon>
                  </button>
                </div>
              </div>
            </div>

            <div class="form-section">
              <div class="form-section-header">
                <mat-icon>sell</mat-icon>
                <span>{{ 'prodotti.form.prezziIva' | t }}</span>
                <span class="section-hint">
                  <mat-button-toggle-group [value]="prezzoMode" (change)="onPrezzoModeChange($event.value)"
                                          [hideSingleSelectionIndicator]="true" class="prezzo-mode-toggle">
                    <mat-button-toggle value="netto">{{ 'prodotti.netto' | t }}</mat-button-toggle>
                    <mat-button-toggle value="ivato">{{ 'prodotti.ivato' | t }}</mat-button-toggle>
                  </mat-button-toggle-group>
                </span>
              </div>
              <div class="form-row">
                <mat-form-field class="campo-principale" style="flex:1.5">
                  <mat-label>{{ 'prodotti.form.prezzoVendita' | t:{ mode: (prezzoMode === 'ivato' ? ('prodotti.ivato' | t) : ('prodotti.netto' | t)) } }}</mat-label>
                  <input matInput type="number" [step]="prezzoFmt.step()" min="0"
                         [(ngModel)]="prezzoInput" [ngModelOptions]="{standalone:true}"
                         (ngModelChange)="onPrezzoModelChange('prezzo', $event)">
                  <mat-icon matSuffix>euro</mat-icon>
                </mat-form-field>
                <mat-form-field>
                  <mat-label>{{ 'prodotti.form.iva' | t }}</mat-label>
                  <mat-select formControlName="iva">
                    @for (a of aliquoteIva; track a.id) {
                      <mat-option [value]="a.valore">{{ a.nome }} – {{ a.valore }}%</mat-option>
                    }
                  </mat-select>
                  <app-field-help matSuffix term="aliquotaIva" />
                </mat-form-field>
                <mat-form-field>
                  <mat-label>{{ 'prodotti.form.unitaMisura' | t }}</mat-label>
                  <mat-select formControlName="unitaMisura">
                    @for (u of unitaMisura; track u.id) {
                      <mat-option [value]="u.simbolo">{{ u.nome }} ({{ u.simbolo }})</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
              </div>
              <div class="form-row">
                <mat-form-field>
                  <mat-label>{{ 'prodotti.form.prezzoAcquisto' | t:{ mode: (prezzoMode === 'ivato' ? ('prodotti.ivato' | t) : ('prodotti.netto' | t)) } }}</mat-label>
                  <input matInput type="number" [step]="prezzoFmt.step()" min="0"
                         [(ngModel)]="prezzoAcquistoInput" [ngModelOptions]="{standalone:true}"
                         (ngModelChange)="onPrezzoModelChange('prezzoAcquisto', $event)">
                  <mat-icon matSuffix>shopping_cart</mat-icon>
                </mat-form-field>
                <mat-form-field style="max-width:150px">
                  <mat-label>{{ 'prodotti.form.ricaricoPerc' | t }}</mat-label>
                  <input matInput type="number" step="1"
                         [(ngModel)]="ricaricoInput" [ngModelOptions]="{standalone:true}"
                         (ngModelChange)="onRicaricoChange($event)"
                         [disabled]="!(form.value.prezzoAcquisto > 0)"
                         placeholder="es. 40">
                  <span matSuffix>%</span>
                </mat-form-field>
              </div>

              <div class="price-summary-strip">
                <div class="ps-item">
                  <span class="ps-label">{{ 'prodotti.netto' | t }}</span>
                  <span class="ps-val">{{ (form.value.prezzo || 0) | currency:'EUR':'symbol':prezzoFmt.digitsInfo():'it' }}</span>
                </div>
                <div class="ps-item">
                  <span class="ps-label">{{ 'prodotti.ivato' | t }} ({{ form.value.iva || 0 }}%)</span>
                  <span class="ps-val is-primary">{{ prezzoIvato('prezzo') | currency:'EUR':'symbol':prezzoFmt.digitsInfo():'it' }}</span>
                </div>
                @if (margine !== null) {
                  <div class="ps-item">
                    <span class="ps-label">{{ 'prodotti.form.margine' | t }}</span>
                    <span class="ps-val" [class.is-good]="margine >= 0" [class.is-bad]="margine < 0">
                      {{ margineEuro | currency:'EUR':'symbol':'1.2-2':'it' }} ({{ margine | number:'1.1-1' }}%)
                    </span>
                  </div>
                }
              </div>
            </div>
          </div>
        </mat-tab>

        <!-- ── TAB 2: Magazzino e varianti ───────────────── -->
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon class="tab-lead-icon">warehouse</mat-icon>
            {{ 'prodotti.tab.magazzinoVarianti' | t }}
          </ng-template>
          <div class="dialog-form" style="padding-top:14px">
            <div class="form-section">
              <div class="form-section-header">
                <mat-icon>warehouse</mat-icon>
                <span>{{ 'prodotti.form.magazzino' | t }}</span>
                <span class="section-hint">{{ 'prodotti.form.magazzinoHint' | t }}</span>
              </div>
              <div>
                <mat-slide-toggle formControlName="haVarianti">{{ 'prodotti.form.gestisciVarianti' | t }}</mat-slide-toggle>
                <div style="font-size:12px;color:var(--text-tertiary);margin-top:4px">{{ 'prodotti.form.gestisciVariantiHint' | t }}</div>
              </div>
              @if (!form.value.haVarianti) {
                <div class="form-row">
                  <mat-form-field><mat-label>{{ 'prodotti.form.quantita' | t }}</mat-label>
                    <input matInput type="number" formControlName="quantita">
                    <mat-icon matSuffix>inventory</mat-icon>
                  </mat-form-field>
                  <mat-form-field><mat-label>{{ 'prodotti.form.sogliaMinima' | t }}</mat-label>
                    <input matInput type="number" min="0" step="1" formControlName="sogliaMinima"
                           [placeholder]="'prodotti.form.sogliaMinimaPlaceholder' | t">
                    <mat-icon matSuffix>warning</mat-icon>
                    <mat-hint>{{ 'prodotti.form.sogliaMinimaHint' | t }}</mat-hint>
                  </mat-form-field>
                </div>
              }
            </div>

            @if (form.value.haVarianti) {
              <div class="varianti-box">
                <div class="varianti-header">
                  <span class="varianti-title">{{ 'prodotti.form.varianti' | t }}</span>
                  <button mat-stroked-button type="button" (click)="addVariante()">
                    <mat-icon>add</mat-icon> {{ 'prodotti.form.aggiungiVariante' | t }}
                  </button>
                </div>
                <div class="var-table-wrap">
                <table class="var-table">
                  <thead>
                    <tr>
                      <th>{{ 'prodotti.form.colTaglia' | t }}</th>
                      <th>{{ 'prodotti.form.colColore' | t }}</th>
                      <th class="is-num">{{ 'prodotti.form.colQta' | t }}</th>
                      <th>{{ 'prodotti.form.colBarcodeVariante' | t }}</th>
                      <th style="width:44px"></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (v of varianti; track $index; let i = $index) {
                      <tr>
                        <td><input class="var-input" [(ngModel)]="v.taglia" [ngModelOptions]="{standalone:true}" [placeholder]="'prodotti.form.tagliaPh' | t"></td>
                        <td><input class="var-input" [(ngModel)]="v.colore" [ngModelOptions]="{standalone:true}" [placeholder]="'prodotti.form.colorePh' | t"></td>
                        <td><input class="var-input num" type="number" min="0" step="1" [(ngModel)]="v.quantita" [ngModelOptions]="{standalone:true}"></td>
                        <td><input class="var-input" [(ngModel)]="v.barcode" [ngModelOptions]="{standalone:true}" [placeholder]="'prodotti.form.barcodeVariantePh' | t"></td>
                        <td>
                          <button mat-icon-button type="button" color="warn" (click)="removeVariante(i)" [attr.aria-label]="'comune.elimina' | t">
                            <mat-icon>delete</mat-icon>
                          </button>
                        </td>
                      </tr>
                    }
                    @if (!varianti.length) {
                      <tr><td colspan="5" class="var-empty">
                        {{ 'prodotti.form.nessunaVariante' | t }}
                      </td></tr>
                    }
                  </tbody>
                </table>
                </div>
                @if (varianti.length) {
                  <div class="var-total">
                    {{ 'prodotti.form.totaleQuantita' | t }} <b>{{ totaleVarianti }}</b>
                  </div>
                }
              </div>
            }
          </div>
        </mat-tab>

        <!-- ── TAB 3: Fornitori e immagine ───────────────── -->
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon class="tab-lead-icon">local_shipping</mat-icon>
            {{ 'prodotti.tab.fornitoriImmagine' | t }}
          </ng-template>
          <div class="dialog-form" style="padding-top:14px">
            <div class="form-section">
              <div class="form-section-header">
                <mat-icon>local_shipping</mat-icon>
                <span>{{ 'prodotti.form.fornitori' | t }}</span>
                <span class="section-hint">{{ 'prodotti.form.fornitoriHint' | t }}</span>
              </div>
              @for (f of fornitori; track $index) {
                <div class="form-row" style="gap:8px">
                  <mat-form-field style="flex:2">
                    <mat-label>{{ 'prodotti.form.fornitore' | t }}</mat-label>
                    <input matInput [matAutocomplete]="autoForn"
                           [(ngModel)]="f.cercaFornitore" [ngModelOptions]="{ standalone: true }"
                           (focus)="$any($event.target).select()" (blur)="syncFornitoreText(f)"
                           [placeholder]="'prodotti.form.fornitorePlaceholder' | t">
                    <mat-icon matSuffix>search</mat-icon>
                    <mat-autocomplete #autoForn="matAutocomplete"
                                      (optionSelected)="onFornitorePick(f, $event.option.value)">
                      @for (fo of filtraFornitori(f.cercaFornitore); track fo.id) {
                        <mat-option [value]="fo">
                          <span style="font-weight:600">{{ fo.ragioneSociale }}</span>
                          @if (fo.citta) { <span style="color:var(--text-tertiary);margin-left:8px;font-size:12px">{{ fo.citta }}</span> }
                        </mat-option>
                      }
                    </mat-autocomplete>
                  </mat-form-field>
                  <mat-form-field style="flex:1">
                    <mat-label>{{ 'prodotti.form.codiceFornitore' | t }}</mat-label>
                    <input matInput [(ngModel)]="f.codiceFornitore" [ngModelOptions]="{ standalone: true }" [placeholder]="'prodotti.form.codiceFornitorePlaceholder' | t">
                  </mat-form-field>
                  <mat-form-field style="flex:1">
                    <mat-label>{{ 'prodotti.form.prezzoNettoEuro' | t }}</mat-label>
                    <input matInput type="number" [step]="prezzoFmt.step()" min="0" [(ngModel)]="f.prezzoAcquisto" [ngModelOptions]="{ standalone: true }">
                  </mat-form-field>
                  <button mat-icon-button type="button" style="margin-top:4px"
                          [color]="f.predefinito ? 'primary' : undefined"
                          [title]="(f.predefinito ? 'prodotti.form.fornitorePredefinito' : 'prodotti.form.impostaPredefinito') | t"
                          (click)="setPredefinito($index)">
                    <mat-icon>{{ f.predefinito ? 'star' : 'star_border' }}</mat-icon>
                  </button>
                  <button mat-icon-button type="button" style="margin-top:4px" [title]="'prodotti.form.rimuoviFornitore' | t" (click)="removeFornitore($index)">
                    <mat-icon>delete</mat-icon>
                  </button>
                </div>
              }
              <button mat-stroked-button type="button" class="add-forn-btn" (click)="addFornitore()">
                <mat-icon>add</mat-icon> {{ 'prodotti.form.aggiungiFornitore' | t }}
              </button>
              @if (!fornitori.length) {
                <div style="font-size:12px;color:var(--text-tertiary);margin-top:2px">
                  {{ 'prodotti.form.aggiungiFornitoriHint' | t }}
                </div>
              }

              @if (codiciAlias.length) {
                <div style="margin-top:12px">
                  <div style="font-size:11px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.4px;display:flex;align-items:center;gap:6px">
                    <mat-icon style="font-size:15px;width:15px;height:15px">bookmark</mat-icon> {{ 'prodotti.form.codiciMemorizzati' | t }}
                  </div>
                  <div style="font-size:11px;color:var(--text-tertiary);margin:2px 0 8px">
                    {{ 'prodotti.form.codiciMemorizzatiHint' | t }}
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px">
                    @for (a of codiciAlias; track a.id) {
                      <span class="alias-pill">
                        <span class="alias-code">{{ a.codice }}</span>
                        @if (a.fornitoreNome) { <span class="alias-forn">· {{ a.fornitoreNome }}</span> }
                        <button mat-icon-button type="button" [title]="'prodotti.form.rimuoviCodiceMemorizzato' | t"
                                style="width:22px;height:22px;line-height:22px" (click)="removeCodiceAlias(a)">
                          <mat-icon style="font-size:15px;width:15px;height:15px">close</mat-icon>
                        </button>
                      </span>
                    }
                  </div>
                </div>
              }
            </div>

            <div class="form-section">
              <div class="form-section-header">
                <mat-icon>straighten</mat-icon>
                <span>{{ 'prodotti.form.logistica' | t }}</span>
                <span class="section-hint">{{ 'prodotti.form.logisticaHint' | t }}</span>
              </div>
              <div class="form-row">
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>{{ 'prodotti.form.pesoUnitario' | t }}</mat-label>
                  <input matInput type="number" min="0" step="0.001" formControlName="peso" [placeholder]="'prodotti.form.pesoPlaceholder' | t">
                  <mat-icon matSuffix>scale</mat-icon>
                  <mat-hint>{{ 'prodotti.form.pesoHint' | t }}</mat-hint>
                </mat-form-field>
                <mat-form-field subscriptSizing="dynamic">
                  <mat-label>{{ 'prodotti.form.dimensioni' | t }}</mat-label>
                  <input matInput formControlName="dimensioni" [placeholder]="'prodotti.form.dimensioniPlaceholder' | t">
                  <mat-icon matSuffix>straighten</mat-icon>
                  <mat-hint>{{ 'prodotti.form.dimensioniHint' | t }}</mat-hint>
                </mat-form-field>
              </div>
              <div class="img-dropzone" [class.is-drag]="imgDragOver"
                   (dragover)="onImgDragOver($event)" (dragleave)="imgDragOver = false" (drop)="onImgDrop($event)">
                @if (immagine) {
                  <img [src]="immagine" [alt]="'prodotti.form.immagineAlt' | t" class="img-preview">
                  <div class="img-actions">
                    <button mat-stroked-button type="button" (click)="imgInput.click()">
                      <mat-icon>swap_horiz</mat-icon> {{ 'prodotti.form.sostituisci' | t }}
                    </button>
                    <button mat-stroked-button type="button" color="warn" (click)="rimuoviImmagine()">
                      <mat-icon>delete</mat-icon> {{ 'prodotti.form.rimuovi' | t }}
                    </button>
                  </div>
                } @else {
                  <button mat-stroked-button type="button" (click)="imgInput.click()" [disabled]="immagineLoading">
                    <mat-icon>add_photo_alternate</mat-icon>
                    {{ (immagineLoading ? 'prodotti.form.caricamento' : 'prodotti.form.caricaImmagine') | t }}
                  </button>
                  <span class="img-hint">{{ 'prodotti.form.immagineDropHint' | t }}</span>
                }
                <input #imgInput type="file" accept="image/*" class="hidden-input" (change)="onImmagineSelected($event)">
              </div>
            </div>
          </div>
        </mat-tab>

      </mat-tab-group>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (creatiCount > 0) {
        <span class="creati-badge"><mat-icon>check_circle</mat-icon> {{ creatiCount }}</span>
      }
      <button mat-button type="button" (click)="closeDialog()">{{ 'prodotti.form.annulla' | t }}</button>
      @if (!data?.id) {
        <button mat-stroked-button type="button" color="primary" (click)="saveAndNew()" [disabled]="form.invalid || savingNext">
          <mat-icon>add</mat-icon> {{ 'prodotti.form.salvaENuovo' | t }}
        </button>
      }
      <button mat-flat-button color="primary" (click)="save()" [disabled]="form.invalid || savingNext">{{ 'prodotti.form.salva' | t }}</button>
    </mat-dialog-actions>`,
  styles: [`
    .tab-lead-icon { font-size:18px; width:18px; height:18px; margin-right:6px; vertical-align:middle; }
    .add-forn-btn { align-self: flex-start; }
    .price-summary-strip {
      display:flex; flex-wrap:wrap; gap:16px 24px; align-items:center;
      padding:10px 14px; border-radius:var(--radius-md);
      background:var(--bg-subtle); border:1px solid var(--border-subtle);
    }
    .ps-item { display:flex; align-items:baseline; gap:6px; font-variant-numeric:tabular-nums; }
    .ps-label { font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; color:var(--text-tertiary); }
    .ps-val { font-size:14px; font-weight:700; color:var(--text-primary); }
    .ps-val.is-primary { color:var(--primary); }
    .ps-val.is-good { color:var(--success-on); }
    .ps-val.is-bad { color:var(--danger-on); }
    .var-input {
      border:1px solid var(--row-input-border); border-radius:6px; padding:6px 8px;
      font-size:13px; width:100%; box-sizing:border-box;
      background:var(--row-input-bg); color:var(--text-primary);
    }
    .var-input:focus { outline:none; border-color:var(--primary); box-shadow:0 0 0 2px var(--primary-soft); }
    .var-input.num { width:76px; text-align:right; }
    .varianti-box { border:1px solid var(--border); border-radius:10px; padding:14px 16px; background:var(--bg-surface-2); }
    .varianti-header { display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; }
    .varianti-title { font-size:12px; font-weight:700; color:var(--primary); text-transform:uppercase; letter-spacing:.5px; }
    .var-table-wrap { overflow-x:auto; }
    .var-table { width:100%; border-collapse:collapse; min-width:420px; }
    .var-table th {
      padding:7px 8px; text-align:left; font-size:11px; font-weight:700;
      color:var(--text-tertiary); text-transform:uppercase;
      background:var(--bg-subtle); border-bottom:1px solid var(--border);
    }
    .var-table th.is-num { text-align:right; }
    .var-table td { padding:5px 4px; }
    .var-empty { text-align:center; padding:16px !important; color:var(--text-tertiary); font-size:13px; }
    .var-total { text-align:right; padding-top:8px; font-size:12px; color:var(--text-secondary); }
    .var-total b { color:var(--text-primary); }
    .alias-pill {
      display:inline-flex; align-items:center; gap:6px;
      border:1px solid var(--border); border-radius:99px;
      padding:3px 6px 3px 10px; font-size:12px; background:var(--bg-subtle);
    }
    .alias-code { font-family:monospace; font-weight:700; color:var(--primary); }
    .alias-forn { color:var(--text-tertiary); }
    .prezzo-mode-toggle ::ng-deep .mat-button-toggle { font-size:11px; }
    .prezzo-mode-toggle ::ng-deep .mat-button-toggle-button { height:24px; padding:0 10px; line-height:24px; }
    .prezzo-mode-toggle ::ng-deep .mat-button-toggle-label-content { line-height:24px; padding:0; font-weight:600; }
    .img-dropzone {
      display:flex; align-items:center; gap:14px; flex-wrap:wrap; margin-top:4px;
      padding:12px 14px; border-radius:var(--radius-md);
      border:1.5px dashed var(--border-strong); background:var(--bg-subtle);
      transition:border-color 0.15s, background 0.15s;
    }
    .img-dropzone.is-drag { border-color:var(--primary); background:var(--primary-soft); }
    .img-preview {
      max-width:160px; max-height:120px; border-radius:10px;
      border:1px solid var(--border); object-fit:contain; background:var(--bg-surface);
      box-shadow: var(--shadow-xs);
    }
    .img-actions { display:flex; flex-direction:column; gap:8px; }
    .img-hint { font-size:12px; color:var(--text-tertiary); max-width:340px; }
    .creati-badge {
      display:inline-flex; align-items:center; gap:4px; margin-right:auto;
      padding:4px 10px; border-radius:99px; font-size:12px; font-weight:700;
      background:var(--success-soft); color:var(--success-on);
    }
    .creati-badge mat-icon { font-size:16px; width:16px; height:16px; }
    @media (max-width: 600px) {
      .img-dropzone { flex-direction:column; align-items:stretch; gap:10px; }
      .img-preview { max-width:100%; max-height:200px; }
      .img-actions { flex-direction:row; }
      .img-actions button { flex:1; }
      .img-hint { max-width:100%; }
    }
  `]
})
export class ProdottoDialogComponent implements OnInit {
  private snack = inject(MatSnackBar);
  i18n = inject(I18nService);
  prezzoFmt = inject(PrezzoFormatService);
  form: FormGroup;
  categorie: CategoriaProdotto[] = [];
  unitaMisura: UnitaMisura[] = [];
  aliquoteIva: AliquotaIva[] = [];
  varianti: { id?: number; taglia: string; colore: string; quantita: number; barcode: string }[] = [];
  fornitori: (ProdottoFornitore & { cercaFornitore?: string })[] = [];
  fornitoriList: Fornitore[] = [];
  codiciAlias: CodiceAlias[] = [];
  /** Codici già in uso dagli ALTRI prodotti (minuscoli), per il controllo di unicità. */
  private codiciUsati = new Set<string>();

  /** Il codice è univoco: segnalo lo scontro mentre si digita, non al salvataggio. */
  private codiceDuplicato(c: AbstractControl) {
    const v = (c.value ?? '').toString().trim().toLowerCase();
    return v && this.codiciUsati.has(v) ? { duplicato: true } : null;
  }

  /** Immagine prodotto (data URL). Caricata a parte: la lista non la include. */
  immagine = '';
  immagineLoading = false;
  /** False finché l'immagine del prodotto in modifica non è arrivata dal server:
   *  evita che un salvataggio "veloce" la sovrascriva con il valore vuoto. */
  private immaginePronta = true;

  @ViewChild('codiceInput') codiceInput?: ElementRef<HTMLInputElement>;
  tabIndex = 0;
  imgDragOver = false;
  creatiCount = 0;
  savingNext = false;
  prezzoMode: 'netto' | 'ivato' = (localStorage.getItem('prodotto-prezzo-mode') as 'netto' | 'ivato') ?? 'netto';
  prezzoInput: number | null = null;
  prezzoAcquistoInput: number | null = null;
  ricaricoInput: number | null = null;

  get totaleVarianti() { return this.varianti.reduce((s, v) => s + (v.quantita || 0), 0); }

  get margineEuro(): number {
    const v = +(this.form.get('prezzo')?.value ?? 0);
    const a = +(this.form.get('prezzoAcquisto')?.value ?? 0);
    return v - a;
  }

  get margine(): number | null {
    const v = +(this.form.get('prezzo')?.value ?? 0);
    const a = +(this.form.get('prezzoAcquisto')?.value ?? 0);
    if (!v || !a) return null;
    return ((v - a) / v) * 100;
  }

  private syncRicaricoDisplay() {
    const v = +(this.form.get('prezzo')?.value ?? 0);
    const a = +(this.form.get('prezzoAcquisto')?.value ?? 0);
    this.ricaricoInput = a > 0 && v > 0 ? +(((v - a) / a) * 100).toFixed(1) : null;
  }

  onRicaricoChange(val: number | null) {
    const a = +(this.form.get('prezzoAcquisto')?.value ?? 0);
    if (val == null || isNaN(+val) || a <= 0) return;
    const net = +(a * (1 + +val / 100)).toFixed(this.prezzoFmt.decimali());
    this.form.get('prezzo')?.setValue(Math.max(0, net));
    this.syncPrezziDisplay();
  }

  prezzoIvato(field: 'prezzo' | 'prezzoAcquisto'): number {
    const net = +(this.form.get(field)?.value ?? 0);
    const iva = +(this.form.get('iva')?.value ?? 0);
    return +(net * (1 + iva / 100)).toFixed(this.prezzoFmt.decimali());
  }

  /** Riallinea i campi visibili (prezzoInput/prezzoAcquistoInput) al netto salvato
   *  nel form, secondo la modalità corrente. Da chiamare quando cambiano modalità
   *  o IVA, NON a ogni tasto (altrimenti il cursore salterebbe). */
  private syncPrezziDisplay() {
    const iva = +(this.form.get('iva')?.value ?? 0);
    const dec = this.prezzoFmt.decimali();
    const toDisplay = (net: any): number | null => {
      if (net == null || net === '') return null;
      const n = +net;
      return this.prezzoMode === 'ivato' ? +(n * (1 + iva / 100)).toFixed(dec) : +n.toFixed(dec);
    };
    this.prezzoInput = toDisplay(this.form.get('prezzo')?.value);
    this.prezzoAcquistoInput = toDisplay(this.form.get('prezzoAcquisto')?.value);
    this.syncRicaricoDisplay();
  }

  /** L'utente ha digitato un prezzo (nella modalità corrente): lo riporto a netto
   *  e lo salvo nel form, senza ritoccare il campo visibile (niente salti cursore). */
  onPrezzoModelChange(field: 'prezzo' | 'prezzoAcquisto', val: number | null) {
    if (val == null || isNaN(+val)) {
      this.form.get(field)?.setValue(field === 'prezzo' ? 0 : null);
      this.syncRicaricoDisplay();
      return;
    }
    const iva = +(this.form.get('iva')?.value ?? 0);
    const net = this.prezzoMode === 'ivato' ? +val / (1 + iva / 100) : +val;
    this.form.get(field)?.setValue(+net.toFixed(this.prezzoMode === 'ivato' ? 6 : this.prezzoFmt.decimali()));
    this.syncRicaricoDisplay();
  }

  onPrezzoModeChange(mode: 'netto' | 'ivato') {
    this.prezzoMode = mode;
    localStorage.setItem('prodotto-prezzo-mode', mode);
    this.syncPrezziDisplay();
  }

  constructor(
    private fb: FormBuilder,
    private ds: DataService,
    private dialog: MatDialog,
    private confirm: ConfirmService,
    public dialogRef: MatDialogRef<ProdottoDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: Prodotto | null
  ) {
    this.form = this.fb.group({
      categoria:    [data?.categoria ?? ''],
      codice:          [data?.codice ?? '', [Validators.required, (c: AbstractControl) => this.codiceDuplicato(c)]],
      barcode:         [data?.barcode ?? ''],
      unitaMisura:  [data?.unitaMisura ?? 'pz'],
      prezzo:         [data?.prezzo ?? 0, [Validators.min(0)]],
      prezzoAcquisto: [data?.prezzoAcquisto ?? null, [Validators.min(0)]],
      iva:            [data?.iva ?? 22, [Validators.min(0), Validators.max(100)]],
      // Giacenza: ammessi valori negativi (sotto scorta / venduto in attesa di
      // carico). Nessun min(0), altrimenti un prodotto già negativo non si salva.
      quantita:     [data?.quantita ?? 0],
      sogliaMinima: [data?.sogliaMinima || null, [Validators.min(0)]],
      descrizione:  [data?.descrizione ?? ''],
      haVarianti:   [data?.haVarianti ?? false],
      peso:         [data?.peso ?? null, [Validators.min(0)]],
      dimensioni:   [data?.dimensioni ?? ''],
    });
    this.immagine = data?.immagine ?? '';
    this.immaginePronta = !data?.id || data?.immagine !== undefined;
    // Inizializza i campi prezzo mostrati (modalità netto/ivato corrente).
    this.syncPrezziDisplay();
  }

  ngOnInit() {
    // Il codice è l'identificativo dell'articolo e deve essere unico: me li carico
    // per dirlo subito sotto al campo, invece di far scoprire lo scontro al salva
    // (il rifiuto vero resta comunque quello del server).
    this.ds.getProdotti().subscribe(list => {
      this.codiciUsati = new Set(
        list.filter(p => p.id !== this.data?.id).map(p => (p.codice ?? '').trim().toLowerCase()),
      );
      this.form.get('codice')?.updateValueAndValidity();
    });
    // Se cambia l'IVA (anche per scelta categoria) il prezzo ivato mostrato cambia:
    // riallineo i campi visibili. Il netto salvato nel form resta lo stesso.
    this.form.get('iva')?.valueChanges.subscribe(() => this.syncPrezziDisplay());
    this.ds.getCategorieProdotto().subscribe(c => {
      this.categorie = c;
      this.form.get('categoria')?.valueChanges.subscribe(catNome => {
        if (!catNome) return;
        const cat = this.categorie.find(x => x.nome === catNome);
        if (cat?.aliquotaIvaId) {
          const aliq = this.aliquoteIva.find(a => a.id === cat.aliquotaIvaId);
          if (aliq) this.form.get('iva')?.setValue(aliq.valore);
        }
      });
    });
    this.ds.getUnitaMisura().subscribe(u => this.unitaMisura = u);
    this.ds.getAliquoteIva().subscribe(a => this.aliquoteIva = a.filter(x => x.attiva));
    this.ds.getFornitori().subscribe(f => this.fornitoriList = selezionabili(f, this.data?.fornitoreIdPreferito));
    if (this.data?.id && this.data.haVarianti) {
      this.ds.getProdottoVarianti(this.data.id).subscribe(v => this.varianti = v);
    } else if (this.data?.varianti?.length) {
      // Duplicazione: precarico le varianti del prodotto sorgente (come nuove, senza id/barcode).
      this.varianti = this.data.varianti.map(v => ({ taglia: v.taglia, colore: v.colore, quantita: v.quantita, barcode: '' }));
    }
    if (this.data?.id && !this.immaginePronta) {
      if (this.data.haImmagine === false) {
        this.immaginePronta = true;   // il prodotto non ha immagine: niente da scaricare
      } else {
        // L'immagine non viaggia nella lista: la recupero dal dettaglio.
        this.ds.getProdotto(this.data.id).subscribe({
          next: p => { this.immagine = p.immagine || ''; this.immaginePronta = true; },
          error: () => { this.immaginePronta = true; },
        });
      }
    }
    if (this.data?.id) {
      this.ds.getProdottoFornitori(this.data.id).subscribe(f =>
        this.fornitori = f.map(x => ({ ...x, cercaFornitore: x.fornitoreNome ?? '' })));
      this.ds.getCodiciAlias(this.data.id).subscribe(a => this.codiciAlias = a);
    } else if (this.data?.fornitori?.length) {
      // Duplicazione: precarico i fornitori del prodotto sorgente (come nuovi, senza id).
      this.fornitori = this.data.fornitori.map(x => ({
        fornitoreId: x.fornitoreId, codiceFornitore: x.codiceFornitore ?? '',
        prezzoAcquisto: x.prezzoAcquisto ?? null, predefinito: x.predefinito,
        cercaFornitore: x.fornitoreNome ?? '',
      }));
    }
  }

  /** Ricerca "a token" tra i fornitori: ogni parola deve comparire in nome, P.IVA o città. */
  filtraFornitori(text?: string): Fornitore[] {
    const tokens = (text ?? '').toString().toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return this.fornitoriList;
    return this.fornitoriList.filter(f => {
      const hay = `${f.ragioneSociale ?? ''} ${f.pIva ?? ''} ${f.citta ?? ''}`.toLowerCase();
      return tokens.every(t => hay.includes(t));
    });
  }

  onFornitorePick(f: ProdottoFornitore & { cercaFornitore?: string }, fo: Fornitore) {
    f.fornitoreId = fo.id ?? null;
    f.cercaFornitore = fo.ragioneSociale;
  }

  /** Al blur riallinea il testo mostrato al fornitore effettivamente selezionato (evita testo "orfano"). */
  syncFornitoreText(f: ProdottoFornitore & { cercaFornitore?: string }) {
    setTimeout(() => {
      const fo = this.fornitoriList.find(x => x.id === f.fornitoreId);
      f.cercaFornitore = fo?.ragioneSociale ?? '';
    }, 200);
  }

  async removeCodiceAlias(a: CodiceAlias) {
    const msg = a.fornitoreNome
      ? this.i18n.t('prodotti.msg.confermaRimuoviAliasConFornitore', { codice: a.codice, fornitore: a.fornitoreNome })
      : this.i18n.t('prodotti.msg.confermaRimuoviAliasSenzaFornitore', { codice: a.codice });
    if (!await this.confirm.delete(msg)) return;
    this.ds.deleteCodiceAlias(a.id).subscribe({
      next: () => { this.codiciAlias = this.codiciAlias.filter(x => x.id !== a.id); },
      error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' }),
    });
  }

  addVariante() { this.varianti.push({ taglia: '', colore: '', quantita: 0, barcode: '' }); }
  removeVariante(i: number) { this.varianti.splice(i, 1); }

  addFornitore() {
    this.fornitori.push({ fornitoreId: null, codiceFornitore: '', prezzoAcquisto: null, predefinito: this.fornitori.length === 0, cercaFornitore: '' });
  }
  removeFornitore(i: number) {
    const wasPref = this.fornitori[i]?.predefinito;
    this.fornitori.splice(i, 1);
    if (wasPref && this.fornitori.length) this.fornitori[0].predefinito = true;
  }
  setPredefinito(i: number) { this.fornitori.forEach((f, idx) => f.predefinito = idx === i); }

  scannerBarcode() {
    const ref = this.dialog.open(BarcodeScannerDialogComponent, { width: '480px', maxWidth: '95vw' });
    ref.afterClosed().subscribe((code: string | null | undefined) => {
      if (code) this.form.patchValue({ barcode: code });
    });
  }

  // ── Immagine prodotto (file picker, drag & drop e incolla da appunti) ─────
  onImmagineSelected(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.caricaFileImmagine(file);
  }

  onImgDragOver(e: DragEvent) {
    e.preventDefault();
    this.imgDragOver = true;
  }

  onImgDrop(e: DragEvent) {
    e.preventDefault();
    this.imgDragOver = false;
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) this.caricaFileImmagine(file);
  }

  @HostListener('paste', ['$event'])
  onDialogPaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) { this.caricaFileImmagine(file); break; }
      }
    }
  }

  @HostListener('keydown', ['$event'])
  onDialogKeydown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      this.save();
    }
  }

  private caricaFileImmagine(file: File) {
    this.immagineLoading = true;
    const reader = new FileReader();
    reader.onload = () => this.ridimensionaImmagine(reader.result as string);
    reader.onerror = () => { this.immagineLoading = false; };
    reader.readAsDataURL(file);
  }

  /** Ridimensiona a max 900px sul lato lungo e comprime in JPEG su fondo bianco
   *  (le foto originali da fotocamera sarebbero troppo pesanti per il DB). */
  private ridimensionaImmagine(dataUrl: string) {
    const img = new Image();
    img.onload = () => {
      const MAX = 900;
      const scale = Math.min(1, MAX / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      this.immagine = canvas.toDataURL('image/jpeg', 0.85);
      this.immaginePronta = true;
      this.immagineLoading = false;
    };
    img.onerror = () => { this.immagineLoading = false; };
    img.src = dataUrl;
  }

  rimuoviImmagine() { this.immagine = ''; this.immaginePronta = true; }

  private buildPayload() {
    const fornitori = this.fornitori.map(({ cercaFornitore, ...rest }) => rest);
    return {
      ...this.data, ...this.form.value, varianti: this.varianti, fornitori,
      ...(this.immaginePronta ? { immagine: this.immagine } : {}),
    };
  }

  closeDialog() {
    this.dialogRef.close(this.creatiCount > 0 ? { __refreshOnly: true } : undefined);
  }

  saveAndNew() {
    if (this.form.invalid || this.savingNext || this.data?.id) return;
    this.savingNext = true;
    const payload = this.buildPayload();
    this.ds.createProdotto(payload).subscribe({
      next: () => {
        this.savingNext = false;
        this.creatiCount++;
        const savedCode = (payload.codice ?? '').trim().toLowerCase();
        if (savedCode) this.codiciUsati.add(savedCode);
        const keepCat = this.form.value.categoria;
        const keepIva = this.form.value.iva;
        const keepUm = this.form.value.unitaMisura;
        this.form.reset({
          categoria: keepCat, codice: '', barcode: '', unitaMisura: keepUm,
          prezzo: 0, prezzoAcquisto: null, iva: keepIva, quantita: 0,
          sogliaMinima: null, descrizione: '', haVarianti: false, peso: null, dimensioni: '',
        });
        this.varianti = [];
        this.fornitori = [];
        this.immagine = '';
        this.immaginePronta = true;
        this.tabIndex = 0;
        this.syncPrezziDisplay();
        this.snack.open(this.i18n.t('prodotti.msg.salvato'), '', { duration: 1800 });
        setTimeout(() => this.codiceInput?.nativeElement?.focus(), 60);
      },
      error: e => {
        this.savingNext = false;
        this.snack.open(e?.error?.error || e?.message || this.i18n.t('comune.erroreOperazione'), 'OK', { duration: 4000, panelClass: 'snack-error' });
      },
    });
  }

  save() {
    if (this.form.valid) {
      this.dialogRef.close(this.buildPayload());
    }
  }
}

// ── Rettifica giacenza (rapida) ──────────────────────────────────────────────
@Component({
  selector: 'app-rettifica-giacenza-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatIconModule, TPipe],
  template: `
    <mat-dialog-content style="min-width:360px">
      <div class="dialog-hero">
        <div class="dialog-hero-icon"><mat-icon>category</mat-icon></div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">{{ 'prodotti.rettifica.title' | t }}</span>
          <span class="dialog-hero-sub">{{ 'prodotti.rettifica.sub' | t }}</span>
        </div>
      </div>
      <p style="margin:0 0 4px;font-weight:600">{{ data.prodotto.codice }}</p>
      <p style="margin:0 0 16px;font-size:13px;color:var(--text-tertiary,#94a3b8)">
        {{ 'prodotti.rettifica.giacenzaAttuale' | t:{ q: data.prodotto.quantita ?? 0, um: data.prodotto.unitaMisura || '' } }}
      </p>
      <mat-form-field appearance="outline" style="width:100%">
        <mat-label>{{ 'prodotti.rettifica.nuovaGiacenza' | t }}</mat-label>
        <input matInput type="number" [step]="step" [min]="0" [(ngModel)]="nuova"
               (keyup.enter)="save()" autofocus>
        <span matTextSuffix>{{ data.prodotto.unitaMisura || 'pz' }}</span>
        <!-- Il delta sta nell'hint, il cui spazio sotto il campo è già riservato:
             comparendo non allunga il dialog, che essendo centrato spostava in
             alto il campo (e le freccette) a ogni click. -->
        @if (nuova !== null && delta !== 0) {
          <mat-hint [style.color]="delta > 0 ? '#16a34a' : '#dc2626'">
            <mat-icon style="font-size:14px;width:14px;height:14px;vertical-align:middle">{{ delta > 0 ? 'arrow_upward' : 'arrow_downward' }}</mat-icon>
            {{ 'prodotti.rettifica.deltaNote' | t:{ sign: (delta > 0 ? '+' : ''), delta } }}
          </mat-hint>
        }
      </mat-form-field>
      <mat-form-field appearance="outline" style="width:100%">
        <mat-label>{{ 'prodotti.rettifica.motivo' | t }}</mat-label>
        <input matInput [(ngModel)]="note" [placeholder]="'prodotti.rettifica.motivoPlaceholder' | t">
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'prodotti.rettifica.annulla' | t }}</button>
      <button mat-flat-button color="primary" (click)="save()" [disabled]="nuova === null">{{ 'prodotti.rettifica.salva' | t }}</button>
    </mat-dialog-actions>`
})
export class RettificaGiacenzaDialogComponent {
  nuova: number | null = null;
  note = '';
  constructor(
    public dialogRef: MatDialogRef<RettificaGiacenzaDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: { prodotto: Prodotto }
  ) { this.nuova = data.prodotto.quantita ?? 0; }
  /** L'unità del prodotto è frazionabile (kg, lt…)? Determina lo step dell'input. */
  get frazionabile(): boolean { return unitaFrazionabile(this.data.prodotto.unitaMisura); }
  get step(): number { return stepPerUnita(this.data.prodotto.unitaMisura); }
  // Arrotondato: 5,001 − 5 in virgola mobile fa 0,000999…
  get delta(): number { return +((this.nuova ?? 0) - (this.data.prodotto.quantita ?? 0)).toFixed(3); }
  save() {
    if (this.nuova === null) return;
    // Arrotonda in modo coerente con l'unità: per i pezzi niente decimali.
    const q = arrotondaPerUnita(this.nuova, this.data.prodotto.unitaMisura);
    this.dialogRef.close({ quantita: q, note: this.note });
  }
}

// ── Component ────────────────────────────────────────────────────────────────
