import { beforeEach, describe, expect, it, vi } from 'vitest';

const trackEvent = vi.fn();
const loadSongForPlayback = vi.fn();
const resolveAudioSource = vi.fn();

vi.mock('../../../src/renderer/modules/audio/playback-song-loader.js', () => ({ loadSongForPlayback }));
vi.mock('../../../src/renderer/modules/audio/audio-source-resolver.js', () => ({ resolveAudioSource }));
vi.mock('../../../src/renderer/modules/audio/playback-error-presenter.js', () => ({ showMissingAudioFile: vi.fn() }));
// Stop playback right after the play is counted; sound creation is covered elsewhere
vi.mock('../../../src/renderer/modules/audio/playback-policy.js', () => ({
  calculatePlaybackVolume: () => { throw new Error('stop after tracking'); },
  getCrossfadePolicy: vi.fn(),
  getTrackBounds: vi.fn(),
}));
vi.mock('../../../src/renderer/modules/preferences/profile-preference-adapter.js', () => ({
  getPreference: vi.fn(async () => ({ success: true, value: 0 })),
}));

globalThis.window = {
  secureElectronAPI: {
    analytics: { trackEvent },
    store: { get: async () => ({ success: true, value: '/music' }) },
  },
  debugLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
};
globalThis.document = { querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] };

const manager = await import('../../../src/renderer/modules/audio/audio-manager.js');

describe('playSongFromId song_played tracking', () => {
  beforeEach(() => {
    trackEvent.mockClear();
    loadSongForPlayback.mockReset();
    resolveAudioSource.mockReset();
  });

  it('tracks the trigger method once the audio file resolves', async () => {
    loadSongForPlayback.mockResolvedValue({ success: true, filename: 'a.mp3', row: {} });
    resolveAudioSource.mockResolvedValue({ success: true, source: 'file:///music/a.mp3' });

    await manager.playSongFromId('7', { trigger_method: 'hotkey' });

    await vi.waitFor(() => expect(trackEvent).toHaveBeenCalledWith('song_played', { trigger_method: 'hotkey' }));
  });

  it('reports a missing audio file as a failed play, not as a play', async () => {
    loadSongForPlayback.mockResolvedValue({ success: true, filename: 'gone.mp3', row: { title: 'Gone' } });
    resolveAudioSource.mockResolvedValue({ success: false, reason: 'missing', error: 'ENOENT' });

    await manager.playSongFromId('7', { trigger_method: 'hotkey' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(resolveAudioSource).toHaveBeenCalled();
    expect(trackEvent.mock.calls).toEqual([
      ['song_play_failed', { reason: 'missing_file', trigger_method: 'hotkey' }],
    ]);
  });

  it('reports a file path that could not be resolved as a failed play', async () => {
    loadSongForPlayback.mockResolvedValue({ success: true, filename: '../outside.mp3', row: { title: 'Outside' } });
    resolveAudioSource.mockResolvedValue({ success: false, reason: 'path', error: 'outside the music folder' });

    await manager.playSongFromId('7', { trigger_method: 'search_result' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(trackEvent.mock.calls).toEqual([
      ['song_play_failed', { reason: 'bad_path', trigger_method: 'search_result' }],
    ]);
  });

  it('does not track when the song cannot be loaded', async () => {
    loadSongForPlayback.mockResolvedValue({ success: false, error: 'missing' });

    await manager.playSongFromId('7', { trigger_method: 'hotkey' });

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('does not track without a song id', async () => {
    await manager.playSongFromId(null, { trigger_method: 'hotkey' });

    expect(trackEvent).not.toHaveBeenCalled();
  });
});

describe('playSongFromId show generation stamp', () => {
  it('records the show generation the song was started on', async () => {
    const sharedState = (await import('../../../src/renderer/modules/shared-state.js')).default;
    loadSongForPlayback.mockResolvedValue({ success: false, error: 'missing' });
    sharedState.set('showGeneration', 3);
    sharedState.set('nowPlayingSource', null);

    await manager.playSongFromId('7', { trigger_method: 'hotkey' });

    expect(sharedState.get('nowPlayingSource')).toBe(3);
  });

  it('defaults the stamp to generation 0 before any show is applied', async () => {
    const sharedState = (await import('../../../src/renderer/modules/shared-state.js')).default;
    loadSongForPlayback.mockResolvedValue({ success: false, error: 'missing' });
    sharedState.reset();

    await manager.playSongFromId('7', { trigger_method: 'hotkey' });

    expect(sharedState.get('nowPlayingSource')).toBe(0);
  });
});
