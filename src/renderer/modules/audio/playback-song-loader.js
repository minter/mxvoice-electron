async function loadSongForPlayback(songId, database) {
  try {
    const result = await database.getPlaybackSong(songId);
    const row = result?.data;
    if (!row) return { success: false, error: result?.error || 'Song not found' };
    if (!row.filename) return { success: false, error: 'Song has no filename' };
    if (result.success && !result.filePath) return { success: false, error: 'Missing playback path' };
    if (!result.success && !result.reason) return { success: false, error: result.error };
    // A valid row with an unavailable file still needs the usual error UI.
    const sourceResult = result.success
      ? { success: true, source: [result.filePath] }
      : { success: false, reason: result.reason, error: result.error };
    return { success: true, filename: row.filename, row, sourceResult };
  } catch (error) {
    return { success: false, error: error.message, cause: error };
  }
}

export { loadSongForPlayback };
export default loadSongForPlayback;
