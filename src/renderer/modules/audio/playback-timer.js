// Drives the playing song's clock, trim point and early crossfade. A timer,
// not requestAnimationFrame: a minimized window gets no animation frames, and
// redrawing the clock on every frame kept the renderer busy for a whole song.
const TICK_MS = 66;
const MIN_TICK_MS = 4;
let handle = null;

export function stopPlaybackTimer() {
  clearTimeout(handle);
  handle = null;
}

/**
 * Run the next tick, replacing any tick already waiting
 * @param {Function} tick
 * @param {number} dueMs - time until something must happen, if sooner than a normal tick
 */
export function schedulePlaybackTick(tick, dueMs = TICK_MS) {
  stopPlaybackTimer();
  handle = setTimeout(() => {
    handle = null;
    tick();
  }, Math.max(MIN_TICK_MS, Math.min(TICK_MS, dueMs)));
}
