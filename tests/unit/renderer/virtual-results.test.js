import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RowOffsets, disposeResults, firstResult, mountResults, moveResultSelection, removeResult
} from '../../../src/renderer/modules/search/virtual-results.js';

const measured = height => ({ getBoundingClientRect: () => ({ height }) });

describe('search result offsets', () => {
  it('maps exact boundaries, fractional heights and large jumps to the right row', () => {
    const sizes = new RowOffsets(50000);
    sizes.measure(1, [measured(72.5), measured(0), measured(19)]);
    expect(sizes.indexAt(-1)).toBe(0);
    expect(sizes.indexAt(26)).toBe(1);
    expect(sizes.indexAt(98.49)).toBe(1);
    expect(sizes.indexAt(98.5)).toBe(2);
    expect(sizes.indexAt(124.5)).toBe(3);
    expect(sizes.indexAt(143.5)).toBe(4);
    expect(sizes.indexAt(1e8)).toBe(49999);
  });

  it('keeps measured heights when removing a song', () => {
    const sizes = new RowOffsets(4);
    sizes.measure(0, [30, 44, 60, 80].map(measured));
    sizes.remove(1);
    expect([...sizes.offsets]).toEqual([0, 30, 90, 170]);
    sizes.remove(2);
    expect([...sizes.offsets]).toEqual([0, 30, 90]);
  });
});

describe('virtual search lifecycle', () => {
  afterEach(() => {
    disposeResults();
    vi.unstubAllGlobals();
  });

  it('keeps a bounded window and preserves the selected node through scrolling and deletion', () => {
    let resize;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { resize = callback; }
      observe() {}
      disconnect = disconnect;
    });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '11px' }));
    const viewport = Object.assign(new EventTarget(), {
      scrollTop: 0, clientWidth: 450, clientHeight: 400, scrollHeight: 260000
    });
    const table = {
      parentElement: viewport, tHead: { offsetHeight: 25 },
      classList: { add: vi.fn(), toggle: vi.fn(), remove: vi.fn() },
      setAttribute: vi.fn(), removeAttribute: vi.fn()
    };
    const children = [];
    const body = {
      parentElement: table, style: { setProperty: vi.fn(), removeProperty: vi.fn() },
      replaceChildren() { children.length = 0; },
      get firstElementChild() { return children[0]; },
      insertBefore(node, position) {
        node.remove();
        children.splice(position ? children.indexOf(position) : children.length, 0, node);
      }
    };
    const create = song => ({
      ...measured(26), parentElement: body, song, dataset: {},
      setAttribute: vi.fn(), scrollIntoView: vi.fn(),
      get nextElementSibling() { return children[children.indexOf(this) + 1]; },
      remove() {
        const index = children.indexOf(this);
        if (index !== -1) children.splice(index, 1);
      },
      removeAttribute() { this.id = ''; }
    });
    const songs = Array.from({ length: 10000 }, (_, id) => ({ id }));
    mountResults(body, songs, create);
    const selected = firstResult();
    selected.id = 'selected_row';
    viewport.scrollTop = 130000;
    viewport.dispatchEvent(new Event('scroll'));
    expect(children.length).toBeLessThan(60);
    expect(children.some(node => node.song.id === 5000)).toBe(true);
    expect(selected.hidden).toBe(true);
    viewport.clientWidth = 500;
    resize();
    expect(moveResultSelection(selected, 1)).toBe(true);
    expect(children[1].id).toBe('selected_row');
    const second = children[1];
    removeResult('0');
    expect(firstResult()).toBe(second);
    expect(second.id).toBe('selected_row');
    expect(table.setAttribute).toHaveBeenLastCalledWith('aria-rowcount', 10000);
    expect(moveResultSelection(second, -1)).toBe(true);
    expect(second.id).toBe('');
    disposeResults();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(table.removeAttribute).toHaveBeenCalledWith('aria-rowcount');
    viewport.scrollTop = 50000;
    viewport.dispatchEvent(new Event('scroll'));
    expect(children[0]).toBe(second);
    expect(moveResultSelection(second, 1)).toBe(false);
  });
});
