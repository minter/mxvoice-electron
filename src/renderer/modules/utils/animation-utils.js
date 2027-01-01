const above = { opacity: 0, transform: 'translateY(-100%)' };
const below = { opacity: 0, transform: 'translateY(100%)' };
const shown = { opacity: 1, transform: 'translateY(0)' };
const effects = {
  fadeInDown: [above, shown],
  fadeOutUp: [shown, above],
  fadeInUp: [below, shown],
  fadeOutDown: [shown, below],
  flipInX: [
    { opacity: 0, transform: 'perspective(500px) rotateX(80deg)' },
    { opacity: 1, transform: 'perspective(500px) rotateX(-10deg)' },
    { transform: 'perspective(500px) rotateX(0)' }
  ],
  jello: [0, -6, 4, -2, 1, 0].map(angle => ({ transform: `skewX(${angle}deg)` }))
};
const active = new WeakMap();

// Only the latest transition may commit its final visibility change.
export async function animateCSS(element, effect) {
  const node = typeof element === 'string' ? document.querySelector(element) : element;
  if (!node) return false;
  active.get(node)?.cancel();
  if (!node.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;

  const animation = node.animate(effects[effect], { duration: 1000, easing: 'ease-in-out' });
  active.set(node, animation);
  try {
    await animation.finished;
    return active.get(node) === animation;
  } catch (error) {
    if (error.name === 'AbortError') return false;
    throw error;
  } finally {
    if (active.get(node) === animation) active.delete(node);
  }
}

export default { animateCSS };
