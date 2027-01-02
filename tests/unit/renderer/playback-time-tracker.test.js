import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let sharedState;
let howlerUtils;
let timer;
let elements;
let position;
let sound;

function element() {
  let text = '';
  const el = { style: {}, textWrites: 0 };
  Object.defineProperty(el, 'textContent', { get: () => text, set: (value) => { text = value; el.textWrites++; } });
  return el;
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  elements = { audio_progress: element(), timer: element(), duration: element() };
  vi.stubGlobal('document', { getElementById: (id) => elements[id] ?? null });
  vi.stubGlobal('window', { songEndedFromTrimPoint: vi.fn(), triggerEarlyCrossfade: vi.fn() });
  // A minimized window gets no animation frames
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  const started = Date.now();
  position = (base = 0) => base + (Date.now() - started) / 1000;
  sound = { state: () => 'loaded', seek: () => position(), duration: () => 100, stop: vi.fn() };
  sharedState = (await import('../../../src/renderer/modules/shared-state.js')).default;
  ({ howlerUtils } = await import('../../../src/renderer/modules/audio/audio-utils.js'));
  timer = await import('../../../src/renderer/modules/audio/playback-timer.js');
  sharedState.set('sound', sound);
});

afterEach(() => {
  timer?.stopPlaybackTimer();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('playback time tracker', () => {
  it('ends a trimmed song within a few milliseconds of its trim point without animation frames', () => {
    sharedState.set('trackEndTime', 1.5);
    howlerUtils.updateTimeTracker();
    vi.advanceTimersByTime(1499);
    expect(sound.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(6);
    expect(sound.stop).toHaveBeenCalledOnce();
    expect(window.songEndedFromTrimPoint).toHaveBeenCalledOnce();
  });

  it('offers the playlist an early crossfade without animation frames', () => {
    sharedState.set('autoplay', true);
    sharedState.set('holdingTankMode', 'playlist');
    howlerUtils.updateTimeTracker();
    window.triggerEarlyCrossfade.mockClear();
    vi.advanceTimersByTime(1000);
    expect(window.triggerEarlyCrossfade.mock.lastCall[0]).toBeCloseTo(99, 0);
  });

  it('moves the progress bar at most 20 times a second', () => {
    const seek = vi.spyOn(sound, 'seek');
    howlerUtils.updateTimeTracker();
    vi.advanceTimersByTime(1000);
    expect(seek.mock.calls.length).toBeGreaterThan(8);
    expect(seek.mock.calls.length).toBeLessThanOrEqual(20);
    expect(parseFloat(elements.audio_progress.style.width)).toBeCloseTo(1, 0);
  });

  it('writes the clock only when the displayed second changes', () => {
    howlerUtils.updateTimeTracker();
    vi.advanceTimersByTime(2000);
    expect(elements.timer.textContent).toBe('0:02');
    expect(elements.timer.textWrites).toBe(3);
    expect(elements.duration.textWrites).toBe(3);
  });

  it('stops updating once the timer is stopped', () => {
    howlerUtils.updateTimeTracker();
    timer.stopPlaybackTimer();
    sharedState.set('trackEndTime', 1);
    vi.advanceTimersByTime(3000);
    expect(sound.stop).not.toHaveBeenCalled();
  });

  it('keeps a single loop when tracking starts again on resume', () => {
    howlerUtils.updateTimeTracker();
    howlerUtils.updateTimeTracker();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('stops polling when the sound is gone', () => {
    sharedState.set('sound', null);
    howlerUtils.updateTimeTracker();
    expect(vi.getTimerCount()).toBe(0);
  });
});
