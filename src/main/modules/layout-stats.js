/**
 * Layout Stats
 *
 * Counts that describe the shape of a profile's shows for the
 * `show_layout_stats` analytics event. Counts only: no show, tab or song
 * names, and no song ids.
 *
 * @module layout-stats
 */

const countAssigned = (tab) => Object.values(tab?.hotkeys ?? {}).filter(Boolean).length;
const countSongs = (tab) => (Array.isArray(tab?.songIds) ? tab.songIds.length : 0);
const isNamed = (tab) => typeof tab?.tabName === 'string' && tab.tabName.trim() !== '';

/**
 * @param {Object|null} doc - the shows document (`shows`, `activeShowId`)
 * @returns {{ show_count: number, colored_show_count: number, hotkey_tabs_used: number,
 *   hotkeys_assigned: number, holding_tank_tabs_used: number, holding_tank_songs: number,
 *   named_tabs: number }} counts for the active show, plus how many shows exist
 */
export function collectLayoutStats(doc) {
  const shows = Array.isArray(doc?.shows) ? doc.shows : [];
  const active = shows.find((show) => show?.id === doc?.activeShowId) ?? null;
  const hotkeyTabs = Array.isArray(active?.layout?.hotkeys) ? active.layout.hotkeys : [];
  const tankTabs = Array.isArray(active?.layout?.holdingTank) ? active.layout.holdingTank : [];
  return {
    show_count: shows.length,
    colored_show_count: shows.filter((show) => !!show?.color).length,
    hotkey_tabs_used: hotkeyTabs.filter((tab) => countAssigned(tab) > 0).length,
    hotkeys_assigned: hotkeyTabs.reduce((sum, tab) => sum + countAssigned(tab), 0),
    holding_tank_tabs_used: tankTabs.filter((tab) => countSongs(tab) > 0).length,
    holding_tank_songs: tankTabs.reduce((sum, tab) => sum + countSongs(tab), 0),
    named_tabs: [...hotkeyTabs, ...tankTabs].filter(isNamed).length,
  };
}
