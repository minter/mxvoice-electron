import { describe, expect, it, vi } from 'vitest';
import { showActivePlayback } from '../../../src/renderer/modules/audio/playback-ui-presenter.js';

describe('playback UI presenter', () => {
  it('updates now-playing text and transport controls', () => {
    const elements = Object.fromEntries(['song_now_playing', 'play_button', 'pause_button', 'stop_button'].map((id) => [id, {
      appendChild: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn(),
      classList: { add: vi.fn(), remove: vi.fn() }, style: {}
    }]));
    const documentTarget = {
      getElementById: (id) => elements[id],
      createElement: () => ({}),
      createTextNode: (text) => ({ text })
    };
    showActivePlayback({ songId: 42, row: { title: 'Theme', artist: 'Band' }, documentTarget });
    expect(elements.song_now_playing.setAttribute).toHaveBeenCalledWith('songid', '42');
    expect(elements.song_now_playing.appendChild).toHaveBeenLastCalledWith({ text: ' Theme by Band' });
    expect(elements.pause_button.classList.remove).toHaveBeenCalledWith('d-none');
    expect(elements.stop_button.removeAttribute).toHaveBeenCalledWith('disabled');
  });
});
