import { afterEach, expect, it, vi } from 'vitest';
import { animateCSS } from '../../../src/renderer/modules/utils/animation-utils.js';

afterEach(() => vi.unstubAllGlobals());

it('settles interrupted transitions without letting them hide a reopened panel', async () => {
  vi.stubGlobal('window', {});
  const first = Promise.withResolvers();
  const node = { animate: vi.fn()
    .mockReturnValueOnce({
      finished: first.promise,
      cancel: () => first.reject(new DOMException('Interrupted', 'AbortError'))
    })
    .mockReturnValueOnce({ finished: Promise.resolve() }) };
  const closing = animateCSS(node, 'fadeOutUp');
  const opening = animateCSS(node, 'fadeInDown');
  expect(await closing).toBe(false);
  expect(await opening).toBe(true);
});

it('completes immediately when reduced motion is requested', async () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
  const node = { animate: vi.fn() };
  expect(await animateCSS(node, 'fadeInUp')).toBe(true);
  expect(node.animate).not.toHaveBeenCalled();
});
