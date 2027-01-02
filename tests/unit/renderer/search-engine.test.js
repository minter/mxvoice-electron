import { beforeEach, describe, expect, it, vi } from 'vitest';

const searchSongs = vi.fn();
const recordSearch = vi.fn();

vi.mock('../../../src/renderer/modules/adapters/secure-adapter.js', () => ({
  secureDatabase: { searchSongs }
}));
vi.mock('../../../src/renderer/modules/analytics/search-tracker.js', () => ({ recordSearch }));
vi.mock('../../../src/renderer/modules/drag-drop/drag-drop-functions.js', () => ({ songDrag: vi.fn() }));

function node(tag = 'div') {
  return {
    tag, id: '', textContent: '', className: '', style: {}, children: [], removed: false,
    appendChild(child) {
      if (child.tag === 'fragment') this.children.push(...child.children);
      else this.children.push(child);
      return child;
    },
    querySelectorAll() { return this.children.filter((child) => child.tag === 'tr' && !child.removed); },
    remove() { this.removed = true; },
    setAttribute(name, value) { this[name] = value; },
    addEventListener: vi.fn(), select: vi.fn()
  };
}

const tbody = node('tbody');
tbody.replaceChildren = (...children) => {
  tbody.children = [];
  children.forEach(child => tbody.appendChild(child));
};
const thead = node('thead');
const omni = node('input');
const category = node('select');

globalThis.window = { debugLog: { info: vi.fn(), warn: vi.fn() } };
globalThis.document = {
  getElementById(id) {
    if (id === 'omni_search') return omni;
    if (id === 'category_select') return category;
    if (id === 'search-loading-indicator') {
      return tbody.children.find((child) => child.id === id && !child.removed) || null;
    }
    return null;
  },
  querySelector(selector) {
    if (selector.endsWith('tbody')) return tbody;
    if (selector.endsWith('thead')) return thead;
    return null;
  },
  createElement: (tag) => node(tag),
  createTextNode: (text) => ({ textContent: text }),
  createDocumentFragment: () => node('fragment')
};

const sharedState = (await import('../../../src/renderer/modules/shared-state.js')).default;
const appendPlayedPill = vi.fn();
vi.mock('../../../src/renderer/modules/shows/played-pills.js', () => ({ appendPlayedPill }));
const searchEngine = await import('../../../src/renderer/modules/search/search-engine.js');

const { performLiveSearch, clearSearchResults } = await import('../../../src/renderer/modules/search/index.js');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('search engine orchestration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tbody.children.length = 0;
    omni.value = '';
    category.value = '*';
    thead.style.display = 'none';
    sharedState.set('categories', { MUS: 'Music' });
  });

  it('uses cached category names and falls back to unknown codes', () => {
    expect(searchEngine.getCategoryNameSync('MUS')).toBe('Music');
    expect(searchEngine.getCategoryNameSync('UNK')).toBe('UNK');
    expect(searchEngine.getCategoryNameSync(null)).toBe('');
  });

  it('builds a basic query, renders wrapped results, and tracks intentional searches', async () => {
    omni.value = 'anthem';
    searchSongs.mockResolvedValue({
      success: true,
      data: [{ id: 7, category: 'MUS', title: 'Anthem', artist: 'Band', info: '', time: '3:00' }]
    });
    searchEngine.searchData();
    await flush();

    expect(searchSongs).toHaveBeenCalledWith({
      category: '*', searchTerm: 'anthem', advancedFilters: null
    });
    expect(recordSearch).toHaveBeenCalledWith({
      signature: JSON.stringify({ category: '*', searchTerm: 'anthem', advancedFilters: null }),
      resultCount: 1,
      source: 'submit',
    });
    const row = tbody.children.find((child) => child.songid === '7');
    expect(row.children[0].children[0]).toMatchObject({ className: 'category-tag', textContent: 'Music' });
    // The played pill goes at the end of the Title cell, not in a column of its own
    expect(row.children).toHaveLength(5);
    expect(appendPlayedPill).toHaveBeenCalledWith(row.children[2], 7);
    expect(row.children[2].children[0]).toMatchObject({ className: 'song-title-text', textContent: 'Anthem', title: 'Anthem' });
  });

  it('does not record programmatic refreshes such as after a song edit', async () => {
    omni.value = 'anthem';
    searchSongs.mockResolvedValue({ success: true, data: [] });
    searchEngine.searchData({ trackAnalytics: false });
    await flush();

    expect(searchSongs).toHaveBeenCalled();
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('ignores an older result that resolves after a newer search', async () => {
    let resolveFirst;
    searchSongs
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({
        success: true, data: [{ id: 2, category: 'MUS', title: 'New', artist: '', info: '', time: '' }]
      });

    omni.value = 'old';
    searchEngine.searchData();
    omni.value = 'new';
    searchEngine.searchData();
    await flush();
    resolveFirst({
      success: true, data: [{ id: 1, category: 'MUS', title: 'Old', artist: '', info: '', time: '' }]
    });
    await flush();

    expect(tbody.children.some((child) => child.songid === '2')).toBe(true);
    expect(tbody.children.some((child) => child.songid === '1')).toBe(false);
  });

  it('ignores a late live response after a submitted search', async () => {
    const pending = Promise.withResolvers();
    searchSongs.mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ success: true, data: [{ id: 2 }] });
    const live = performLiveSearch('old');
    omni.value = 'new';
    searchEngine.searchData();
    await flush();
    pending.resolve({ success: true, data: [{ id: 1 }] });
    await live;
    expect(tbody.children.map(row => row.songid)).toEqual(['2']);
    expect(recordSearch).toHaveBeenCalledOnce();
    expect(recordSearch).toHaveBeenCalledWith(expect.objectContaining({ source: 'submit' }));
  });

  it('invalidates an in-flight search as soon as typing resumes and cancels the timer on clear', async () => {
    vi.useFakeTimers();
    try {
      searchSongs.mockResolvedValueOnce({ success: true, data: [{ id: 1 }] });
      const live = performLiveSearch('old');
      omni.value = 'new';
      searchEngine.triggerLiveSearch();
      await live;
      expect(tbody.children).toHaveLength(0);
      clearSearchResults();
      await vi.advanceTimersByTimeAsync(300);
      expect(searchSongs).toHaveBeenCalledOnce();
      expect(recordSearch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the table empty when cleared during a submitted search', async () => {
    omni.value = 'old';
    searchSongs.mockResolvedValueOnce({ success: true, data: [{ id: 1 }] });
    searchEngine.searchData();
    clearSearchResults();
    await flush();
    expect(tbody.children).toHaveLength(0);
    expect(thead.style.display).toBe('none');
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('removes the loading state after a rejected database call', async () => {
    searchSongs.mockRejectedValue(new Error('database offline'));
    searchEngine.searchData();
    await flush();
    expect(document.getElementById('search-loading-indicator')).toBeNull();
    expect(window.debugLog.warn).toHaveBeenCalledWith(
      '❌ Database API error:', expect.objectContaining({ error: 'database offline' })
    );
  });
});
