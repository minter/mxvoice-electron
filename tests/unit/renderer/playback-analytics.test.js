import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeSoundError,
  resolvePlaybackTrigger,
  trackPlaybackControl,
  trackPlaybackFailed,
  trackSongPlayed,
} from '../../../src/renderer/modules/audio/playback-analytics.js';
import { recordSearch, resetSearchTracker } from '../../../src/renderer/modules/analytics/search-tracker.js';

function row({ songid = '7', container = null } = {}) {
  return {
    getAttribute: (name) => (name === 'songid' ? songid : null),
    closest: (selector) => (selector === container ? {} : null),
  };
}

describe('resolvePlaybackTrigger', () => {
  it('falls back to hotkey when there is no selected row', () => {
    expect(resolvePlaybackTrigger({ selectedRow: null })).toBe('hotkey');
  });

  it('falls back to hotkey when the selected row has no song', () => {
    expect(resolvePlaybackTrigger({ selectedRow: row({ songid: null }) })).toBe('hotkey');
  });

  it('reports holding_tank for a holding tank row in storage mode', () => {
    const selectedRow = row({ container: '#holding-tank-column' });
    expect(resolvePlaybackTrigger({ selectedRow, holdingTankMode: 'storage' })).toBe('holding_tank');
  });

  it('reports playlist for a holding tank row in playlist mode', () => {
    const selectedRow = row({ container: '#holding-tank-column' });
    expect(resolvePlaybackTrigger({ selectedRow, holdingTankMode: 'playlist' })).toBe('playlist');
  });

  it('reports hotkey for a selected hotkey row', () => {
    expect(resolvePlaybackTrigger({ selectedRow: row({ container: '.hotkeys' }) })).toBe('hotkey');
  });

  it('reports search_result for any other selected row', () => {
    expect(resolvePlaybackTrigger({ selectedRow: row() })).toBe('search_result');
  });
});

describe('trackSongPlayed', () => {
  const trackEvent = vi.fn();

  beforeEach(() => {
    trackEvent.mockClear();
    globalThis.window = { secureElectronAPI: { analytics: { trackEvent } } };
    resetSearchTracker();
  });

  it('sends song_played with the trigger method', () => {
    trackSongPlayed('hotkey');
    expect(trackEvent).toHaveBeenCalledWith('song_played', { trigger_method: 'hotkey' });
  });

  it('labels plays without a trigger as unknown', () => {
    trackSongPlayed();
    expect(trackEvent).toHaveBeenCalledWith('song_played', { trigger_method: 'unknown' });
  });

  it('sends a pending search before the play so funnels see search first', () => {
    recordSearch({ signature: 'abc', resultCount: 3, source: 'live' });

    trackSongPlayed('search_result');

    expect(trackEvent.mock.calls.map(([name]) => name)).toEqual(['search_performed', 'song_played']);
  });

  it('is a no-op when analytics is unavailable', () => {
    globalThis.window = {};
    expect(() => trackSongPlayed('hotkey')).not.toThrow();
  });
});

describe('describeSoundError', () => {
  it.each([
    [4, 'media_error_4'],
    [2, 'media_error_2'],
    ['Decoding audio data failed.', 'decode'],
    ['Unable to decode audio data', 'decode'],
    ['Failed loading audio file with status: 0.', 'file_request'],
    ['Playback was unable to start. This is most commonly an issue on mobile devices and Chrome where playback was not within a user interaction.', 'audio_locked'],
    ['file:///C:/Users/someone/Music/secret song.mp3 would not open', 'other'],
    ['', 'unknown'],
    [undefined, 'unknown'],
    [null, 'unknown'],
  ])('labels %j as %s', (error, label) => {
    expect(describeSoundError(error)).toBe(label);
  });
});

describe('trackPlaybackFailed', () => {
  let trackEvent;

  beforeEach(() => {
    trackEvent = vi.fn();
    globalThis.window = { secureElectronAPI: { analytics: { trackEvent } } };
  });

  it('sends the reason and where the play came from', () => {
    trackPlaybackFailed('missing_file', { triggerMethod: 'hotkey' });
    expect(trackEvent).toHaveBeenCalledWith('song_play_failed', { reason: 'missing_file', trigger_method: 'hotkey' });
  });

  it('sends a label for the sound error, never its text', () => {
    trackPlaybackFailed('load_error', { triggerMethod: 'playlist', error: 'file:///C:/Users/someone/Music/secret.mp3 Decoding audio data failed.' });
    expect(trackEvent).toHaveBeenCalledWith('song_play_failed', {
      reason: 'load_error', trigger_method: 'playlist', error_code: 'decode',
    });
    expect(JSON.stringify(trackEvent.mock.calls)).not.toMatch(/someone|secret/);
  });

  it('falls back to an unknown trigger and is a no-op without analytics', () => {
    trackPlaybackFailed('play_error');
    expect(trackEvent).toHaveBeenCalledWith('song_play_failed', { reason: 'play_error', trigger_method: 'unknown' });
    globalThis.window = {};
    expect(() => trackPlaybackFailed('play_error')).not.toThrow();
  });
});

describe('trackPlaybackControl', () => {
  it('sends the action and is a no-op without analytics', () => {
    const trackEvent = vi.fn();
    globalThis.window = { secureElectronAPI: { analytics: { trackEvent } } };
    trackPlaybackControl('stop_fade');
    expect(trackEvent).toHaveBeenCalledWith('playback_control', { action: 'stop_fade' });
    globalThis.window = {};
    expect(() => trackPlaybackControl('stop')).not.toThrow();
  });
});
