/** Riquadri della dashboard: quali, dove stanno e in che ordine. Puro, provato con `node --test`. */

/** Zona fissa di ogni riquadro: si riordina dentro la zona, non fra una e l'altra. */
export type ZonaDashboard = 'principale' | 'lato' | 'sotto';

export interface DashboardWidget {
  id: string;
  label: string;
  icon: string;
  visible: boolean;
  zona: ZonaDashboard;
}

const w = (id: string, zona: ZonaDashboard, label: string, icon: string, visible = true): DashboardWidget => ({ id, zona, label, icon, visible });

export const WIDGET_PREDEFINITI: readonly DashboardWidget[] = [
  w('alerts', 'principale', 'dashboard.widget.alerts', 'checklist'),
  w('todo', 'principale', 'dashboard.todo.title', 'task_alt'),
  w('soldi', 'lato', 'dashboard.soldi.titolo', 'euro'),
  w('agenda', 'lato', 'dashboard.agenda.title7d', 'event_note'),
  w('kpi-anno', 'sotto', 'dashboard.widget.kpiAnno', 'monitoring'),
  w('kpi-magazzino', 'sotto', 'dashboard.widget.kpiMagazzino', 'analytics'),
  // Spento: la stessa previsione, in piccolo, è già nel riquadro "soldi".
  w('cashflow-forecast', 'sotto', 'dashboard.widget.cashflowForecast', 'show_chart', false),
  w('cashflow-3060-90', 'sotto', 'dashboard.widget.cashflow3060', 'savings'),
  w('chart-vendite', 'sotto', 'dashboard.widget.chartVendite', 'bar_chart'),
  w('chart-top', 'sotto', 'dashboard.widget.chartTop', 'pie_chart'),
  w('table-sotto', 'sotto', 'dashboard.widget.tableSotto', 'inventory'),
  w('table-ddt', 'sotto', 'dashboard.widget.tableDdt', 'receipt_long'),
  w('table-incassare', 'sotto', 'dashboard.widget.tableIncassare', 'request_quote'),
  w('table-pagare', 'sotto', 'dashboard.widget.tablePagare', 'payments'),
];

type Scelta = { id: string; visible: boolean };

function leggi(raw: string | null): Scelta[] | null {
  try {
    const v = JSON.parse(raw ?? 'null');
    return Array.isArray(v) ? v.filter(x => x && typeof x.id === 'string').map(x => ({ id: x.id, visible: x.visible !== false })) : null;
  } catch { return null; }
}

/** Dalla v3: "agenda + da fare" si divide in due e la previsione grande diventa quella piccola. */
const daV3 = (scelte: Scelta[]): Scelta[] => scelte.flatMap(s => {
  if (s.id === 'agenda-todo-row') return [{ ...s, id: 'agenda' }, { ...s, id: 'todo' }];
  if (s.id === 'cashflow-forecast') return [{ ...s, id: 'soldi' }, { ...s, visible: false }];
  return [s];
});

/** Scelte salvate (v4, altrimenti v3 convertite) più i riquadri nuovi in coda. */
export function widgetDaPreferenze(v4: string | null, v3: string | null): DashboardWidget[] {
  const vecchie = leggi(v3);
  const scelte = leggi(v4) ?? (vecchie && daV3(vecchie)) ?? [];
  const scelti = scelte.flatMap(s => {
    const def = WIDGET_PREDEFINITI.find(d => d.id === s.id);
    return def ? [{ ...def, visible: s.visible }] : [];
  });
  return [...scelti, ...WIDGET_PREDEFINITI.filter(d => !scelti.some(s => s.id === d.id)).map(d => ({ ...d }))];
}

/** Sposta un riquadro dentro la sua zona; gli altri restano dove sono. */
export function spostaWidget(tutti: DashboardWidget[], zona: ZonaDashboard, da: number, a: number): DashboardWidget[] {
  const zonaW = tutti.filter(x => x.zona === zona);
  const senza = zonaW.filter((_, i) => i !== da);
  const nuova = [...senza.slice(0, a), zonaW[da], ...senza.slice(a)];
  return [...tutti.filter(x => x.zona !== zona), ...nuova];
}
