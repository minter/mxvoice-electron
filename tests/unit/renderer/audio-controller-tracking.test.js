import { beforeEach, describe, expect, it, vi } from 'vitest';

const trackEvent = vi.fn();
const elements = new Map();
function element() {
  const classes = new Set();
  return {
    classList: { add: (x) => classes.add(x), remove: (x) => classes.delete(x), contains: (x) => classes.has(x) },
    style: {}, textContent: '', getAttribute: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn(),
  };
}

vi.mock('../../../src/renderer/modules/preferences/profile-preference-adapter.js', () => ({
  getPreference: vi.fn(async () => ({ success: true, value: 3 })),
}));

globalThis.window = {
  debugLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  secureElectronAPI: { analytics: { trackEvent } },
};
globalThis.document = {
  getElementById: (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
  querySelector: vi.fn(() => null),
  querySelectorAll: vi.fn(() => []),
};
globalThis.cancelAnimationFrame = vi.fn();

const sharedState = (await import('../../../src/renderer/modules/shared-state.js')).default;
const audio = await import('../../../src/renderer/modules/audio/audio-controller.js');

function fakeSound({ playing = true } = {}) {
  let isPlaying = playing;
  return {
    playing: () => isPlaying,
    pause: vi.fn(() => { isPlaying = false; }),
    play: vi.fn(() => { isPlaying = true; }),
    unload: vi.fn(),
    volume: vi.fn(() => 1),
    fade: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  };
}

const actions = () => trackEvent.mock.calls.map(([name, props]) => [name, props.action]);

describe('audio controller playback_control tracking', () => {
  beforeEach(() => {
    elements.clear();
    trackEvent.mockClear();
    sharedState.reset();
  });

  it('reports a stop and a stop with a fade', async () => {
    sharedState.set('sound', fakeSound());
    audio.stopPlaying();
    sharedState.set('sound', fakeSound());
    audio.stopPlaying(true);
    expect(actions()).toEqual([['playback_control', 'stop'], ['playback_control', 'stop_fade']]);
  });

  it('reports the cut that ends a fade already under way as a plain stop', async () => {
    sharedState.set('sound', fakeSound());
    audio.stopPlaying(true);
    audio.stopPlaying(true);
    expect(actions()).toEqual([['playback_control', 'stop_fade'], ['playback_control', 'stop']]);
  });

  it('reports nothing when Stop is pressed with nothing playing', () => {
    audio.stopPlaying();
    audio.pausePlaying();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('reports pause, pause with a fade, and resume', () => {
    const sound = fakeSound();
    sharedState.set('sound', sound);
    audio.pausePlaying();
    audio.pausePlaying();
    audio.pausePlaying(true);
    expect(actions()).toEqual([
      ['playback_control', 'pause'],
      ['playback_control', 'resume'],
      ['playback_control', 'pause_fade'],
    ]);
  });

  it('reports nothing for a pause ignored during a fade-out stop', () => {
    sharedState.set('sound', fakeSound());
    audio.stopPlaying(true);
    trackEvent.mockClear();
    audio.pausePlaying();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('reports loop on and off', () => {
    audio.loop_on(true);
    audio.loop_on(false);
    expect(actions()).toEqual([['playback_control', 'loop_on'], ['playback_control', 'loop_off']]);
  });
});
