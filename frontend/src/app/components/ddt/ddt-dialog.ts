import { inject, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, AfterViewInit, OnDestroy, Inject, ViewChild, ViewChildren, QueryList, ElementRef, HostListener, DestroyRef } from '@angular/core';
import { AvvisoGuadagnoComponent } from '../shared/avviso-guadagno';
import { PortaTotaleComponent } from '../shared/porta-totale';
import { AvvisoGuadagnoService } from '../../services/avviso-guadagno.service';
import { CostiService } from '../../services/costi.service';
import { DocProssimoPassoComponent, DocSoggettoComponent, SoggettoDocumento, fuocoIniziale, fuocoSulleRighe } from '../shared/documento-guidato';
import { DraftService } from '../../services/draft.service';
import { RIGHE_STYLES } from '../shared/righe-styles';
import { ConfirmService } from '../shared/confirm-dialog';
import { creaClienteRapido, creaFornitoreRapido } from '../../utils/crea-anagrafica-rapida';
import { EmptyStateComponent } from '../shared/empty-state';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, FormControl, Validators } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialog, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatPaginatorModule, MatPaginator } from '@angular/material/paginator';
import { MatTabsModule } from '@angular/material/tabs';
import { SelectionModel } from '@angular/cdk/collections';
import { DragDropModule, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { DataService } from '../../services/data.service';
import { PrintService } from '../../services/print.service';
import { ExcelService, ExcelColumn } from '../../services/excel.service';
import { ExportMenuComponent } from '../shared/export-menu';
import { ViewStateService } from '../../services/view-state.service';

import { Ddt, Fattura, Cliente, ClienteEsposizione, Fornitore, ClienteIndirizzo, Prodotto, RigaDocumento, UnitaMisura, NotaRapida, NotificheConfig, Commessa } from '../../models';
import { consumePrefill } from '../../utils/nav-prefill';
import { findProdottoByCodice } from '../../utils/prodotto-match';
import { scrollFocusLastRiga } from '../../utils/scroll';
import { numeroUnivocoValidator, setNumeriEsistenti } from '../../utils/numero-univoco';
import { docRigaTotale, prezzoNettoDaInput, imponibileRighe, num, prezzoPerInput } from '../../utils/doc-calc';
import { ProdottoPickerComponent, ProdottoPick } from '../shared/prodotto-picker';
import { creaProdottoDaRiga } from '../../utils/crea-prodotto-da-riga';
import { FatturaDialogComponent } from '../fatture/fatture';
import { DocInfoDialogComponent, DocInfoData } from '../shared/doc-info-dialog';
import { AvvisoInsolutiService } from '../../services/avviso-insoluti.service';
import { EmailDialogComponent } from '../shared/email-dialog';
import { CopiaRigheDialogComponent, CopiaRigheDialogData } from '../shared/copia-righe-dialog';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { DocLockService } from '../../services/doc-lock.service';
import { DocumentDirtyService } from '../../services/document-dirty.service';
import { TableKeyboardNavDirective } from '../shared/table-keyboard-nav.directive';
import { I18nService } from '../../services/i18n.service';
import { PrezzoFormatService } from '../../services/prezzo-format.service';
import { TPipe } from '../../pipes/t.pipe';
import { TnPipe } from '../../pipes/tn.pipe';
import { anagraficaDaInvio, cercaAnagrafiche, selezionabili } from '../../utils/anagrafiche';
import { righeDaSalvare } from '../../utils/righe-documento';
import { IvaDocumento } from '../../utils/iva-documento';
import { gestitoAScorta, quantitaScaricate, avvisoScorta, AvvisoScorta, conScarico, scaricoAlCambio } from '../../utils/scorta';
import { isoOggi, isoOraLocale } from '../../utils/data-locale';
import { RigheSintesiComponent, RigheDocumenti } from '../shared/righe-sintesi';
import { ChiusuraProtettaService } from '../../services/chiusura-protetta.service';

@Component({
  selector: 'app-ddt-dialog',
  standalone: true,
  imports: [
    DocSoggettoComponent, DocProssimoPassoComponent, PortaTotaleComponent, AvvisoGuadagnoComponent,
    CommonModule, FormsModule, ReactiveFormsModule, MatDialogModule,
    MatFormFieldModule, MatInputModule, MatButtonModule, MatSelectModule,
    MatAutocompleteModule, MatTableModule, MatIconModule,
    MatButtonToggleModule, MatMenuModule, MatTabsModule, MatTooltipModule, MatProgressSpinnerModule,
    MatCheckboxModule, DragDropModule, TPipe,
  ],
  template: `
    <mat-dialog-content>
      <div class="dialog-hero">
        <div class="dialog-hero-icon">
          <mat-icon>local_shipping</mat-icon>
        </div>
        <div class="dialog-hero-text">
          <span class="dialog-hero-title">
            {{ data?.id ? i18n.t('ddt.dialog.titoloEsistente', { numero: data?.numero || '' }) : ('ddt.nuovo' | t) }}
            @if (data?.id && locked) {
              <span class="dialog-lock-chip"><mat-icon>lock</mat-icon>{{ 'fatture.dialog.bloccato' | t }}</span>
            }
          </span>
          <span class="dialog-hero-sub">{{ (data?.id ? 'ddt.dialog.subEsistente' : 'ddt.dialog.subNuovo') | t }}</span>
        </div>
        @if (data?.id) {
          <button mat-icon-button type="button"
                  class="dialog-lock-btn"
                  [class.is-locked]="locked"
                  [class.is-unlocked]="!locked"
                  [matTooltip]="(locked ? 'fatture.dialog.tooltipBloccato' : 'fatture.dialog.tooltipSbloccato') | t" [attr.aria-label]="(locked ? 'fatture.dialog.tooltipBloccato' : 'fatture.dialog.tooltipSbloccato') | t"
                  (click)="toggleLock()">
            <mat-icon>{{ locked ? 'lock' : 'lock_open' }}</mat-icon>
          </button>
        }
      </div>

      <div [class.doc-locked-content]="locked" (click)="onLockedClick($event)">

      <mat-tab-group [(selectedIndex)]="tabIndex">

        <!-- ── TAB 1: Documento ──────────────────────────────────── -->
        <mat-tab [label]="'fatture.dialog.tabDocumento' | t">
          <div class="doc-form">

            <div class="form-section is-primary">
              <div class="form-section-header"><mat-icon>person</mat-icon><span>{{ 'fatture.dialog.intestazione' | t }}</span></div>
              <mat-button-toggle-group [value]="tipoControparte" (change)="setTipoControparte($event.value)"
                                       [hideSingleSelectionIndicator]="true" class="tipo-controparte-toggle"
                                       [disabled]="locked || !isNew" style="margin-bottom:12px">
                <mat-button-toggle value="CLIENTE"><mat-icon>person</mat-icon> {{ 'ddt.dialog.toggleCliente' | t }}</mat-button-toggle>
                <mat-button-toggle value="FORNITORE"><mat-icon>local_shipping</mat-icon> {{ 'ddt.dialog.toggleFornitoreReso' | t }}</mat-button-toggle>
              </mat-button-toggle-group>
              <div class="doc-field-grid" [formGroup]="documentoForm">
                @if (tipoControparte === 'CLIENTE') {
                  <mat-form-field class="campo-soggetto">
                    <mat-label>{{ 'fatture.dialog.cliente' | t }}</mat-label>
                    <input matInput [matAutocomplete]="autoCliente" [formControl]="clienteCtrl"
                           (keyup.enter)="autoSelectCliente()" [placeholder]="'preventivi.dialog.cercaClientePh' | t"
                           [class.input-error]="submitted && !hasCliente">
                    <mat-icon matSuffix>search</mat-icon>
                    <mat-autocomplete #autoCliente="matAutocomplete" [displayWith]="displayCliente" (optionSelected)="$event.option.value && vaiAlleRighe()">
                      @for (c of filteredClienti; track c.id) {
                        <mat-option [value]="c" class="opt-due-righe">
                          <span class="opt-titolo">{{ c.ragioneSociale }}</span>
                          @if (c.pIva || c.citta) {
                            <span class="opt-sub">{{ c.pIva }}{{ c.pIva && c.citta ? ' · ' : '' }}{{ c.citta }}</span>
                          }
                        </mat-option>
                      }
                      <mat-option class="opt-crea-nuovo" [value]="null" (onSelectionChange)="$event.isUserInput && creaClienteAlVolo()">
                        <mat-icon>person_add</mat-icon>
                        {{ testoRicercaCliente ? ('documento.creaClienteNome' | t:{ nome: testoRicercaCliente }) : ('clienti.dialog.new' | t) }}
                      </mat-option>
                    </mat-autocomplete>
                    @if (submitted && !hasCliente) {
                      <mat-error>{{ 'fatture.dialog.selezionaCliente' | t }}</mat-error>
                    }
                  </mat-form-field>
                  <app-doc-soggetto [soggetto]="soggettoDi(clienteCtrl.value)" />
                } @else {
                  <mat-form-field class="campo-soggetto">
                    <mat-label>{{ 'ddt.dialog.fornitoreReq' | t }}</mat-label>
                    <input matInput [matAutocomplete]="autoFornitore" [formControl]="fornitoreCtrl"
                           (keyup.enter)="autoSelectFornitore()" [placeholder]="'ddt.dialog.cercaFornitorePh' | t"
                           [class.input-error]="submitted && !hasFornitore">
                    <mat-icon matSuffix>search</mat-icon>
                    <mat-autocomplete #autoFornitore="matAutocomplete" [displayWith]="displayFornitore" (optionSelected)="$event.option.value && vaiAlleRighe()">
                      @for (f of filteredFornitori; track f.id) {
                        <mat-option [value]="f" class="opt-due-righe">
                          <span class="opt-titolo">{{ f.ragioneSociale }}</span>
                          @if (f.pIva || f.citta) {
                            <span class="opt-sub">{{ f.pIva }}{{ f.pIva && f.citta ? ' · ' : '' }}{{ f.citta }}</span>
                          }
                        </mat-option>
                      }
                      <mat-option class="opt-crea-nuovo" [value]="null" (onSelectionChange)="$event.isUserInput && creaFornitoreAlVolo()">
                        <mat-icon>local_shipping</mat-icon>
                        {{ testoRicercaFornitore ? ('documento.creaFornitoreNome' | t:{ nome: testoRicercaFornitore }) : ('fornitori.dialog.new' | t) }}
                      </mat-option>
                    </mat-autocomplete>
                    @if (submitted && !hasFornitore) {
                      <mat-error>{{ 'ddt.dialog.selezionaFornitore' | t }}</mat-error>
                    }
                  </mat-form-field>
                  <app-doc-soggetto [soggetto]="soggettoDi(fornitoreCtrl.value)" />
                }
                <mat-form-field>
                  <mat-label>{{ 'fatture.dialog.numero' | t }}</mat-label>
                  <input matInput formControlName="numero">
                  @if (documentoForm.get('numero')?.hasError('numeroDuplicato')) {
                    <mat-error>{{ 'fatture.dialog.numeroEsistente' | t }}</mat-error>
                  }
                </mat-form-field>
                <mat-form-field>
                  <mat-label>{{ 'fatture.dialog.dataEmissione' | t }}</mat-label>
                  <input matInput type="date" formControlName="dataEmissione">
                </mat-form-field>
                @if (commesse.length) {
                  <mat-form-field>
                    <mat-label>{{ 'commesse.col.commessa' | t }}</mat-label>
                    <mat-select formControlName="commessaId">
                      <mat-option [value]="null">{{ 'commesse.field.nessuna' | t }}</mat-option>
                      @for (cm of commesse; track cm.id) {
                        <mat-option [value]="cm.id">{{ cm.codice }} · {{ cm.nome }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                }
              </div>
              @if (tipoControparte === 'CLIENTE' && fidoSuperato && clienteEsposizione) {
                <div class="fido-doc-banner" [class.is-block]="fidoBloccato">
                  <mat-icon>{{ fidoBloccato ? 'block' : 'warning_amber' }}</mat-icon>
                  <div class="fido-doc-banner-body">
                    <span class="fido-doc-banner-title">
                      {{ (fidoBloccato ? 'fido.banner.bloccatoTitle' : 'fido.banner.superatoTitle') | t }}
                    </span>
                    <span class="fido-doc-banner-sub">
                      {{ 'fido.banner.dettaglio' | t:{
                        esposizione: (clienteEsposizione.esposizioneAttuale | currency:'EUR':'symbol':'1.2-2':'it') ?? '',
                        documento: (totale | currency:'EUR':'symbol':'1.2-2':'it') ?? '',
                        nuova: (esposizioneConDocumento | currency:'EUR':'symbol':'1.2-2':'it') ?? '',
                        limite: (clienteEsposizione.fidoMassimo | currency:'EUR':'symbol':'1.2-2':'it') ?? ''
                      } }}
                    </span>
                  </div>
                </div>
              }
            </div>

            <div class="form-section">
              <div class="righe-header">
                <div class="righe-header-title">
                  <span>{{ 'fatture.dialog.righe' | t }}</span>
                  @if (submitted && !hasRighe) {
                    <span class="righe-error"><mat-icon>error_outline</mat-icon> {{ 'fatture.dialog.aggiungiRigaAlmeno' | t }}</span>
                  }
                </div>
                <div class="righe-actions">
                  <mat-button-toggle-group [(ngModel)]="showNetto" [hideSingleSelectionIndicator]="true">
                    <mat-button-toggle [value]="false">{{ 'fatture.dialog.ivato' | t }}</mat-button-toggle>
                    <mat-button-toggle [value]="true">{{ 'fatture.dialog.netto' | t }}</mat-button-toggle>
                  </mat-button-toggle-group>
                  <button mat-stroked-button type="button" (click)="apriCopiaRighe()">
                    <mat-icon>content_copy</mat-icon> {{ 'fatture.dialog.copiaDa' | t }}
                  </button>
                  <button mat-stroked-button type="button" [matMenuTriggerFor]="menuNota">
                    <mat-icon>note_add</mat-icon> {{ 'preventivi.dialog.aggiungiNota' | t }}
                  </button>
                  <mat-menu #menuNota="matMenu">
                    <button mat-menu-item type="button" (click)="addNota('')">
                      <mat-icon>edit_note</mat-icon> {{ 'fatture.dialog.notaLibera' | t }}
                    </button>
                    @if (noteRapideList.length) {
                      <div class="menu-section-label">{{ 'fatture.dialog.noteRapide' | t }}</div>
                      @for (nr of noteRapideList; track nr.id) {
                        <button mat-menu-item type="button" (click)="addNota(nr.testo)">{{ nr.testo }}</button>
                      }
                    }
                  </mat-menu>
                </div>
              </div>
              <div class="righe-scroll">
              <table class="righe-table">
                <thead>
                  <tr>
                    <th class="td-drag"></th>
                    <th class="td-desc">{{ 'fatture.dialog.colCodiceDescrizione' | t }}</th>
                    <th class="td-search"></th>
                    <th class="td-qta">{{ 'fatture.dialog.colQta' | t }}</th>
                    <th class="td-um">{{ 'fatture.dialog.colUm' | t }}</th>
                    <th class="td-prezzo">{{ (showNetto ? 'fatture.dialog.colPrezzoNetto' : 'fatture.dialog.colPrezzoIvato') | t }}</th>
                    <th class="td-history"></th>
                    <th class="td-sconto">{{ 'fatture.dialog.colSconto' | t }}</th>
                    <th class="td-iva">{{ 'preventivi.dialog.colIva' | t }}</th>
                    <th class="td-totale">{{ (showNetto ? 'fatture.dialog.colTotaleNetto' : 'fatture.dialog.colTotaleIvato') | t }}</th>
                    <th class="td-scarico" [title]="'fatture.dialog.scaricoTooltip' | t">{{ 'fatture.dialog.colScarico' | t }}</th>
                    <th class="td-actions"></th>
                  </tr>
                </thead>
                <tbody cdkDropList (cdkDropListDropped)="dropRiga($event)">
                  @for (riga of righe; track $index; let rowIdx = $index) {
                    @if (riga.tipo === 'NOTA') {
                      <tr class="riga-nota" cdkDrag cdkDragPreviewContainer="parent">
                        <td class="td-drag" cdkDragHandle><mat-icon>drag_indicator</mat-icon></td>
                        <td class="td-nota" colspan="10">
                          <input class="riga-input" [(ngModel)]="riga.descrizione" [placeholder]="'fatture.dialog.notaPlaceholder' | t">
                        </td>
                        <td class="td-actions">
                          <button mat-icon-button color="warn" type="button" (click)="removeRiga($index)" [attr.aria-label]="'comune.elimina' | t">
                            <mat-icon>delete</mat-icon>
                          </button>
                        </td>
                      </tr>
                    } @else {
                    <tr cdkDrag cdkDragPreviewContainer="parent">
                      <td class="td-drag" cdkDragHandle><mat-icon>drag_indicator</mat-icon></td>
                      <td class="td-desc">
                        <div class="codice-desc-stack">
                          <input class="riga-input riga-codice" #rigaCodice [(ngModel)]="riga.codiceProdotto" [placeholder]="'fatture.dialog.codicePh' | t" [title]="'comune.codiceRigaAiuto' | t" (keydown.enter)="risolviCodiceRiga($index, $event)" (keydown.f2)="searchProdotto($index)" (keydown.arrowdown)="focusSiblingCodice($event, 1)" (keydown.arrowup)="focusSiblingCodice($event, -1)" (keydown.backspace)="onCodiceBackspace($index, $event)">
                          <input class="riga-input riga-input--desc" [(ngModel)]="riga.descrizione" [placeholder]="'fatture.dialog.descrizionePh' | t">
                        </div>
                      </td>
                      <td class="td-search">
                        <button mat-icon-button type="button" (click)="searchProdotto($index)" [title]="'fatture.dialog.cercaProdotto' | t">
                          <mat-icon>search</mat-icon>
                        </button>
                      </td>
                      <td class="td-qta" [attr.data-label]="'fatture.dialog.colQta' | t"><input class="riga-input" type="number" min="0"
                        [step]="riga.unitaMisura === 'pz' ? 1 : 0.01"
                        [(ngModel)]="riga.quantita" (change)="roundIfPz(riga); verificaScorta(riga)"></td>
                      <td class="td-um" [attr.data-label]="'fatture.dialog.colUm' | t">
                        <select class="riga-input" [(ngModel)]="riga.unitaMisura">
                          <option value="">—</option>
                          @for (u of unitaMisura; track u.id) {
                            <option [value]="u.simbolo">{{ u.simbolo }}</option>
                          }
                        </select>
                      </td>
                      <td class="td-prezzo" [attr.data-label]="(showNetto ? 'fatture.dialog.colPrezzoNetto' : 'fatture.dialog.colPrezzoIvato') | t"><input class="riga-input" type="number" min="0" [step]="prezzoFmt.step()"
                        [value]="prezzoPerInput(riga, showNetto, prezzoFmt.decimali())"
                        (change)="setPrezzoFromInput(riga, $event)"><app-avviso-guadagno [prodottoId]="riga.prodottoId" [prezzo]="riga.prezzo" [sconto]="riga.sconto" [attivo]="tipoControparte === 'CLIENTE'" /></td>
                      <td class="td-history">
                        @if (prezziRecenti[$index]?.length) {
                          <button mat-icon-button type="button" [title]="'fatture.dialog.prezziRecentiClienteTooltip' | t" [matMenuTriggerFor]="menuPrezzi">
                            <mat-icon class="icon-primary">history</mat-icon>
                          </button>
                          <mat-menu #menuPrezzi="matMenu">
                            <div class="menu-section-label">{{ 'fatture.dialog.prezziRecenti' | t }}</div>
                            @for (pr of prezziRecenti[rowIdx]; track $index) {
                              <button mat-menu-item type="button" (click)="usaPrezzo(rowIdx, pr.prezzo, pr.sconto)">
                                <span class="pr-meta">{{ pr.tipo }} {{ pr.numero }} — {{ pr.dataEmissione | date:'dd/MM/yy' }}</span>
                                <b class="pr-value">{{ pr.prezzoEffettivo | currency:'EUR':'symbol':prezzoFmt.digitsInfo():'it' }}</b>
                                @if (pr.sconto) { <span class="pr-discount">(-{{ pr.sconto }}%)</span> }
                              </button>
                            }
                          </mat-menu>
                        }
                        @if (riga.prodottoId) {
                          <button mat-icon-button type="button" [title]="'fatture.dialog.prezziTuttiClientiTooltip' | t" [matMenuTriggerFor]="menuTutti" (click)="loadTuttiPrezzi($index, riga.prodottoId)">
                            <mat-icon class="icon-muted">groups</mat-icon>
                          </button>
                          <mat-menu #menuTutti="matMenu">
                            <div class="menu-section-label">{{ 'fatture.dialog.tuttiClienti' | t }}</div>
                            @if (!tuttiCaricati[$index]) {
                              <div class="menu-empty">{{ 'fatture.dialog.clicPerCaricare' | t }}</div>
                            }
                            @if (tuttiCaricati[$index] && !prezziRecentiTutti[$index]?.length) {
                              <div class="menu-empty">{{ 'fatture.dialog.nessunPrezzoTrovato' | t }}</div>
                            }
                            @for (pr of prezziRecentiTutti[rowIdx] ?? []; track $index) {
                              <button mat-menu-item type="button" (click)="usaPrezzo(rowIdx, pr.prezzo, pr.sconto)">
                                <div>
                                  <span class="pr-meta" style="display:block">{{ pr.clienteNome ?? '' }} · {{ pr.tipo }} {{ pr.numero }} — {{ pr.dataEmissione | date:'dd/MM/yy' }}</span>
                                  <b class="pr-value" style="margin-left:0">{{ pr.prezzoEffettivo | currency:'EUR':'symbol':prezzoFmt.digitsInfo():'it' }}</b>
                                  @if (pr.sconto) { <span class="pr-discount">(-{{ pr.sconto }}%)</span> }
                                </div>
                              </button>
                            }
                          </mat-menu>
                        }
                      </td>
                      <td class="td-sconto" [attr.data-label]="'fatture.dialog.colSconto' | t"><input class="riga-input" type="number" min="0" max="100" step="0.1" [(ngModel)]="riga.sconto" (change)="clampSconto(riga)" placeholder="0"></td>
                      <td class="td-iva" [attr.data-label]="'preventivi.dialog.colIva' | t"><input class="riga-input" type="number" min="0" max="100" step="0.1" [(ngModel)]="riga.iva" (ngModelChange)="riga.codiceIva = ''"></td>
                      <td class="td-totale" [attr.data-label]="'fatture.dialog.totale' | t">
                        {{ rigaTotale(riga) | currency:'EUR':'symbol':'1.2-2':'it' }}
                      </td>
                      <td class="td-scarico" [attr.data-label]="'fatture.dialog.colScarico' | t">
                        @if (riga.prodottoId) {
                          <input type="checkbox" class="riga-check" [(ngModel)]="riga.scaricaMagazzino" (ngModelChange)="verificaScorta(riga)"
                                 [title]="'fatture.dialog.scaricoTooltip' | t">
                        } @else {
                          <input type="checkbox" class="riga-check riga-check--crea" [checked]="false"
                                 (click)="creaProdottoPerRiga($index, $event)"
                                 [matTooltip]="'fatture.dialog.creaProdottoTooltip' | t">
                        }
                      </td>
                      <td class="td-actions">
                        <button mat-icon-button type="button" class="dup-riga-btn" (click)="duplicateRiga($index)"
                                [matTooltip]="'documento.righe.duplicaRiga' | t"
                                [attr.aria-label]="'documento.righe.duplicaRiga' | t">
                          <mat-icon>content_copy</mat-icon>
                        </button>
                        <button mat-icon-button color="warn" type="button" (click)="removeRiga($index)" [attr.aria-label]="'comune.elimina' | t">
                          <mat-icon>delete</mat-icon>
                        </button>
                      </td>
                    </tr>
                    }
                  }
                </tbody>
              </table>
              </div>
              <div class="righe-fondo">
                <button mat-stroked-button color="primary" class="add-riga-btn" type="button" (click)="addRiga()">
                  <mat-icon>add</mat-icon> {{ 'fatture.dialog.aggiungiRiga' | t }}
                </button>
                <span class="suggerimentoRighe">{{ 'documento.righe.suggerimento' | t }}</span>
                <app-porta-totale [righe]="righe" [conRighe]="hasRighe" [bloccato]="locked" [netto]="showNetto" [vendita]="tipoControparte === 'CLIENTE'" />
              </div>
            </div>

            <div class="form-section is-flat" [formGroup]="documentoForm">
              <div class="form-section-header"><mat-icon>notes</mat-icon><span>{{ 'fatture.dialog.noteInterne' | t }}</span></div>
              <mat-form-field>
                <mat-label>{{ 'fatture.dialog.annotazioniInterne' | t }}</mat-label>
                <textarea matInput rows="2" formControlName="note"></textarea>
              </mat-form-field>
            </div>
          </div>
        </mat-tab>

        <!-- ── TAB 2: Dati Trasporto ─────────────────────────────── -->
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon class="tab-lead-icon">local_shipping</mat-icon>
            {{ 'ddt.dialog.tabDatiTrasporto' | t }}
            @if (!trasportoForm.get('dataOraInizioTrasporto')?.value) {
              <mat-icon class="tab-status-icon icon-warning">warning_amber</mat-icon>
            } @else {
              <mat-icon class="tab-status-icon icon-success">check_circle</mat-icon>
            }
          </ng-template>
          <div class="doc-form">
            <form [formGroup]="trasportoForm">

              <div class="form-section is-primary">
                <div class="form-section-header"><mat-icon>local_shipping</mat-icon><span>{{ 'ddt.dialog.sectionTrasporto' | t }}</span></div>
                <div class="doc-field-grid has-2-extra">
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.dataOraInizioTrasporto' | t }}</mat-label>
                    <input matInput type="datetime-local" formControlName="dataOraInizioTrasporto">
                    @if (trasportoForm.get('dataOraInizioTrasporto')?.invalid && trasportoForm.get('dataOraInizioTrasporto')?.touched) {
                      <mat-error>{{ 'ddt.dialog.campoObbligatorio' | t }}</mat-error>
                    }
                  </mat-form-field>
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.causale' | t }}</mat-label>
                    <mat-select formControlName="causaleTrasporto">
                      <mat-option value="Vendita">{{ 'ddt.dialog.causaleOpt.vendita' | t }}</mat-option>
                      <mat-option value="Reso">{{ 'ddt.dialog.causaleOpt.reso' | t }}</mat-option>
                      <mat-option value="C/Riparazione">{{ 'ddt.dialog.causaleOpt.cRiparazione' | t }}</mat-option>
                      <mat-option value="C/Conto lavoro">{{ 'ddt.dialog.causaleOpt.cContoLavoro' | t }}</mat-option>
                      <mat-option value="C/Conto vendita">{{ 'ddt.dialog.causaleOpt.cContoVendita' | t }}</mat-option>
                      <mat-option value="C/Conto visione">{{ 'ddt.dialog.causaleOpt.cContoVisione' | t }}</mat-option>
                      <mat-option value="Omaggio">{{ 'ddt.dialog.causaleOpt.omaggio' | t }}</mat-option>
                      <mat-option value="Campioni">{{ 'ddt.dialog.causaleOpt.campioni' | t }}</mat-option>
                      <mat-option value="Esposizione">{{ 'ddt.dialog.causaleOpt.esposizione' | t }}</mat-option>
                    </mat-select>
                  </mat-form-field>
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.porto' | t }}</mat-label>
                    <mat-select formControlName="porto">
                      <mat-option value="Franco">{{ 'ddt.dialog.portoOpt.franco' | t }}</mat-option>
                      <mat-option value="Assegnato">{{ 'ddt.dialog.portoOpt.assegnato' | t }}</mat-option>
                      <mat-option value="Reso">{{ 'ddt.dialog.portoOpt.reso' | t }}</mat-option>
                    </mat-select>
                  </mat-form-field>
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.aspettoBeni' | t }}</mat-label>
                    <mat-select formControlName="aspettoBeni">
                      <mat-option value="">{{ 'fatture.dialog.nonSpecificato' | t }}</mat-option>
                      <mat-option value="A vista">{{ 'ddt.dialog.aspettoOpt.aVista' | t }}</mat-option>
                      <mat-option value="Scatole">{{ 'ddt.dialog.aspettoOpt.scatole' | t }}</mat-option>
                      <mat-option value="Bancali">{{ 'ddt.dialog.aspettoOpt.bancali' | t }}</mat-option>
                      <mat-option value="Pallet">{{ 'ddt.dialog.aspettoOpt.pallet' | t }}</mat-option>
                      <mat-option value="Sacchi">{{ 'ddt.dialog.aspettoOpt.sacchi' | t }}</mat-option>
                      <mat-option value="Rotoli">{{ 'ddt.dialog.aspettoOpt.rotoli' | t }}</mat-option>
                      <mat-option value="Fusti">{{ 'ddt.dialog.aspettoOpt.fusti' | t }}</mat-option>
                      <mat-option value="Colli">{{ 'ddt.dialog.aspettoOpt.colli' | t }}</mat-option>
                      <mat-option value="Sfuso">{{ 'ddt.dialog.aspettoOpt.sfuso' | t }}</mat-option>
                    </mat-select>
                  </mat-form-field>
                </div>
              </div>

              <div class="form-section">
                <div class="form-section-header"><mat-icon>inventory_2</mat-icon><span>{{ 'ddt.dialog.sectionColliPeso' | t }}</span></div>
                <div class="form-row colli-row">
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.numeroColli' | t }}</mat-label>
                    <input matInput type="number" min="0" formControlName="numeroColli">
                    <mat-hint>{{ i18n.t('ddt.dialog.hintSommaQuantita', { n: totalQuantita }) }}</mat-hint>
                  </mat-form-field>
                  <button mat-stroked-button type="button" class="colli-calc-btn" (click)="calcolaColli()"
                          [matTooltip]="'ddt.dialog.calcolaDaRigheTooltip' | t">
                    <mat-icon>calculate</mat-icon> {{ 'ddt.dialog.calcolaDaRighe' | t }}
                  </button>
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.pesoLordo' | t }}</mat-label>
                    <input matInput type="number" min="0" step="0.01" formControlName="pesoLordo">
                    @if (pesoCalcolato !== null) {
                      <mat-hint>{{ i18n.t('ddt.dialog.hintDaiPesiProdotto', { n: (pesoCalcolato | number:'1.0-2') ?? '' }) }}</mat-hint>
                    }
                  </mat-form-field>
                  <button mat-stroked-button type="button" class="colli-calc-btn" (click)="calcolaPeso()"
                          [matTooltip]="'ddt.dialog.calcolaDaiPesiTooltip' | t">
                    <mat-icon>scale</mat-icon> {{ 'ddt.dialog.calcolaDaiPesi' | t }}
                  </button>
                </div>
              </div>

              <div class="form-section">
                <div class="form-section-header"><mat-icon>place</mat-icon><span>{{ 'ddt.dialog.sectionDestinazione' | t }}</span></div>
                <div class="form-row">
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.incaricatoTrasporto' | t }}</mat-label>
                    <mat-select formControlName="incaricatoTrasporto">
                      <mat-option value="Mittente">{{ 'ddt.dialog.incaricatoOpt.mittente' | t }}</mat-option>
                      <mat-option value="Destinatario">{{ 'ddt.dialog.incaricatoOpt.destinatario' | t }}</mat-option>
                      <mat-option value="Corriere">{{ 'ddt.dialog.incaricatoOpt.corriere' | t }}</mat-option>
                    </mat-select>
                  </mat-form-field>
                  @if (trasportoForm.get('incaricatoTrasporto')?.value === 'Corriere') {
                    <mat-form-field>
                      <mat-label>{{ 'ddt.dialog.nomeCorriere' | t }}</mat-label>
                      <input matInput formControlName="vettore" [placeholder]="'ddt.dialog.nomeCorrierePh' | t">
                    </mat-form-field>
                  }
                </div>

                @if (indirizziCliente.length) {
                  <mat-form-field>
                    <mat-label>{{ 'ddt.dialog.destinazioneSalvata' | t }}</mat-label>
                    <mat-select [(ngModel)]="destinazioneId" [ngModelOptions]="{standalone:true}" (ngModelChange)="onDestinazioneChange($event)">
                      <mat-option [value]="null">{{ 'ddt.dialog.indirizzoPrincipale' | t }}</mat-option>
                      @for (addr of indirizziCliente; track addr.id) {
                        <mat-option [value]="addr.id">{{ addr.nome }} — {{ [addr.via, addr.cap, addr.citta].filter(v => !!v).join(', ') }}</mat-option>
                      }
                      <mat-option [value]="-1">{{ 'ddt.dialog.altraDestinazione' | t }}</mat-option>
                    </mat-select>
                  </mat-form-field>
                }
                <mat-form-field>
                  <mat-label>{{ 'ddt.dialog.destinazioneDiversa' | t }}</mat-label>
                  <input matInput formControlName="destinazioneDiversa" [placeholder]="'ddt.dialog.destinazioneDiversaPh' | t">
                </mat-form-field>

                <mat-form-field>
                  <mat-label>{{ 'ddt.dialog.noteTrasporto' | t }}</mat-label>
                  <textarea matInput rows="2" formControlName="noteTrasporto"></textarea>
                </mat-form-field>
              </div>
            </form>
          </div>
        </mat-tab>

      </mat-tab-group>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <div class="doc-totals-strip">
        <div class="totals-item"><span class="totals-label">{{ 'fatture.dialog.imponibile' | t }}</span><span class="totals-value">{{ imponibile | currency:'EUR':'symbol':'1.2-2':'it' }}</span></div>
        <div class="totals-item"><span class="totals-label">{{ 'fatture.dialog.iva' | t }}</span><span class="totals-value">{{ ivaTotal | currency:'EUR':'symbol':'1.2-2':'it' }}</span></div>
        <span class="totals-spacer"></span>
        <div class="totals-grand"><span class="totals-label">{{ 'fatture.dialog.totale' | t }}</span><span class="totals-value">{{ totale | currency:'EUR':'symbol':'1.2-2':'it' }}</span></div>
      </div>
      <mat-checkbox class="ddt-prezzi-check" [(ngModel)]="conPrezzi" (ngModelChange)="conPrezziToccato = true" [ngModelOptions]="{ standalone: true }"
                    [matTooltip]="'ddt.prezziInStampaTooltip' | t">
        {{ 'ddt.prezziInStampa' | t }}
      </mat-checkbox>
      <span style="flex:1"></span>
      <app-doc-prossimo-passo [intestato]="tipoControparte === 'CLIENTE' ? hasCliente : hasFornitore" [testoSoggetto]="tipoControparte === 'CLIENTE' ? 'fatture.dialog.selezionaCliente' : 'ddt.dialog.selezionaFornitore'" [conRighe]="hasRighe" [codici]="codiceInputs" />
      <button mat-button mat-dialog-close>{{ 'fatture.dialog.annulla' | t }}</button>
      <button mat-stroked-button type="button" (click)="anteprima()">
        <mat-icon>visibility</mat-icon> {{ 'documento.anteprima' | t }}
      </button>
      <button mat-stroked-button type="button" (click)="salvaEStampa()"
              [disabled]="locked || documentoForm.get('numero')?.hasError('numeroDuplicato') || salvandoEStampando"
              [matTooltip]="documentoForm.get('numero')?.hasError('numeroDuplicato') ? ('fatture.dialog.numeroEsistente' | t) : (locked ? ('fatture.dialog.sbloccaTooltip' | t) : '')">
        @if (salvandoEStampando) { <mat-spinner diameter="16" style="display:inline-block;vertical-align:middle;margin-right:6px"></mat-spinner> }
        <mat-icon>print</mat-icon> {{ 'fatture.dialog.salvaEStampa' | t }}</button>
      <button mat-flat-button type="button" (click)="save()"
              [disabled]="locked || documentoForm.get('numero')?.hasError('numeroDuplicato')"
              [matTooltip]="documentoForm.get('numero')?.hasError('numeroDuplicato') ? ('fatture.dialog.numeroEsistente' | t) : (locked ? ('fatture.dialog.sbloccaTooltip' | t) : '')">
        <mat-icon>save</mat-icon> {{ 'fatture.dialog.salva' | t }}
      </button>
    </mat-dialog-actions>`,
  styles: [RIGHE_STYLES + `
    /* La scelta sui prezzi sta accanto ai pulsanti di stampa: è lì che serve. */
    mat-dialog-actions { align-items: center; }
    .ddt-prezzi-check { font-size: 13px; margin-right: auto; }
  `]
})
export class DdtDialogComponent implements OnInit, AfterViewInit, OnDestroy {
  private chiusura = inject(ChiusuraProtettaService);
  i18n = inject(I18nService);
  prezzoFmt = inject(PrezzoFormatService);

  private documentDirty = inject(DocumentDirtyService);

  /** Ogni modifica utente nel dialog (gli eventi input/change bubblano dai campi figli) marca il documento come "sporco". */
  @HostListener('input')
  @HostListener('change')
  onAnyEdit(): void {
    this.documentDirty.setDirty(true);
  }

  ngOnDestroy(): void {
    this.documentDirty.setDirty(false);
  }

  locked = false;
  /**
   * Prezzi nella stampa di QUESTO documento. Parte dall'impostazione
   * dell'azienda (Grafica documenti) e si può cambiare qui per il singolo DDT,
   * che è il momento in cui ci si accorge di volerlo non valorizzato.
   */
  conPrezzi = true;
  /** Impostazione dell'azienda, che vale per i clienti senza una scelta loro. */
  private aziendaConPrezzi = true;
  /** Spunta cambiata a mano in questo documento: cambiare cliente non la ribalta più. */
  conPrezziToccato = false;
  salvandoEStampando = false;
  commesse: Commessa[] = [];
  clienteEsposizione: ClienteEsposizione | null = null;
  get esposizioneConDocumento(): number {
    if (!this.clienteEsposizione) return 0;
    return this.clienteEsposizione.esposizioneAttuale + (this.isNew ? this.totale : 0);
  }
  get fidoSuperato(): boolean {
    if (this.tipoControparte !== 'CLIENTE') return false;
    const fido = this.clienteEsposizione?.fidoMassimo;
    return !!(fido && fido > 0 && this.esposizioneConDocumento > fido + 0.005);
  }
  get fidoBloccato(): boolean {
    return this.isNew && this.fidoSuperato && !!this.clienteEsposizione?.bloccoFido;
  }
  private loadEsposizioneCliente(clienteId: number | null) {
    if (!clienteId) { this.clienteEsposizione = null; return; }
    this.ds.getClienteEsposizione(clienteId).subscribe({
      next: e => { this.clienteEsposizione = e; },
      error: () => { this.clienteEsposizione = null; },
    });
  }
  toggleLock() { this.locked = !this.locked; }
  onLockedClick(ev: MouseEvent) {
    if (!this.locked) return;
    const target = ev.target as HTMLElement;
    // Cambiare scheda è permesso anche a documento bloccato: avvisare che è
    // "bloccato" quando non si è bloccato nulla fa sembrare rotto ciò che funziona.
    if (target.closest('.mat-mdc-tab, [role="tab"], .mat-mdc-tab-header')) return;
    if (target.closest('.dialog-lock-btn')) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.snack.open(this.i18n.t('fatture.dialog.msgDocBloccato'), 'OK', { duration: 2600 });
  }

  documentoForm: FormGroup;
  trasportoForm: FormGroup;
  /** Scheda visibile: 0 = Documento, 1 = Dati trasporto. Serve a portare
   *  l'utente dove sta il problema, invece di lasciarlo a indovinare. */
  tabIndex = 0;
  clienti: Cliente[] = [];
  filteredClienti: Cliente[] = [];
  clienteCtrl = new FormControl<Cliente | string | null>('');
  private draft = inject(DraftService);
  private destroyRef = inject(DestroyRef);
  private confirmDraft = inject(ConfirmService);
  private readonly draftTipo = 'ddt';
  // Reso a fornitore: controparte fornitore al posto del cliente.
  tipoControparte: 'CLIENTE' | 'FORNITORE' = 'CLIENTE';
  fornitori: Fornitore[] = [];
  filteredFornitori: Fornitore[] = [];
  fornitoreCtrl = new FormControl<Fornitore | string | null>('');
  righe: RigaDocumento[] = [];
  noteRapideList: NotaRapida[] = [];
  prodotti: Prodotto[] = [];
  /** Regola dell'aliquota per riga, uguale in tutti i documenti. */
  private readonly ivaDoc = new IvaDocumento();
  unitaMisura: UnitaMisura[] = [];
  prezziRecenti: any[][] = [];
  prezziRecentiTutti: any[][] = [];
  tuttiCaricati: boolean[] = [];
  indirizziCliente: ClienteIndirizzo[] = [];
  destinazioneId: number | null = null;
  /** Numeri documento già esistenti (lowercase, escluso quello corrente) per la validazione. */
  numeriEsistenti = new Set<string>();
  readonly isNew: boolean;

  submitted = false;
  get hasCliente(): boolean { const v = this.clienteCtrl.value; return !!(v && typeof v !== 'string'); }
  get hasFornitore(): boolean { const v = this.fornitoreCtrl.value; return !!(v && typeof v !== 'string'); }
  /** Controparte selezionata, qualunque sia il tipo. */
  get hasControparte(): boolean { return this.tipoControparte === 'FORNITORE' ? this.hasFornitore : this.hasCliente; }
  get hasRighe(): boolean { return this.righe.length > 0 && this.righe.some(r => r.descrizione?.trim()); }
  get totalQuantita(): number { return this.righe.reduce((s, r) => s + (r.quantita ?? 0), 0); }

  get clienteId(): number | null {
    const v = this.clienteCtrl.value;
    return v && typeof v !== 'string' ? (v as Cliente).id ?? null : null;
  }

  showNetto = false;
  private costi = inject(CostiService);
  private avvisoGuadagno = inject(AvvisoGuadagnoService);
  /** Esposto al template: il campo prezzo mostra sempre i decimali del documento. */
  readonly prezzoPerInput = prezzoPerInput;
  get imponibile() { return imponibileRighe(this.righe); }
  get ivaTotal() { return this.righe.reduce((s, r) => s + r.quantita * r.prezzo * (1 - (r.sconto ?? 0) / 100) * r.iva / 100, 0); }
  get totale() { return this.imponibile + this.ivaTotal; }
  rigaTotale(riga: RigaDocumento) {
    return docRigaTotale(riga, this.showNetto);
  }
  setPrezzoFromInput(riga: RigaDocumento, event: Event) {
    const v = +(event.target as HTMLInputElement).value;
    riga.prezzo = prezzoNettoDaInput(v, riga.iva, this.showNetto, this.prezzoFmt.decimali());
  }

  loadPrezziRecenti(index: number) {
    const riga = this.righe[index];
    if (!riga.prodottoId) return;
    this.ds.getPrezziRecenti(riga.prodottoId, this.clienteId).subscribe(prezzi => {
      this.prezziRecenti[index] = prezzi;
    });
  }

  loadTuttiPrezzi(index: number, prodottoId: number | null) {
    if (!prodottoId || this.tuttiCaricati[index]) return;
    this.tuttiCaricati[index] = true;
    this.ds.getPrezziRecenti(prodottoId, null).subscribe({
      next: p => {
        const cid = this.clienteId ?? null;
        this.prezziRecentiTutti[index] = cid ? p.filter((x: any) => x.clienteId !== cid) : p;
      },
      error: () => { this.prezziRecentiTutti[index] = []; }
    });
  }

  usaPrezzo(index: number, prezzo: number, sconto: number) {
    this.righe[index].prezzo = prezzo;
    this.righe[index].sconto = sconto;
  }

  calcolaColli() {
    this.trasportoForm.patchValue({ numeroColli: Math.ceil(this.totalQuantita) });
  }

  /** Peso totale teorico delle righe: somma quantità × peso unitario del prodotto.
   *  Null se nessuna riga ha un prodotto con peso configurato. */
  get pesoCalcolato(): number | null {
    let tot = 0, conPeso = 0;
    for (const r of this.righe) {
      if (r.tipo === 'NOTA' || !r.prodottoId) continue;
      const p = this.prodotti.find(x => x.id === r.prodottoId);
      if (p?.peso == null) continue;
      tot += (r.quantita ?? 0) * p.peso;
      conPeso++;
    }
    return conPeso ? +tot.toFixed(2) : null;
  }

  /** Compila "Peso lordo" sommando quantità × peso unitario dei prodotti in riga. */
  calcolaPeso() {
    const righeProdotto = this.righe.filter(r => r.tipo !== 'NOTA' && (r.descrizione?.trim() || r.prodottoId));
    const senzaPeso = righeProdotto.filter(r => {
      const p = r.prodottoId ? this.prodotti.find(x => x.id === r.prodottoId) : null;
      return !p || p.peso == null;
    }).length;
    const peso = this.pesoCalcolato;
    if (peso === null) {
      this.snack.open(this.i18n.t('ddt.msg.nessunPesoConfigurato'), '', { duration: 3500 });
      return;
    }
    this.trasportoForm.patchValue({ pesoLordo: peso });
    if (senzaPeso > 0) {
      this.snack.open(this.i18n.t('ddt.msg.pesoParziale', { n: senzaPeso }), '', { duration: 3000 });
    }
  }

  /**
   * Data e ora di adesso nel formato del campo (yyyy-MM-ddTHH:mm), in ora
   * LOCALE. Con toISOString() si otteneva l'ora UTC: d'estate il DDT partiva
   * con due ore di meno di quando la merce è uscita davvero.
   */
  private defaultDataOra(): string {
    return isoOraLocale();
  }

  constructor(
    private fb: FormBuilder,
    private ds: DataService,
    private matDialog: MatDialog,
    private snack: MatSnackBar,
    private printSvcDialog: PrintService,
    private docLockSvc: DocLockService,
    public dialogRef: MatDialogRef<DdtDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: Ddt | null
  ) {
    this.isNew = !data?.id;
    this.locked = !!data?.id && this.docLockSvc.enabled;
    this.tipoControparte = data?.tipo === 'FORNITORE' ? 'FORNITORE' : 'CLIENTE';
    this.destinazioneId = (data as any)?.destinazioneId ?? null;
    this.numeriEsistenti = setNumeriEsistenti((data as any)?.numeriEsistenti);

    this.documentoForm = this.fb.group({
      numero: [data?.numero ?? '', [Validators.required, numeroUnivocoValidator(() => this.numeriEsistenti)]],
      dataEmissione: [data?.dataEmissione ?? isoOggi(), Validators.required],
      note: [data?.note ?? ''],
      commessaId: [data?.commessaId ?? null],
    });

    this.trasportoForm = this.fb.group({
      dataOraInizioTrasporto: [data?.dataOraInizioTrasporto || this.defaultDataOra(), Validators.required],
      causaleTrasporto: [data?.causaleTrasporto || 'Vendita'],
      aspettoBeni: [data?.aspettoBeni || ''],
      porto: [data?.porto || 'Franco'],
      numeroColli: [data?.numeroColli ?? null],
      pesoLordo: [data?.pesoLordo ?? null],
      incaricatoTrasporto: [data?.incaricatoTrasporto || 'Mittente'],
      vettore: [data?.vettore || ''],
      destinazioneDiversa: [data?.destinazioneDiversa || ''],
      noteTrasporto: [data?.noteTrasporto || ''],
    });

    if (data?.id) {
      this.ds.getDdtById(data.id).subscribe(d => {
        this.righe = this.normalizeRighe(d.righe ?? []);
        this.giaScaricato = quantitaScaricate(this.righe);
        this.prezziRecenti = new Array(this.righe.length).fill([]);
        this.prezziRecentiTutti = new Array(this.righe.length).fill([]);
        this.tuttiCaricati = new Array(this.righe.length).fill(false);
        this.righe.forEach((r, i) => { if (r.prodottoId) this.loadPrezziRecenti(i); });
      });
    } else {
      this.righe = [{ descrizione: '', quantita: 1, unitaMisura: '', prezzo: 0, sconto: 0, iva: 22 }];
      this.prezziRecenti = [[]];
      this.prezziRecentiTutti = [[]];
      this.tuttiCaricati = [false];
    }
  }

  onDestinazioneChange(id: number | null) {
    if (id === null) {
      this.trasportoForm.patchValue({ destinazioneDiversa: '' });
    } else if (id === -1) {
      // manual: leave destinazioneDiversa as-is
    } else {
      const addr = this.indirizziCliente.find(a => a.id === id);
      if (addr) {
        const formatted = [addr.via, addr.cap, addr.citta, addr.provincia, addr.stato !== 'Italia' ? addr.stato : ''].filter(Boolean).join(', ');
        this.trasportoForm.patchValue({ destinazioneDiversa: formatted });
      }
    }
  }

  private loadIndirizziCliente(clienteId: number | null) {
    if (!clienteId) { this.indirizziCliente = []; return; }
    this.ds.getClienteIndirizzi(clienteId).subscribe({
      next: a => this.indirizziCliente = a,
      error: () => this.indirizziCliente = [],
    });
  }

  ngOnInit() {
    this.setupBozza();
    this.ds.getAzienda().subscribe(a => {
      this.aziendaConPrezzi = a.templateConfig?.ddtPrezzi !== false;
      this.prezziDalCliente();
    });
    this.clienteCtrl.valueChanges.subscribe(v => {
      const q = typeof v === 'string' ? v.toLowerCase() : '';
      this.filteredClienti = cercaAnagrafiche(this.clienti, v);
      if (typeof v !== 'string') this.aggiornaIva({ cliente: v as Cliente | null });
      if (v && typeof v !== 'string') {
        this.loadIndirizziCliente((v as Cliente).id ?? null);
        this.loadEsposizioneCliente((v as Cliente).id ?? null);
        this.avvisaInsoluti(v as Cliente);
        this.prezziDalCliente();
      } else {
        this.loadEsposizioneCliente(null);
      }
    });

    this.ds.getClienti().subscribe(all => {
      const c = selezionabili(all, this.data?.clienteId);
      this.clienti = c;
      this.filteredClienti = c;
      if (this.data?.clienteId) {
        const found = c.find(x => x.id === this.data!.clienteId);
        if (found) {
          this.clienteCtrl.setValue(found, { emitEvent: false });
          this.aggiornaIva({ cliente: found });
          this.loadIndirizziCliente(found.id ?? null);
          this.loadEsposizioneCliente(found.id ?? null);
          // Cliente già scelto all'apertura: qui l'evento di selezione non scatta.
          this.avvisaInsoluti(found);
          this.prezziDalCliente();
        }
      }
    });

    this.fornitoreCtrl.valueChanges.subscribe(v => {
      const q = typeof v === 'string' ? v.toLowerCase() : '';
      this.filteredFornitori = cercaAnagrafiche(this.fornitori, v);
    });

    this.ds.getFornitori().subscribe(all => {
      const f = selezionabili(all, this.data?.fornitoreId);
      this.fornitori = f;
      this.filteredFornitori = f;
      if (this.data?.fornitoreId) {
        const found = f.find(x => x.id === this.data!.fornitoreId);
        if (found) this.fornitoreCtrl.setValue(found, { emitEvent: false });
      }
    });

    this.ds.getProdotti().subscribe(p => { this.prodotti = p; this.costi.aggiorna(p); this.indicizzaGiacenze(p); });
    this.ds.getAliquoteIva().subscribe(a => this.aggiornaIva({ aliquote: a.filter(x => x.attiva) }));
    this.ds.getUnitaMisura().subscribe(u => this.unitaMisura = u);
    this.ds.getNoteRapide().subscribe(n => this.noteRapideList = n);
    this.ds.getCommesse().subscribe({
      next: list => { this.commesse = list.filter(c => c.stato !== 'ANNULLATA' || c.id === this.data?.commessaId); },
      error: () => {},
    });

    if (this.isNew) {
      this.ds.getNextNumero('ddt').subscribe(n => this.documentoForm.patchValue({ numero: String(n.numero) }));
    }
  }

  /** Cliente o aliquote cambiati: su un documento nuovo le righe automatiche si riallineano. */
  private aggiornaIva(nuovo: Parameters<IvaDocumento['cambia']>[0]) {
    this.ivaDoc.cambia(nuovo, this.isNew ? this.righe : [], this.prodotti);
  }

  displayCliente(c: Cliente | string | null): string {
    return c && typeof c !== 'string' ? (c as Cliente).ragioneSociale : '';
  }

  autoSelectCliente() {
    const trovato = anagraficaDaInvio(this.filteredClienti, this.clienteCtrl.value);
    if (!trovato) return;
    this.clienteCtrl.setValue(trovato);
    this.vaiAlleRighe();
  }

  /** Cliente scelto nel documento, se è un DDT a cliente. */
  private get clienteScelto(): Cliente | null {
    const v = this.clienteCtrl.value;
    return this.tipoControparte === 'CLIENTE' && v && typeof v !== 'string' ? v as Cliente : null;
  }

  /** Prezzi in stampa come li vuole il cliente scelto (o l'azienda, se il cliente non ha una scelta sua). */
  private prezziDalCliente() {
    if (this.conPrezziToccato) return;
    this.conPrezzi = this.clienteScelto?.ddtPrezzi ?? this.aziendaConPrezzi;
  }

  /**
   * Il gestionale si ricorda chi vuole i prezzi in bolla: se la spunta è diversa
   * da quella che il cliente avrebbe avuto, la scelta diventa sua per i DDT
   * successivi. Si cambia anche dalla scheda cliente.
   */
  private ricordaPrezziCliente() {
    const c = this.clienteScelto;
    if (!c?.id || this.conPrezzi === (c.ddtPrezzi ?? this.aziendaConPrezzi)) return;
    c.ddtPrezzi = this.conPrezzi;
    this.ds.setDdtPrezziCliente(c.id, this.conPrezzi).subscribe({ error: () => {} });
  }

  /** Ultimo cliente per cui si è già mostrato l'avviso in questo documento. */
  private clienteAvvisato: number | null = null;
  private avvisoInsoluti = inject(AvvisoInsolutiService);
  /** Avviso fatture da saldare: una volta per cliente, solo su DDT nuovi a un cliente. */
  private avvisaInsoluti(c: Cliente) {
    if (!this.isNew || this.tipoControparte !== 'CLIENTE') return;
    if (!c?.id || c.id === this.clienteAvvisato) return;
    this.clienteAvvisato = c.id;
    this.avvisoInsoluti.controlla('DDT', c);
  }

  displayFornitore(f: Fornitore | string | null): string {
    return f && typeof f !== 'string' ? (f as Fornitore).ragioneSociale : '';
  }

  autoSelectFornitore() {
    const trovato = anagraficaDaInvio(this.filteredFornitori, this.fornitoreCtrl.value);
    if (!trovato) return;
    this.fornitoreCtrl.setValue(trovato);
    this.vaiAlleRighe();
  }

  /** Cambia controparte tra Cliente e Fornitore (reso). Per i nuovi documenti
   *  precompila una causale di reso quando si passa a Fornitore. */
  setTipoControparte(tipo: 'CLIENTE' | 'FORNITORE') {
    if (this.tipoControparte === tipo) return;
    this.tipoControparte = tipo;
    if (tipo === 'FORNITORE') {
      this.clienteCtrl.setValue('', { emitEvent: false });
      this.aggiornaIva({ cliente: null });
      this.indirizziCliente = [];
      this.destinazioneId = null;
      if (this.isNew && !this.trasportoForm.get('causaleTrasporto')?.value)
        this.trasportoForm.patchValue({ causaleTrasporto: 'Reso a fornitore' });
    } else {
      this.fornitoreCtrl.setValue('', { emitEvent: false });
    }
  }

  @ViewChildren('rigaCodice') protected codiceInputs!: QueryList<ElementRef<HTMLInputElement>>;

  ngAfterViewInit() {
    // "Entrando" nel documento il focus va subito sul codice della prima riga.
    fuocoIniziale(!this.data?.id && !this.hasCliente && !this.hasFornitore, () => this.codiceInputs);
  }

  soggettoDi(v: unknown): SoggettoDocumento | null { return v && typeof v === 'object' ? v as SoggettoDocumento : null; }
  vaiAlleRighe() { fuocoSulleRighe(() => this.codiceInputs); }

  searchProdotto(index: number, lista?: Prodotto[]) {
    const query = (this.righe[index]?.codiceProdotto ?? '').toString().trim();
    this.matDialog.open(ProdottoPickerComponent, { width: '720px', maxWidth: '96vw', data: { prodotti: lista ?? this.prodotti, query } })
      .afterClosed().subscribe((pick: ProdottoPick) => {
        if (!pick) return;
        this.applyProdottoToRiga(index, pick.prodotto, pick.variante);
      });
  }

  /** Giacenza a magazzino per prodotto: serve all'avviso scorta. */
  private giacenzaById = new Map<number, number>();
  /** Quanto il documento salvato ha già scaricato: la giacenza registrata lo ha già tolto. */
  private giaScaricato = new Map<number, number>();
  /** Ultimo avviso mostrato per prodotto, per non ripeterlo a ogni modifica. */
  private avvisiScorta = new Map<number, AvvisoScorta>();

  /**
   * Avvisa se il documento porta il prodotto della riga sotto la soglia minima
   * o oltre la giacenza, contando tutte le righe dello stesso prodotto che
   * scaricano il magazzino. È un promemoria, non blocca il salvataggio.
   * La giacenza in sé si vede solo nella ricerca prodotto, non nella riga.
   */
  verificaScorta(riga: RigaDocumento) {
    const id = riga?.prodottoId;
    const p = id ? this.prodotti.find(x => x.id === id) : undefined;
    // Manodopera e prestazioni non hanno giacenza: nessun avviso.
    if (!id || !p || !gestitoAScorta(p)) return;
    const disponibile = (this.giacenzaById.get(id) ?? 0) + (this.giaScaricato.get(id) ?? 0);
    const uscita = quantitaScaricate(this.righe).get(id) ?? 0;
    const avviso = avvisoScorta(disponibile, uscita, p.sogliaMinima);
    const prima = this.avvisiScorta.get(id);
    if (avviso) this.avvisiScorta.set(id, avviso); else this.avvisiScorta.delete(id);
    // Si riavvisa solo quando la situazione peggiora.
    if (!avviso || avviso === prima || prima === 'insufficiente') return;
    const fmt = (n: number) => n.toLocaleString('it-IT', { maximumFractionDigits: 3 });
    const key = avviso === 'insufficiente' ? 'fatture.dialog.avvisoScorta.insufficiente' : 'fatture.dialog.avvisoScorta.sottoSoglia';
    this.snack.open(this.i18n.t(key, {
      codice: p.codice || p.descrizione || '',
      disponibile: fmt(disponibile), residuo: fmt(disponibile - uscita), soglia: fmt(p.sogliaMinima ?? 0),
    }), 'OK', { duration: 7000, panelClass: 'snack-warn' });
  }

  private indicizzaGiacenze(prodotti: Prodotto[]) {
    this.giacenzaById = new Map(prodotti.filter(p => p.id != null).map(p => [p.id!, p.quantita ?? 0]));
  }

  /** Riempie la riga coi dati del prodotto (riusato da selettore e inserimento via codice). */
  private applyProdottoToRiga(index: number, p: Prodotto, v?: ProdottoPick['variante']) {
    const prima = this.prodotti.find(x => x.id === this.righe[index].prodottoId);
    this.righe[index].scaricaMagazzino = scaricoAlCambio(this.righe[index].scaricaMagazzino, prima, p);
    const varSuffix = v ? ` (${[v.taglia, v.colore].filter(Boolean).join(' / ')})` : '';
    this.righe[index].codiceProdotto = p.codice ?? '';
    this.righe[index].descrizione = (p.descrizione || p.codice) + varSuffix;
    this.righe[index].prezzo = p.prezzo ?? 0;
    Object.assign(this.righe[index], this.ivaDoc.perProdotto(p.iva));
    this.righe[index].unitaMisura = p.unitaMisura ?? '';
    this.righe[index].prodottoId = p.id ?? null;
    if (p.id) this.giacenzaById.set(p.id, p.quantita ?? 0);
    this.righe[index].varianteId = v?.id ?? null;
    this.righe[index].varianteTaglia = v?.taglia ?? '';
    this.righe[index].varianteColore = v?.colore ?? '';
    // Avviso scorta dopo il listino: altrimenti lo snackbar del listino lo sostituirebbe.
    const riga = this.righe[index];
    this.applyListino(index, () => this.verificaScorta(riga));
    this.loadPrezziRecenti(index);
  }

  /** Crea al volo un prodotto non a catalogo a partire dai dati della riga, poi lo collega. */
  creaProdottoPerRiga(index: number, event?: Event) {
    event?.preventDefault();
    const riga = this.righe[index];
    if (!riga || riga.prodottoId) return;
    creaProdottoDaRiga(this.matDialog, this.ds, { ...riga, iva: this.ivaDoc.perCatalogo(riga) }).subscribe({
      next: nuovo => {
        if (!nuovo) return;
        this.prodotti = [...this.prodotti, nuovo];
        this.applyProdottoToRiga(index, nuovo);
        this.righe[index].scaricaMagazzino = true;
        this.snack.open(this.i18n.t('fatture.dialog.msg.prodottoCreatoCollegato', { nome: nuovo.codice }), '', { duration: 2500 });
      },
      error: e => this.snack.open(e?.error?.error || e?.message || this.i18n.t('fatture.dialog.msg.erroreCreazioneProdotto'), '', { duration: 3500 }),
    });
  }

  /** Inserimento rapido da tastiera: codice (anche parziale) + Invio. */
  risolviCodiceRiga(index: number, event: Event) {
    if ((event as KeyboardEvent).ctrlKey || (event as KeyboardEvent).metaKey) return;   // Ctrl/Cmd+Invio = salva
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    const q = (this.righe[index]?.codiceProdotto ?? '').toString().trim();
    if (!q) { this.searchProdotto(index); return; }
    const { exact, matches } = findProdottoByCodice(this.prodotti, q);
    if (exact) { this.applyProdottoToRiga(index, exact); this.focusNextCodice(input); }
    else if (matches.length === 1) { this.applyProdottoToRiga(index, matches[0]); this.focusNextCodice(input); }
    else if (matches.length > 1) { this.searchProdotto(index, matches); }
    else { this.searchProdotto(index); }
  }

  /** Sposta il focus al codice della riga successiva, se c'è. */
  // Scorciatoia: Ctrl/Cmd+Invio salva il documento da qualunque campo.
  @HostListener('keydown', ['$event'])
  onDialogKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.save(); }
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); this.save(); }
  }

  /** Backspace su campo vuoto = elimina la riga corrente e torna alla precedente. */
  onCodiceBackspace(index: number, event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.value !== '' || this.righe.length <= 1) return;
    event.preventDefault();
    this.removeRiga(index);
    setTimeout(() => {
      const arr = this.codiceInputs?.toArray() ?? [];
      arr[Math.max(0, index - 1)]?.nativeElement.focus();
    }, 0);
  }

  /** ↑/↓ per spostarsi tra i codici delle righe (gli input single-line non usano le frecce verticali). */
  focusSiblingCodice(event: Event, delta: number) {
    event.preventDefault();
    const inputs = this.codiceInputs?.toArray() ?? [];
    const i = inputs.findIndex(r => r.nativeElement === (event.target as HTMLInputElement));
    const target = inputs[i + delta];
    if (target) { target.nativeElement.focus(); target.nativeElement.select(); }
  }

  private focusNextCodice(current: HTMLInputElement) {
    const inputs = this.codiceInputs?.toArray() ?? [];
    const i = inputs.findIndex(r => r.nativeElement === current);
    const next = i >= 0 ? inputs[i + 1] : undefined;
    // Se la riga successiva non c'è, il cursore resta dov'è: aggiungere una riga
    // è una decisione di chi compila, non un effetto collaterale dell'Invio.
    if (next) { setTimeout(() => { next.nativeElement.focus(); next.nativeElement.select(); }, 0); }
  }

  /** Applica il prezzo di listino del cliente; `poi` gira a listino risolto (o subito se non c'è). */
  private applyListino(index: number, poi?: () => void) {
    const riga = this.righe[index];
    const cv = this.clienteCtrl.value;
    const clienteId = cv && typeof cv !== 'string' ? (cv as Cliente).id : null;
    if (!clienteId || !riga.prodottoId) { poi?.(); return; }
    this.ds.resolvePrezzoCliente(clienteId, riga.prodottoId).subscribe({
      next: r => {
        if (r.sorgente !== 'BASE') {
          // Il listino può non avere un prezzo (prodotto senza prezzo a catalogo):
          // senza ripiego la riga restava senza prezzo e i totali sparivano.
          riga.prezzo = num(r.prezzo ?? riga.prezzo);
          riga.sconto = num(r.sconto ?? riga.sconto);
          if (r.listinoNome) this.snack.open(this.i18n.t('fatture.dialog.msg.prezzoListinoApplicato', { nome: r.listinoNome }), '', { duration: 2200 });
        }
        poi?.();
      },
      error: () => poi?.(),
    });
  }

  roundIfPz(riga: RigaDocumento) {
    if (riga.unitaMisura === 'pz') riga.quantita = Math.max(1, Math.round(riga.quantita || 1));
    else riga.quantita = Math.max(0.001, riga.quantita || 0.001);
  }
  clampSconto(riga: RigaDocumento) {
    riga.sconto = Math.min(100, Math.max(0, riga.sconto ?? 0));
  }

  /** Le righe prodotto senza il flag definito ereditano scaricaMagazzino=true (default storico). */
  private normalizeRighe(righe: RigaDocumento[]): RigaDocumento[] {
    return righe.map(r => (r.tipo !== 'NOTA' && r.prodottoId && r.scaricaMagazzino === undefined)
      ? { ...r, scaricaMagazzino: true } : r);
  }
  addRiga() {
    this.righe.push({ tipo: 'PRODOTTO', descrizione: '', quantita: 1, unitaMisura: '', prezzo: 0, sconto: 0, ...this.ivaDoc.perProdotto() });
    this.prezziRecenti.push([]);
    this.prezziRecentiTutti.push([]);
    this.tuttiCaricati.push(false);
    scrollFocusLastRiga(this.codiceInputs);
  }

  apriCopiaRighe() {
    const cv = this.clienteCtrl.value;
    const clienteId = cv && typeof cv !== 'string' ? (cv as Cliente).id ?? null : null;
    const clienteNome = cv && typeof cv !== 'string' ? (cv as Cliente).ragioneSociale : null;
    this.matDialog.open(CopiaRigheDialogComponent, {
      data: { clienteId, clienteNome, righeCorrenti: this.righe } as CopiaRigheDialogData
    }).afterClosed().subscribe((righe: RigaDocumento[]) => {
      if (!righe?.length) return;
      if (this.righe.length === 1) {
        const r = this.righe[0];
        if (!r.descrizione?.trim() && !r.prodottoId) {
          this.righe.splice(0, 1);
          this.prezziRecenti.splice(0, 1);
          this.prezziRecentiTutti.splice(0, 1);
          this.tuttiCaricati.splice(0, 1);
        }
      }
      this.righe.push(...conScarico(righe, this.prodotti));
      this.prezziRecenti.push(...new Array(righe.length).fill([]));
      this.prezziRecentiTutti.push(...new Array(righe.length).fill([]));
      this.tuttiCaricati.push(...new Array(righe.length).fill(false));
    });
  }
  addNota(testo: string) {
    this.righe.push({ tipo: 'NOTA', descrizione: testo, quantita: 0, prezzo: 0, sconto: 0, iva: 0 });
    this.prezziRecenti.push([]);
    this.prezziRecentiTutti.push([]);
    this.tuttiCaricati.push(false);
  }
  get testoRicercaCliente(): string {
    const v = this.clienteCtrl.value;
    return typeof v === 'string' ? v.trim() : '';
  }

  get testoRicercaFornitore(): string {
    const v = this.fornitoreCtrl.value;
    return typeof v === 'string' ? v.trim() : '';
  }

  creaClienteAlVolo() {
    const iniziale = this.testoRicercaCliente;
    this.clienteCtrl.setValue('', { emitEvent: false });
    creaClienteRapido(this.matDialog, this.ds, this.snack, this.i18n, iniziale).subscribe(nuovo => {
      if (!nuovo) return;
      this.clienti = [...this.clienti, nuovo].sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale));
      this.filteredClienti = this.clienti;
      this.clienteCtrl.setValue(nuovo);
    });
  }

  creaFornitoreAlVolo() {
    const iniziale = this.testoRicercaFornitore;
    this.fornitoreCtrl.setValue('', { emitEvent: false });
    creaFornitoreRapido(this.matDialog, this.ds, this.snack, this.i18n, iniziale).subscribe(nuovo => {
      if (!nuovo) return;
      this.fornitori = [...this.fornitori, nuovo].sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale));
      this.filteredFornitori = this.fornitori;
      this.fornitoreCtrl.setValue(nuovo);
    });
  }

  duplicateRiga(i: number) {
    const src = this.righe[i];
    if (!src) return;
    const { id: _id, ...clone } = src as any;
    this.righe.splice(i + 1, 0, { ...clone });
    this.prezziRecenti.splice(i + 1, 0, [...(this.prezziRecenti[i] ?? [])]);
    this.prezziRecentiTutti.splice(i + 1, 0, [...(this.prezziRecentiTutti[i] ?? [])]);
    this.tuttiCaricati.splice(i + 1, 0, !!this.tuttiCaricati[i]);
  }

  removeRiga(i: number) { this.righe.splice(i, 1); this.prezziRecenti.splice(i, 1); this.prezziRecentiTutti.splice(i, 1); this.tuttiCaricati.splice(i, 1); }
  dropRiga(event: CdkDragDrop<any[]>) {
    moveItemInArray(this.righe, event.previousIndex, event.currentIndex);
    moveItemInArray(this.prezziRecenti, event.previousIndex, event.currentIndex);
    moveItemInArray(this.prezziRecentiTutti, event.previousIndex, event.currentIndex);
    moveItemInArray(this.tuttiCaricati, event.previousIndex, event.currentIndex);
  }

  printFromDialog() {
    if (!this.data?.id) return;
    this.ricordaPrezziCliente();
    this.printSvcDialog.printDdt(this.data.id, this.conPrezzi);
  }

  anteprima() {
    const isForn = this.tipoControparte === 'FORNITORE';
    const cv = this.clienteCtrl.value;
    const fv = this.fornitoreCtrl.value;
    const controparte = isForn
      ? (fv && typeof fv !== 'string' ? fv : null)
      : (cv && typeof cv !== 'string' ? cv : null);
    this.printSvcDialog.previewDdtDraft({
      ...this.buildResult(),
      cliente: controparte,
    }, this.conPrezzi);
  }

  /** Autosalvataggio bozza (solo documento nuovo): ripristino su conferma + salvataggio periodico. */
  private setupBozza() {
    if (this.data?.id) return;
    const bozza = this.draft.load(this.draftTipo);
    const haContenuto = bozza && Array.isArray(bozza.righe) &&
      bozza.righe.some((r: any) => r?.descrizione?.trim() || r?.prodottoId);
    if (haContenuto) {
      this.confirmDraft.ask(this.i18n.t('ordini.dialog.msg.riprendiBozza')).then(ok => {
        if (ok) {
          try {
            const d = { ...(bozza.doc || {}) }; delete d.numero;
            this.documentoForm.patchValue(d);
            this.trasportoForm.patchValue(bozza.trasp || {});
            this.righe = bozza.righe;
            this.prezziRecenti = new Array(this.righe.length).fill([]);
            this.prezziRecentiTutti = new Array(this.righe.length).fill([]);
            this.tuttiCaricati = new Array(this.righe.length).fill(false);
          } catch { this.draft.clear(this.draftTipo); }
        } else {
          this.draft.clear(this.draftTipo);
        }
      });
    }
    const t = setInterval(() => {
      try {
        const righe = this.righe || [];
        if (!righe.some((r: any) => r?.descrizione?.trim() || r?.prodottoId)) return;
        this.draft.save(this.draftTipo, {
          doc: this.documentoForm.getRawValue(),
          trasp: this.trasportoForm.getRawValue(),
          righe,
        });
      } catch { /* ignora */ }
    }, 3000);
    this.destroyRef.onDestroy(() => clearInterval(t));
  }

  /** true se il form è valido e pronto per essere salvato (usato sia da `save()`
   *  sia da `salvaEStampa()`). Marca i campi toccati per mostrare gli errori. */
  private validaPerSalvataggio(): boolean {
    if (!this.documentoForm.valid || !this.hasControparte || !this.hasRighe) return false;
    this.trasportoForm.markAllAsTouched();
    return this.trasportoForm.valid;
  }

  /** Costruisce l'oggetto DDT da form+stato del dialog. Riusato sia da `save()`
   *  (chiude il dialog, salva la lista) sia da `salvaEStampa()` (senza chiudere). */
  private buildResult(): any {
    const isForn = this.tipoControparte === 'FORNITORE';
    const cv = this.clienteCtrl.value;
    const clienteNome = !isForn && cv && typeof cv !== 'string' ? (cv as Cliente).ragioneSociale : '';
    const fv = this.fornitoreCtrl.value;
    const fornitore = isForn && fv && typeof fv !== 'string' ? (fv as Fornitore) : null;
    return {
      ...this.data,
      ...this.documentoForm.value,
      ...this.trasportoForm.value,
      tipo: this.tipoControparte,
      clienteId: isForn ? null : this.clienteId,
      clienteNome,
      fornitoreId: fornitore?.id ?? null,
      fornitoreNome: fornitore?.ragioneSociale ?? null,
      destinazioneId: !isForn && this.destinazioneId && this.destinazioneId > 0 ? this.destinazioneId : null,
      stato: this.data?.stato ?? 'EMESSO',
      righe: righeDaSalvare(this.righe),
    };
  }

  async save() {
    this.submitted = true;
    if (!(await this.controlliPrimaDiSalvare())) return;
    this.draft.clear(this.draftTipo);
    this.ricordaPrezziCliente();
    this.dialogRef.close(this.buildResult());
  }

  /**
   * Controlli comuni a "Salva" e "Salva e stampa".
   *
   * Prima si verifica che il documento sia salvabile: se non lo è, l'errore va
   * DETTO e la scheda che lo contiene aperta — i dati del trasporto stanno in
   * un'altra scheda, e prima il salvataggio falliva in silenzio lasciando la
   * finestra aperta senza spiegazioni.
   *
   * Poi, se i campi del trasporto sono rimasti vuoti, si chiede conferma: sono
   * facoltativi per il programma ma spesso servono davvero sul documento che
   * accompagna la merce, e ricordarlo prima è meglio che accorgersene dopo aver
   * stampato.
   */
  private async controlliPrimaDiSalvare(): Promise<boolean> {
    if (!this.documentoForm.valid || !this.hasControparte || !this.hasRighe) {
      this.tabIndex = 0;
      this.documentoForm.markAllAsTouched();
      this.snack.open(this.i18n.t('ddt.msg.completaDocumento'), '', { duration: 4000 });
      return false;
    }
    if (this.fidoBloccato) {
      this.tabIndex = 0;
      this.snack.open(this.i18n.t('fido.msg.bloccoSalvataggio'), 'OK', { duration: 5000, panelClass: 'snack-error' });
      return false;
    }
    this.trasportoForm.markAllAsTouched();
    if (!this.trasportoForm.valid) {
      // L'unico campo obbligatorio è la data/ora: si offre di metterla adesso.
      const metti = await this.confirmDraft.ask({
        title: this.i18n.t('ddt.trasporto.dataMancanteTitolo'),
        message: this.i18n.t('ddt.trasporto.dataMancante'),
        confirmText: this.i18n.t('ddt.trasporto.usaAdesso'),
      });
      if (!metti) {
        this.tabIndex = 1;
        return false;
      }
      this.trasportoForm.patchValue({ dataOraInizioTrasporto: this.defaultDataOra() });
      if (!this.trasportoForm.valid) {
        this.tabIndex = 1;
        return false;
      }
    }

    const mancanti = this.campiTrasportoMancanti();
    if (mancanti.length) {
      const prosegui = await this.confirmDraft.ask({
        title: this.i18n.t('ddt.trasporto.incompletiTitolo'),
        message: this.i18n.t('ddt.trasporto.incompleti', { campi: mancanti.join(', ') }),
        confirmText: this.i18n.t('ddt.trasporto.prosegui'),
        cancelText: this.i18n.t('ddt.trasporto.completa'),
      });
      if (!prosegui) {
        this.tabIndex = 1;
        return false;
      }
    }
    return this.tipoControparte !== 'CLIENTE' || this.avvisoGuadagno.prosegui(this.righe, this);
  }

  /** Campi del trasporto lasciati vuoti, con il loro nome leggibile. */
  private campiTrasportoMancanti(): string[] {
    const v = this.trasportoForm.value;
    const controlla: [string, unknown][] = [
      ['ddt.trasporto.campo.causale', v.causaleTrasporto],
      ['ddt.trasporto.campo.aspetto', v.aspettoBeni],
      ['ddt.trasporto.campo.colli', v.numeroColli],
      ['ddt.trasporto.campo.peso', v.pesoLordo],
      ['ddt.trasporto.campo.vettore', v.incaricatoTrasporto === 'Vettore' ? v.vettore : 'ok'],
    ];
    return controlla
      .filter(([, valore]) => valore == null || String(valore).trim() === '')
      .map(([chiave]) => this.i18n.t(chiave));
  }

  /** Salva (con gli stessi controlli insoluti del salvataggio da lista) SENZA
   *  chiudere il dialog, poi stampa e blocca il documento. */
  async salvaEStampa() {
    this.submitted = true;
    if (this.salvandoEStampando || !(await this.controlliPrimaDiSalvare())) return;
    this.salvandoEStampando = true;
    const result = this.buildResult();
    salvaDdtConControlli({
      result,
      notificheConfig: (this.data as any)?._notificheConfig ?? {},
      ds: this.ds, dialog: this.matDialog, i18n: this.i18n, snack: this.snack,
      onAnnullato: () => { this.salvandoEStampando = false; },
      onSalvato: (id) => {
        this.salvandoEStampando = false;
        this.chiusura.salvato(this.dialogRef);
        this.draft.clear(this.draftTipo);
        this.data = { ...this.data, ...result, id };
        this.ricordaPrezziCliente();
        // Il documento NON si blocca qui: l'utente ha ancora la finestra aperta
        // e quasi sempre vuole ancora correggere qualcosa e risalvare. Bloccarlo
        // spegneva sia "Salva" sia "Salva e stampa", lasciando solo "Annulla" —
        // che sembra buttare via il lavoro appena fatto. Il blocco resta dove
        // serve: quando il documento si riapre dalla lista.
        this.printSvcDialog.printDdt(id, this.conPrezzi);
        this.snack.open(this.i18n.t('ddt.msg.salvato'), '', { duration: 2000 });
      },
    });
  }
}

/** Controlli "morbidi" (fatture insolute) + salvataggio, condivisi tra il
 *  salvataggio da lista (chiude il dialog) e "Salva e stampa" dal dialog stesso
 *  (non lo chiude) — stesso comportamento, cambia solo chi la chiama. */
export function salvaDdtConControlli(ctx: {
  result: any;
  notificheConfig: NotificheConfig;
  ds: DataService;
  dialog: MatDialog;
  i18n: I18nService;
  snack: MatSnackBar;
  onSalvato: (id: number) => void;
  onAnnullato?: () => void;
}) {
  const { result, ds, snack, onSalvato, onAnnullato } = ctx;
  const salva = () => {
    const op = result.id ? ds.updateDdt(result) : ds.createDdt(result);
    op.subscribe({
      next: (res: any) => onSalvato(result.id ?? res?.id),
      error: (e: any) => { snack.open(e.error?.error || e.message, 'OK', { duration: 4000, panelClass: 'snack-error' }); onAnnullato?.(); },
    });
  };
  // L'avviso fatture da saldare compare alla scelta del cliente (vedi
  // DdtDialogComponent.avvisaInsoluti), non più qui a lavoro finito.
  salva();
}

