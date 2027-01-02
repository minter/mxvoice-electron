import { removeResult } from '../search/virtual-results.js';
/**
 * Song Removal Operations
 * 
 * Handles deleting songs from the database and removing songs from
 * holding tank and hotkey collections
 */

// Import debug logger
let debugLog = null;
try {
  if (window.debugLog) {
    debugLog = window.debugLog;
  }
} catch (_error) {
  // Debug logger not available
}

// Import secure adapters
import {
  secureAnalytics,
  secureDatabase,
  secureFileSystem,
  securePath,
  secureStore
} from '../adapters/secure-adapter.js';
import { customConfirm } from '../utils/index.js';
import { getSongActionTarget } from '../ui/song-action-target.js';

let moduleRegistry = {};

export function configureSongRemovalDependencies(dependencies = {}) {
  moduleRegistry = dependencies.moduleRegistry || {};
}

/**
 * Deletes a song from the database and removes the associated file
 * Also removes the song from all UI elements (holding tank, hotkeys, search results)
 */
export function deleteSong() {
  const songId = document.getElementById('selected_row')?.getAttribute('songid');
  if (songId) {
    debugLog?.info(`Preparing to delete song ${songId}`, { module: 'song-management', function: 'deleteSong' });
    return secureDatabase.getSongById(songId).then(async (songResult) => {
      const rows = songResult?.data || songResult;
      const songRow = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      const filename = songRow?.filename;
    
      return customConfirm(`Are you sure you want to delete ${songRow?.title || 'this song'} from Mx. Voice permanently?`).then(async confirmed => {
      if (confirmed) {
        debugLog?.info("Proceeding with delete", { module: 'song-management', function: 'deleteSong' });
          const delResult = await secureDatabase.deleteSong(songId);
          if (!delResult?.success) {
            debugLog?.info("Error deleting song from database", { module: 'song-management', function: 'deleteSong', error: delResult?.error });
            return { success: false, error: delResult?.error || 'Database deletion failed' };
          }

          try {
            const dirResult = await secureStore.get("music_directory");
            const musicDirectory = dirResult?.success && dirResult.value ? dirResult.value : null;
            if (!musicDirectory || !filename) {
              debugLog?.warn('❌ Missing music directory or filename for file delete', { module: 'song-management', function: 'deleteSong' });
            } else {
              const joinResult = await securePath.join(musicDirectory, filename);
              if (joinResult?.success && joinResult.data) {
                const filePath = joinResult.data;
                const delFile = await secureFileSystem.delete(filePath);
                if (!delFile?.success) {
                  // Check if error is ENOENT (file not found) - this is acceptable
                  const isENOENT = delFile?.error?.includes('ENOENT') || delFile?.error?.includes('no such file');
                  if (isENOENT) {
                    debugLog?.info('✅ File already deleted (not found):', { module: 'song-management', function: 'deleteSong', filePath: filePath });
                  } else {
                    debugLog?.warn('❌ Failed to delete file:', { module: 'song-management', function: 'deleteSong', error: delFile?.error, filePath: filePath });
                  }
                } else {
                  if (delFile.alreadyDeleted) {
                    debugLog?.info('✅ File already deleted (not found):', { module: 'song-management', function: 'deleteSong', filePath: filePath });
                  } else {
                    debugLog?.info('✅ File deleted successfully', { module: 'song-management', function: 'deleteSong', filePath: filePath });
                  }
                }
              } else {
                debugLog?.warn('❌ Path join failed:', { module: 'song-management', function: 'deleteSong', result: joinResult });
              }
            }
          } catch (error) {
            debugLog?.warn('❌ Error during file deletion sequence', { module: 'song-management', function: 'deleteSong', error: error?.message });
          }

          // Remove song anywhere it appears
          document.querySelectorAll(`.holding_tank .list-group-item[songid="${songId}"]`).forEach(el => el.remove());
          moduleRegistry.holdingTank?.clearSongFromHoldingTankState?.(songId);
          // Clear the hotkey slot in-place: keep the li and its draggable span,
          // just drop the songid and label so the slot stays usable.
          moduleRegistry.hotkeys?.clearSong?.(songId);
          document.querySelectorAll(`.hotkeys li[songid="${songId}"]`).forEach(li => {
            li.removeAttribute('songid');
            const span = li.querySelector('span.song');
            if (span) span.textContent = '';
          });
          removeResult(songId);
          document.querySelectorAll(`#search_results tr[songid="${songId}"]`).forEach(el => el.remove());
          moduleRegistry.profileState?.saveProfileState?.();

          secureAnalytics.trackEvent('song_deleted');
          return { success: true, songId: songId, title: songRow?.title };
      } else {
        return { success: false, error: 'User cancelled' };
      }
      });
    });
  }
}

/**
 * Removes a song from the holding tank
 * Removes immediately without confirmation and updates the store after removal
 */
export function removeFromHoldingTank() {
  const songId = document.getElementById('selected_row')?.getAttribute('songid');
  if (songId) {
    debugLog?.info(`Preparing to remove song ${songId} from holding tank`, { module: 'song-management', function: 'removeFromHoldingTank' });
    return secureDatabase.getSongById(songId).then(result => {
      const rows = result?.data || result;
      const songRow = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    
      // Remove immediately without confirmation
      debugLog?.info("Proceeding with removal from holding tank", { module: 'song-management', function: 'removeFromHoldingTank' });
      // Remove the selected row from the holding tank
      const selected = document.getElementById('selected_row');
      if (selected) {
        moduleRegistry.holdingTank?.removeHoldingTankElement?.(selected);
        selected.remove();
      }
      // Clear the selection
      document.getElementById('selected_row')?.removeAttribute('id');
      // Save the updated holding tank to store
      moduleRegistry.holdingTank?.requestProfileStateSave?.();
      return { success: true, songId: songId, title: songRow?.title };
    });
  }
}

/**
 * Removes a song from a hotkey slot
 * Clears the hotkey slot and updates the store
 */
export async function removeFromHotkey() {
  // The context menu's hotkey target, else #selected_row. Read once: the
  // context menu drops its mark when the confirm below is clicked.
  const selectedHotkey = getSongActionTarget();
  const songId = selectedHotkey?.getAttribute('songid');
  debugLog?.info("removeFromHotkey called, songId:", { module: 'song-management', function: 'removeFromHotkey', songId: songId });
  debugLog?.info("selected hotkey element:", { module: 'song-management', function: 'removeFromHotkey', selectedRow: selectedHotkey });
  
  if (songId) {
    debugLog?.info(`Preparing to remove song ${songId} from hotkey`, { module: 'song-management', function: 'removeFromHotkey' });
    const result = await secureDatabase.getSongById(songId);
    const rows = result?.data || result;
    const songRow = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  
    if (songRow) {
      const confirmed = await customConfirm(`Are you sure you want to remove ${songRow.title} from this hotkey?`);
      if (confirmed && selectedHotkey.getAttribute('songid') !== songId) {
        // A show switch put another song in the slot while the confirm was open
        debugLog?.info("Hotkey changed songs during the confirm; not removing", { module: 'song-management', function: 'removeFromHotkey', songId: songId, currentSongId: selectedHotkey.getAttribute('songid') });
        return { success: false, error: 'Hotkey changed' };
      }
      if (confirmed) {
        debugLog?.info("Proceeding with removal from hotkey", { module: 'song-management', function: 'removeFromHotkey' });
        // Clear the hotkey slot
        moduleRegistry.hotkeys?.clearHotkeyElement?.(selectedHotkey);
        // Clear the selection
        document.getElementById('selected_row')?.removeAttribute('id');
        // Save the updated hotkeys to store and wait for completion
        await moduleRegistry.hotkeys?.requestProfileStateSave?.();
        debugLog?.info("Hotkey cleared successfully", { module: 'song-management', function: 'removeFromHotkey' });
        return { success: true, songId: songId, title: songRow.title };
      } else {
        return { success: false, error: 'User cancelled' };
      }
    } else {
      debugLog?.error("Song not found in database for ID:", { module: 'song-management', function: 'removeFromHotkey', songId: songId });
      // Still clear the hotkey even if song not found
      moduleRegistry.hotkeys?.clearHotkeyElement?.(selectedHotkey);
      document.getElementById('selected_row')?.removeAttribute('id');
      // Save the updated hotkeys to store and wait for completion
      await moduleRegistry.hotkeys?.requestProfileStateSave?.();
      return { success: true, songId: songId };
    }
  } else {
    debugLog?.info("No songId found on selected row", { module: 'song-management', function: 'removeFromHotkey' });
  }
}
