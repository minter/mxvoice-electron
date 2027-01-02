# Search Module

The Search Module provides comprehensive search functionality for the MxVoice Electron application. It includes basic search, live search with debouncing, and advanced search capabilities.

## Overview

The search module is organized into several sub-modules:

- **search-engine.js** - Core search functionality
- **live-search.js** - Real-time search with debouncing
- **search-form-utils.js** - Search form helper utilities
- **index.js** - Main module interface and coordination

## Features

### Basic Search
- Search across title, artist, and info fields
- Category filtering
- Database query optimization
- Fallback support for legacy database access

### Live Search
- Real-time search as user types
- 300ms debouncing for performance
- Limited to 50 results for speed
- Advanced filter integration

### Advanced Search

The toolbar and menu call `ui.toggleAdvancedSearch()`. Switching panels preserves filter values. Reset clears them.
- Toggle interface for advanced search options
- Title, artist, info, and date filtering
- Smooth animations
- Focus management

## Usage

### Loading the Module

```javascript
import search from './modules/search/index.js';

// Named bindings also exported
import { searchData, performLiveSearch } from './modules/search/index.js';
```

### Basic Search

```javascript
// Perform a basic search
searchData();

// Clear search results
searchModule.clearSearchResults();
```

### Live Search

```javascript
// Perform live search with a term
performLiveSearch('search term');

// Trigger live search with debouncing
search.triggerLiveSearch();
```

### Advanced Search

The toolbar and menu call `ui.toggleAdvancedSearch()`. Switching panels preserves filter values. Reset clears them.


### Query Building

```javascript
// Build a search query
const query = search.buildSearchQuery('search term', true);
console.log(query.queryString);
console.log(query.queryParams);
```

## Module Structure

```
search/
├── index.js             # Main module interface
├── search-engine.js     # Core search functionality
├── live-search.js       # Live search implementation
├── search-form-utils.js # Search form helper utilities
└── README.md            # This documentation
```

## Dependencies

The search module depends on:

- DOM utilities: `Dom` helpers from `modules/dom-utils/index.js`
- Global variables: `fontSize`, `categories`, `db`
- Global functions: `scale_scrollable`, `animateCSS`
- Electron API: `window.secureElectronAPI.database`

## Testing

See `tests/unit/renderer/search-engine.test.js` for query behavior and `tests/e2e/seeded/search/` for the search interface.

## API Reference

### searchData()
Performs a search on the database using current form values.

### performLiveSearch(searchTerm)
Performs a live search with the given search term.

**Parameters:**
- `searchTerm` (string) - The search term to search for

### clearSearchResults()
Clears all search results from the UI.

### triggerLiveSearch()
Triggers a live search with debouncing (300ms delay).

### buildSearchQuery(searchTerm, isLiveSearch)
Builds a SQL query string and parameters for search.

**Parameters:**
- `searchTerm` (string) - The search term
- `isLiveSearch` (boolean) - Whether this is a live search

**Returns:**
- `Object` with `queryString` and `queryParams` properties

## Error Handling

The module includes comprehensive error handling:

- Database API fallback to legacy access
- Graceful degradation when dependencies are missing
- Console logging for debugging
- Try-catch blocks around critical operations

## Performance Considerations

- Live search is debounced to 300ms
- All matches stay available in the renderer. New searches and resets invalidate older responses before rendering or recording analytics.
- Database queries are optimized with prepared statements
- UI updates are batched where possible
- Rendering uses safe DOM creation (no HTML string concatenation). Rows are created with `document.createElement`, text is set via `textContent` (the category in a `.category-tag` span, the title in a `.song-title-text` span with the full title as its tooltip, the time through `formatDuration`), and drag handlers are attached with `addEventListener('dragstart', songDrag)`.
- Up to 100 songs render in one `DocumentFragment`. Larger results use `virtual-results.js` to mount a buffered window, measure wrapped rows and reserve the rest of the height with CSS. The table's `aria-rowcount` includes its heading.
- An offscreen selected song stays mounted and hidden for existing song actions. Tab and arrow keys navigate by result index. Call `disposeResults()` before another feature takes over the table.

## Security Notes

- User-controlled values (e.g., `title`, `artist`, `info`) are never inserted as HTML. We use `textContent` to prevent XSS.
- Inline DOM event attributes (e.g., `ondragstart`) are avoided; events are bound programmatically.

## Integration

The search module integrates with:

- Main renderer process
- Database module
- UI utilities
- Animation system

## Future Enhancements

- Search result caching
- Search history
- Search suggestions
- Fuzzy search matching
- Search result highlighting 