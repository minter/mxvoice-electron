import { describe, expect, it } from 'vitest';
import { loadSongForPlayback } from '../../../src/renderer/modules/audio/playback-song-loader.js';

const row = { id: 4, filename: 'theme.mp3' };
const load = result => loadSongForPlayback(4, { getPlaybackSong: async () => result });

describe('playback song loader', () => {
  it('uses the authorized path and fresh metadata from the same response', async () => {
    await expect(load({ success: true, data: row, filePath: '/music/theme.mp3' })).resolves.toEqual({
      success: true, filename: row.filename, row,
      sourceResult: { success: true, source: ['/music/theme.mp3'] }
    });
  });

  it('keeps the song for the missing-file message without providing a playable source', async () => {
    await expect(load({ success: false, data: row, reason: 'missing', error: 'ENOENT' })).resolves.toEqual({
      success: true, filename: row.filename, row,
      sourceResult: { success: false, reason: 'missing', error: 'ENOENT' }
    });
  });

  it('rejects missing rows, filenames, unchecked paths and query errors', async () => {
    await expect(load({ success: false })).resolves.toMatchObject({ success: false, error: 'Song not found' });
    await expect(load({ success: true, data: { id: 4 } })).resolves.toMatchObject({ success: false, error: 'Song has no filename' });
    await expect(load({ success: true, data: row })).resolves.toMatchObject({ success: false });
    await expect(loadSongForPlayback(4, {
      getPlaybackSong: async () => { throw new Error('database offline'); }
    })).resolves.toMatchObject({ success: false, error: 'database offline' });
  });
});
