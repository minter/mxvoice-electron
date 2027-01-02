import { disposeResults } from './virtual-results.js';
/**
 * Live Search Module
 * 
 * Handles real-time search functionality that provides instant results
 * as the user types. This module implements debounced search with
 * advanced filtering capabilities.
 */

import { isAdvancedSearchOpen, getAdvancedSearchValues, hasSearchCriteria } from './search-form-utils.js';
import { getCachedCategories, getCategoryName, renderResults } from './search-results.js';
import { invalidateSearch, isCurrentSearch } from './search-timeout.js';
import { secureDatabase } from '../adapters/secure-adapter.js';
import { recordSearch } from '../analytics/search-tracker.js';
import { scaleScrollable } from '../utils/index.js';

// Import debug logger
let debugLog = null;
try {
  // Try to get debug logger from global scope
  if (window.debugLog) {
    debugLog = window.debugLog;
  }
} catch (_error) {
  // Debug logger not available
}

/**
 * Perform live search with real-time results
 * 
 * @param {string} searchTerm - The search term to search for
 */
function performLiveSearch(searchTerm) {
  debugLog?.info("performLiveSearch called with:", {
    module: 'live-search',
    function: 'performLiveSearch',
    searchTerm: searchTerm
  });

  const searchId = invalidateSearch();
  const tbody = document.querySelector('#search_results tbody');
  disposeResults();
  tbody?.replaceChildren();
  const thead = document.querySelector('#search_results thead');
  if (thead) thead.style.display = '';
  const category = document.getElementById('category_select')?.value;

  // Build structured search parameters
  const searchParams = {
    category: category,  // '*' for all categories
    searchTerm: null,
    advancedFilters: null
  };

  // Apply advanced search filters if advanced search is visible
  if (isAdvancedSearchOpen()) {
    searchParams.advancedFilters = getAdvancedSearchValues();
  } else {
    // Apply omni search filter
    if (searchTerm && searchTerm.length >= 2) {
      searchParams.searchTerm = searchTerm;
    }
  }

  // Use named database operation for live search
  return secureDatabase.searchSongs(searchParams).then(result => {
    if (!isCurrentSearch(searchId)) return;
    if (result.success) {
      if (hasSearchCriteria(searchParams)) {
        recordSearch({
          signature: JSON.stringify(searchParams),
          resultCount: result.data.length,
          source: 'live',
        });
      }
      debugLog?.info(`🔍 Live search returned ${result.data.length} results`, {
        module: 'live-search',
        function: 'performLiveSearch',
        resultCount: result.data.length
      });
      renderResults(tbody, result.data, 11);
      scaleScrollable();
    } else {
      debugLog?.warn('❌ Live search failed:', {
        module: 'live-search',
        function: 'performLiveSearch',
        error: result.error
      });
    }
  }).catch(error => {
    if (!isCurrentSearch(searchId)) return;
    debugLog?.warn('❌ Live search database error:', {
      module: 'live-search',
      function: 'performLiveSearch',
      error: error.message
    });
  });
}

// Export individual functions for direct access
export {
  performLiveSearch,
  getCachedCategories,
  getCategoryName
};

// Default export for module loading
export default {
  performLiveSearch,
  getCachedCategories,
  getCategoryName
};
