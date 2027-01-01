/**
 * Search Form Utilities
 *
 * Shared helpers for reading search form values, used by search-engine,
 * live-search, and search/index modules.
 */

/**
 * Read advanced search form field values.
 * @returns {{ title: string, artist: string, info: string, since: string }}
 */
export function getAdvancedSearchValues() {
  return {
    title: (document.getElementById('title-search')?.value || '').trim(),
    artist: (document.getElementById('artist-search')?.value || '').trim(),
    info: (document.getElementById('info-search')?.value || '').trim(),
    since: document.getElementById('date-search')?.value || '',
  };
}

// The closing panel stays in layout until its animation finishes. Route
// input to basic search as soon as the toggle restores the omni field.
export function isAdvancedSearchOpen() {
  const button = document.getElementById('advanced_search_button');
  if (button) return button.getAttribute('aria-expanded') === 'true';
  return document.getElementById('advanced-search')?.offsetParent != null;
}

/**
 * Check whether advanced search is active and has any filters set.
 * @returns {boolean}
 */
export function hasActiveAdvancedFilters() {
  if (!isAdvancedSearchOpen()) return false;
  const { title, artist, info, since } = getAdvancedSearchValues();
  return title.length > 0 || artist.length > 0 || info.length > 0 || since.length > 0;
}

/**
 * Whether search parameters contain anything the user searched for: a term or
 * at least one non-empty advanced field. An open advanced panel always yields
 * an advancedFilters object, even with every field blank.
 * @param {{ searchTerm?: string|null, advancedFilters?: Object|null }} searchParams
 * @returns {boolean}
 */
export function hasSearchCriteria(searchParams) {
  if (searchParams?.searchTerm) return true;
  return Object.values(searchParams?.advancedFilters || {}).some(Boolean);
}
