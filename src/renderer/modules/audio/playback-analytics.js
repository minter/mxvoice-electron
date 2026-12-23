/**
 * Playback Analytics
 *
 * Single source of truth for the `song_played` analytics event. Playback entry
 * points pass a `trigger_method`; selection-based playback (double-click, Enter,
 * Play button, context menu) derives it from where the selected row lives.
 */

import { flushPendingSearch } from '../analytics/search-tracker.js';

/**
 * Work out which part of the UI a selection-based play came from.
 *
 * @param {Object} params
 * @param {Element|null} params.selectedRow - The `#selected_row` element, if any
 * @param {string|undefined} params.holdingTankMode - 'storage' or 'playlist'
 * @returns {'search_result'|'holding_tank'|'playlist'|'hotkey'}
 */
export function resolvePlaybackTrigger({ selectedRow, holdingTankMode }) {
  // No selected row with a song means playback fell back to the active hotkey
  if (!selectedRow?.getAttribute?.('songid')) return 'hotkey';
  if (selectedRow.closest?.('#holding-tank-column')) {
    return holdingTankMode === 'playlist' ? 'playlist' : 'holding_tank';
  }
  if (selectedRow.closest?.('.hotkeys')) return 'hotkey';
  return 'search_result';
}

/**
 * Record that a song started loading for playback.
 *
 * @param {string} [triggerMethod] - Where the play came from
 */
export function trackSongPlayed(triggerMethod) {
  flushPendingSearch();
  window.secureElectronAPI?.analytics?.trackEvent?.('song_played', {
    trigger_method: triggerMethod || 'unknown',
  });
}

/**
 * Turn what Howler reports for a failed load or play into a fixed label.
 * Howler gives an HTML5 MediaError code (1-4) or a message; the message can
 * hold a file path, so only the label is ever sent.
 *
 * @param {*} error - Howler's error argument
 * @returns {string}
 */
export function describeSoundError(error) {
  if (typeof error === 'number' && Number.isInteger(error)) return `media_error_${error}`;
  const message = String(error ?? '');
  if (/decod/i.test(message)) return 'decode';
  if (/status/i.test(message)) return 'file_request';
  if (/locked|interaction/i.test(message)) return 'audio_locked';
  return message ? 'other' : 'unknown';
}

/**
 * Record that a song the operator asked for did not play.
 *
 * @param {'missing_file'|'bad_path'|'load_error'|'play_error'} reason
 * @param {Object} [details]
 * @param {string} [details.triggerMethod] - Where the play came from
 * @param {*} [details.error] - Howler's error, reduced to a label
 */
export function trackPlaybackFailed(reason, { triggerMethod, error } = {}) {
  const properties = { reason, trigger_method: triggerMethod || 'unknown' };
  if (error !== undefined) properties.error_code = describeSoundError(error);
  window.secureElectronAPI?.analytics?.trackEvent?.('song_play_failed', properties);
}

/**
 * Record a transport control the operator used.
 *
 * @param {'stop'|'stop_fade'|'pause'|'pause_fade'|'resume'|'loop_on'|'loop_off'|'mute'|'unmute'} action
 */
export function trackPlaybackControl(action) {
  window.secureElectronAPI?.analytics?.trackEvent?.('playback_control', { action });
}
