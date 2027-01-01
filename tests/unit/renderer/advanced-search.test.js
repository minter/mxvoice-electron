import { expect, it, vi } from 'vitest';

const nodes = {
  '#advanced-search': { visible: false },
  '#advanced_search_button': { setAttribute: vi.fn(), getAttribute() { return this.setAttribute.mock.lastCall?.[1]; }, querySelector: () => null },
  '#title-search': { focus: vi.fn(), value: 'Anthem' },
  '#omni_search': { focus: vi.fn(), value: 'Rock' }
};
vi.mock('../../../src/renderer/modules/dom-utils/index.js', () => ({
  default: {
    $: selector => nodes[selector],
    isVisible: selector => nodes[selector].visible,
    show: selector => { nodes[selector].visible = true; },
    hide: selector => { nodes[selector].visible = false; }
  }
}));
vi.mock('../../../src/renderer/modules/utils/index.js', () => ({
  animateCSS: async () => true,
  scaleScrollable: vi.fn()
}));

const { initializeControls } = await import('../../../src/renderer/modules/ui/controls.js');

it('moves focus and preserves both searches when switching panels', async () => {
  const { toggleAdvancedSearch } = initializeControls();
  const button = nodes['#advanced_search_button'];
  await toggleAdvancedSearch();
  expect(button.setAttribute).toHaveBeenLastCalledWith('aria-expanded', 'true');
  expect(nodes['#title-search'].focus).toHaveBeenCalled();
  expect(nodes['#omni_search'].visible).toBe(false);
  await toggleAdvancedSearch();
  expect(button.setAttribute).toHaveBeenLastCalledWith('aria-expanded', 'false');
  expect(nodes['#omni_search'].focus).toHaveBeenCalled();
  expect(nodes['#advanced-search'].visible).toBe(false);
  expect(nodes['#omni_search'].value).toBe('Rock');
  expect(nodes['#title-search'].value).toBe('Anthem');
});
