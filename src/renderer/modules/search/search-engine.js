import { disposeResults } from './virtual-results.js';
/**
 * Search Engine Module
 * 
 * This module handles the main search functionality including
 * search data retrieval, live search, and category management.
 */

// Import shared state
import sharedState from '../shared-state.js';
import { isAdvancedSearchOpen, getAdvancedSearchValues, hasActiveAdvancedFilters, hasSearchCriteria } from './search-form-utils.js';
import { secureDatabase } from '../adapters/secure-adapter.js';
import { recordSearch } from '../analytics/search-tracker.js';
import { invalidateSearch, isCurrentSearch, scheduleSearch } from './search-timeout.js';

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

// Import live search functionality
import * as liveSearch from './live-search.js';
import { renderResults, getCategoryName as getCategoryNameSync } from './search-results.js';

/**
 * Perform search and display results
 * This function handles the main search functionality
 *
 * @param {Object} [options]
 * @param {boolean} [options.trackAnalytics=true] - False for programmatic refreshes (e.g. after a song edit)
 */
function searchData({ trackAnalytics = true } = {}) {
  const thisSearchId = invalidateSearch();

  debugLog?.info('🔍 Search data function called', {
    module: 'search-engine',
    function: 'searchData',
    searchId: thisSearchId
  });
  
  // Get search term and category
  const searchTerm = (document.getElementById('omni_search')?.value || '').trim();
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
    // Apply search term filter for basic search
    if (searchTerm.length) {
      searchParams.searchTerm = searchTerm;
    }
  }

  disposeResults();
  // Clear previous results and show loading indicator
  const thead = document.querySelector('#search_results thead');
  const tbody = document.querySelector('#search_results tbody');
  if (thead) thead.style.display = '';
  
  // Show loading indicator
  if (tbody) {
    const loadingRow = document.createElement('tr');
    loadingRow.id = 'search-loading-indicator';
    const loadingCell = document.createElement('td');
    loadingCell.colSpan = 5;
    loadingCell.style.textAlign = 'center';
    loadingCell.style.padding = '20px';
    const spinnerIcon = document.createElement('i');
    spinnerIcon.className = 'fas fa-spinner fa-spin';
    loadingCell.appendChild(spinnerIcon);
    loadingCell.appendChild(document.createTextNode(' Searching...'));
    loadingRow.appendChild(loadingCell);
    tbody.replaceChildren(loadingRow);
  }

  // Get font size from shared state
  const fontSize = sharedState.get('fontSize') || 11;

  secureDatabase.searchSongs(searchParams).then(result => {
    if (!isCurrentSearch(thisSearchId)) return;

    if (result.success) {
      // Only track intentional searches (has search term or advanced filters), not "show all" loads
      if (trackAnalytics && hasSearchCriteria(searchParams)) {
        recordSearch({
          signature: JSON.stringify(searchParams),
          resultCount: result.data?.length || 0,
          source: 'submit',
        });
      }
      renderResults(tbody, result.data, fontSize);
      if (typeof scaleScrollable === 'function') {
        scaleScrollable();
      }
      document.getElementById('omni_search')?.select();
    } else {
      debugLog?.warn('❌ Search query failed:', {
        module: 'search-engine',
        function: 'searchData',
        error: result.error
      });

      // Remove loading indicator on error
      const loadingIndicator = document.getElementById('search-loading-indicator');
      if (loadingIndicator) {
        loadingIndicator.remove();
      }
    }
  }).catch(error => {
    if (!isCurrentSearch(thisSearchId)) return;

    debugLog?.warn('❌ Database API error:', {
      module: 'search-engine',
      function: 'searchData',
      error: error.message
    });

    // Remove loading indicator on error
    const loadingIndicator = document.getElementById('search-loading-indicator');
    if (loadingIndicator) {
      loadingIndicator.remove();
    }
  });
}

/**
 * Trigger live search with debouncing
 * This function handles the debounced live search functionality
 */
function triggerLiveSearch() {
  const searchTerm = (document.getElementById('omni_search')?.value || '').trim();

  document.getElementById('search-loading-indicator')?.remove();
  scheduleSearch(() => {
    // Check if we have either a search term or advanced search filters
    const hasSearchTerm = searchTerm.length >= 2;
    const hasAdvancedFilters = hasActiveAdvancedFilters();

    if (hasSearchTerm || hasAdvancedFilters) {
      if (typeof liveSearch.performLiveSearch === 'function') {
        liveSearch.performLiveSearch(searchTerm);
      } else {
        debugLog?.warn('performLiveSearch function not available', {
          module: 'search-engine',
          function: 'triggerLiveSearch'
        });
      }
    } else {
      // Clear results when no search term and no advanced filters
      const thead2 = document.querySelector('#search_results thead');
      const tbody2 = document.querySelector('#search_results tbody');
      disposeResults();
      tbody2?.replaceChildren();
      if (thead2) thead2.style.display = 'none';
    }
  });
}

// Export individual functions for direct access
export {
  searchData,
  triggerLiveSearch,
  getCategoryNameSync
};

// Default export for module loading
export default {
  searchData,
  triggerLiveSearch,
  getCategoryNameSync
};
