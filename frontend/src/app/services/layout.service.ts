import { Injectable, signal } from '@angular/core';
import { lsGet, lsSet } from '../utils/safe-storage';
import { environment } from '../../environments/environment';

export type NavLayout = 'side' | 'floating' | 'top';

/** Densità dell'interfaccia:
 *  - 'compatto' (default): look gestionale desktop, righe/menu/spaziature ridotte.
 *  - 'comodo': spaziature ampie pensate per il web/touch (look storico).
 * Applicata come classe `density-compact` su <html> così copre anche i layer
 * dell'overlay CDK (dialog, menu, tooltip) che vivono fuori dalla shell. */
export type Density = 'comodo' | 'compatto';

/**
 * Preferenza utente sul layout della navigazione:
 *  - 'floating' (default sul web): dock fluttuante traslucido in basso, stile iOS.
 *  - 'side' (default nell'edizione offline): barra laterale classica, collassabile.
 *  - 'top': barra di navigazione orizzontale in alto, riga singola con overflow
 *    "Altro" (stesso meccanismo priority-nav del dock fluttuante).
 * Persistita in localStorage e condivisa tra App (rendering) e Impostazioni.
 */
@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly KEY = 'nav-layout';
  private readonly DENSITY_KEY = 'ui-density';
  private readonly DARK_KEY = 'dark-mode';
  private readonly GLASS_KEY = 'ui-glass';
  private readonly SIDEBAR_LIGHT_KEY = 'ui-sidebar-light';
  private readonly SIDEBAR_ACCORDION_KEY = 'ui-sidebar-accordion';
  private readonly DOCK_COMPACT_KEY = 'ui-dock-compact';
  private readonly DOCK_AUTOHIDE_KEY = 'ui-dock-autohide';

  readonly navLayout = signal<NavLayout>(this.read());
  readonly density = signal<Density>(this.readDensity());
  readonly darkMode = signal<boolean>(this.readDarkMode());
  readonly glassUi = signal<boolean>(this.readGlassUi());
  readonly sidebarLight = signal<boolean>(this.readSidebarLight());
  readonly sidebarAccordion = signal<boolean>(this.readSidebarAccordion());
  readonly dockCompact = signal<boolean>(this.readDockCompact());
  readonly dockAutoHide = signal<boolean>(this.readDockAutoHide());

  constructor() {
    this.applyDensityClass(this.density());
    this.applyDarkClass(this.darkMode());
    this.applyGlassClass(this.glassUi());
    this.applySidebarLightClass(this.sidebarLight());
    this.applyDockCompactClass(this.dockCompact());
  }

  private read(): NavLayout {
    const saved = lsGet(this.KEY);
    if (saved === 'side' || saved === 'floating' || saved === 'top') return saved;
    // Default: barra laterale classica nell'edizione desktop offline (il dock
    // fluttuante stile iOS è pensato per il web/touch); dock sul web.
    return environment.offline ? 'side' : 'floating';
  }

  setNavLayout(v: NavLayout) {
    const norm: NavLayout = v === 'side' || v === 'top' ? v : 'floating';
    lsSet(this.KEY, norm);
    this.navLayout.set(norm);
    // Se l'utente non ha mai scelto esplicitamente lo stile superfici (Liquid Glass),
    // mantieni la retrocompatibilità (attivo con floating, spento altrimenti).
    if (lsGet(this.GLASS_KEY) === null) {
      const autoGlass = norm === 'floating';
      this.glassUi.set(autoGlass);
      this.applyGlassClass(autoGlass);
    }
  }

  private readGlassUi(): boolean {
    const saved = lsGet(this.GLASS_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
    return this.read() === 'floating';
  }

  setGlassUi(v: boolean) {
    lsSet(this.GLASS_KEY, v ? '1' : '0');
    this.glassUi.set(v);
    this.applyGlassClass(v);
  }

  toggleGlassUi() {
    this.setGlassUi(!this.glassUi());
  }

  private applyGlassClass(v: boolean) {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('glass-ui', v);
  }

  private readSidebarLight(): boolean {
    // Chiara se non si è mai scelto; chi l'ha impostata ritrova la sua.
    return lsGet(this.SIDEBAR_LIGHT_KEY) !== '0';
  }

  setSidebarLight(v: boolean) {
    lsSet(this.SIDEBAR_LIGHT_KEY, v ? '1' : '0');
    this.sidebarLight.set(v);
    this.applySidebarLightClass(v);
  }

  private applySidebarLightClass(v: boolean) {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('sidebar-light', v);
  }

  private readSidebarAccordion(): boolean {
    const saved = lsGet(this.SIDEBAR_ACCORDION_KEY);
    return saved === null ? true : saved === '1';
  }

  setSidebarAccordion(v: boolean) {
    lsSet(this.SIDEBAR_ACCORDION_KEY, v ? '1' : '0');
    this.sidebarAccordion.set(v);
  }

  private readDockCompact(): boolean {
    return lsGet(this.DOCK_COMPACT_KEY) === '1';
  }

  setDockCompact(v: boolean) {
    lsSet(this.DOCK_COMPACT_KEY, v ? '1' : '0');
    this.dockCompact.set(v);
    this.applyDockCompactClass(v);
  }

  private applyDockCompactClass(v: boolean) {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dock-compact', v);
  }

  private readDockAutoHide(): boolean {
    return lsGet(this.DOCK_AUTOHIDE_KEY) === '1';
  }

  setDockAutoHide(v: boolean) {
    lsSet(this.DOCK_AUTOHIDE_KEY, v ? '1' : '0');
    this.dockAutoHide.set(v);
  }

  private readDensity(): Density {
    // default 'compatto': l'app offline è usata come software desktop classico.
    return lsGet(this.DENSITY_KEY) === 'comodo' ? 'comodo' : 'compatto';
  }

  setDensity(v: Density) {
    const norm: Density = v === 'comodo' ? 'comodo' : 'compatto';
    lsSet(this.DENSITY_KEY, norm);
    this.density.set(norm);
    this.applyDensityClass(norm);
  }

  private applyDensityClass(v: Density) {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('density-compact', v === 'compatto');
  }

  private readDarkMode(): boolean {
    return lsGet(this.DARK_KEY) === '1';
  }

  setDarkMode(v: boolean) {
    lsSet(this.DARK_KEY, v ? '1' : '0');
    this.darkMode.set(v);
    this.applyDarkClass(v);
  }

  toggleDarkMode() {
    this.setDarkMode(!this.darkMode());
  }

  private applyDarkClass(v: boolean) {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('dark-mode', v);
  }
}
