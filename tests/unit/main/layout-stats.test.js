import { describe, expect, it } from 'vitest';
import { collectLayoutStats } from '../../../src/main/modules/layout-stats.js';
import { addShow, createDocument, normalizeLayout } from '../../../src/main/modules/show-document.js';

describe('collectLayoutStats', () => {
  it('counts the active show and how many shows exist', () => {
    let n = 0;
    const layout = normalizeLayout({
      hotkeys: [
        { tabNumber: 1, tabName: 'Openers', hotkeys: { f1: '10', f2: '11', f5: '12' } },
        { tabNumber: 3, hotkeys: { f12: '13' } },
      ],
      holdingTank: [{ tabNumber: 2, tabName: 'Warmup', songIds: ['20', '21'] }],
    });
    const base = createDocument(layout, { now: 1, newId: () => `show-${++n}` });
    const { doc } = addShow(base, { name: 'Second', layout: normalizeLayout(null), color: 'teal', now: 2, newId: () => `show-${++n}` });

    expect(collectLayoutStats({ ...doc, activeShowId: base.activeShowId })).toEqual({
      show_count: 2,
      colored_show_count: 1,
      hotkey_tabs_used: 2,
      hotkeys_assigned: 4,
      holding_tank_tabs_used: 1,
      holding_tank_songs: 2,
      named_tabs: 2,
    });
  });

  it('sends counts only: no names and no song ids', () => {
    const doc = createDocument(normalizeLayout({
      hotkeys: [{ tabNumber: 1, tabName: 'Secret Tab', hotkeys: { f1: '98765' } }],
    }), { name: 'Secret Show', now: 1, newId: () => 'show-1' });
    const text = JSON.stringify(collectLayoutStats(doc));
    expect(text).not.toMatch(/Secret|98765/);
    expect(Object.values(collectLayoutStats(doc)).every((value) => typeof value === 'number')).toBe(true);
  });

  it.each([[null], [undefined], [{}], [{ shows: 'x' }], [{ shows: [], activeShowId: 'gone' }]])(
    'returns zeros for a missing or empty document (%j)',
    (doc) => {
      expect(collectLayoutStats(doc)).toEqual({
        show_count: 0,
        colored_show_count: 0,
        hotkey_tabs_used: 0,
        hotkeys_assigned: 0,
        holding_tank_tabs_used: 0,
        holding_tank_songs: 0,
        named_tabs: 0,
      });
    }
  );
});
