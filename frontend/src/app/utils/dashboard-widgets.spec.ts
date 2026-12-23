import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spostaWidget, widgetDaPreferenze, WIDGET_PREDEFINITI } from './dashboard-widgets.ts';

const ids = (l: { id: string }[]) => l.map(x => x.id);

describe('riquadri della dashboard', () => {
  it('senza preferenze, o con preferenze illeggibili, usa quelli predefiniti', () => {
    assert.deepEqual(widgetDaPreferenze(null, null), WIDGET_PREDEFINITI);
    assert.deepEqual(widgetDaPreferenze('{rotto', '42'), WIDGET_PREDEFINITI);
  });

  it('converte la disposizione vecchia tenendo ordine e riquadri nascosti', () => {
    const v3 = JSON.stringify([
      { id: 'table-pagare', visible: true }, { id: 'agenda-todo-row', visible: false },
      { id: 'cashflow-forecast', visible: true }, { id: 'chart-top', visible: false }, { id: 'sparito', visible: true },
    ]);
    const r = widgetDaPreferenze(null, v3);
    assert.deepEqual(ids(r).slice(0, 6), ['table-pagare', 'agenda', 'todo', 'soldi', 'cashflow-forecast', 'chart-top']);
    const visibile = (id: string) => r.find(x => x.id === id)!.visible;
    assert.deepEqual(['agenda', 'todo', 'soldi', 'cashflow-forecast', 'chart-top', 'alerts'].map(visibile), [false, false, true, false, false, true]);
    assert.deepEqual([...ids(r)].sort(), [...ids([...WIDGET_PREDEFINITI])].sort());
  });

  it('le scelte nuove vincono su quelle vecchie', () => {
    const r = widgetDaPreferenze(JSON.stringify([{ id: 'cashflow-forecast', visible: true }]), JSON.stringify([{ id: 'cashflow-forecast', visible: false }]));
    assert.equal(r[0].id, 'cashflow-forecast');
    assert.equal(r[0].visible, true);
  });

  it('riordina dentro la zona senza toccare le altre', () => {
    const r = spostaWidget([...WIDGET_PREDEFINITI], 'lato', 0, 1);
    assert.deepEqual(ids(r.filter(x => x.zona === 'lato')), ['agenda', 'soldi']);
    assert.deepEqual(ids(r.filter(x => x.zona === 'sotto')), ids(WIDGET_PREDEFINITI.filter(x => x.zona === 'sotto')));
    assert.equal(r.length, WIDGET_PREDEFINITI.length);
  });
});
