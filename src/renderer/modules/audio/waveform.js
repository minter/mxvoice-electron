// The playing song's waveform. Drawing one decodes the whole file (hundreds of
// megabytes for a long song), so it is read only while the waveform is showing
// and released when it is hidden.
import sharedState from '../shared-state.js';

let track = null;  // what the waveform shows, or would if it were visible
let loaded = null; // the track WaveSurfer holds or is loading
let ready = false;

function isVisible() {
  const element = document.getElementById('waveform');
  return !!element && !element.classList.contains('hidden');
}

function isSameTrack(a, b) {
  return !!a && String(a.source) === String(b.source) &&
    a.row?.start_time === b.row?.start_time && a.row?.end_time === b.row?.end_time;
}

/** A song started, or resumed: show it now if the waveform is visible. */
export function setWaveformTrack({ source, row }) {
  const next = { source, row };
  if (!isSameTrack(track, next)) track = next;
  loadWaveform();
}

/** Load the current song if the waveform is visible and doesn't have it yet. */
export async function loadWaveform() {
  if (!track || loaded === track || !isVisible()) return;
  const wavesurfer = sharedState.get('wavesurfer') || sharedState.get('createWaveSurfer')?.();
  if (!wavesurfer) return;
  const loading = track;
  loaded = loading;
  ready = false;
  const regions = sharedState.get('wavesurferRegions');
  regions?.clearRegions();
  try {
    await wavesurfer.load(loading.source);
    if (loaded !== loading) return;
    ready = true;
    const { row } = loading;
    if (regions && (row?.start_time > 0 || row?.end_time != null)) {
      regions.addRegion({
        start: row.start_time ?? 0,
        end: row.end_time ?? wavesurfer.getDuration(),
        color: 'rgba(0, 123, 255, 0.2)',
        drag: false,
        resize: false
      });
    }
    // A paused song has no ticks to place the cursor
    const sound = sharedState.get('sound');
    const duration = sound?.state() === 'loaded' ? sound.duration() : 0;
    if (duration > 0) moveWaveform(sound.seek() / duration);
  } catch (error) {
    // A newer load or a release cancels this one
    if (loaded !== loading) return;
    loaded = null;
    window.debugLog?.warn('Waveform could not be loaded', { module: 'waveform', function: 'loadWaveform', error: error?.message });
  }
}

/** @param {number} position - 0 to 1 through the whole file, ignoring trim points */
export function moveWaveform(position) {
  if (ready && isVisible()) sharedState.get('wavesurfer').seekTo(Math.min(position, 1));
}

/** The waveform was hidden: free the decoded song, and reload it if shown again. */
export function releaseWaveform() {
  if (!loaded) return;
  loaded = null;
  ready = false;
  sharedState.get('wavesurferRegions')?.clearRegions();
  sharedState.get('wavesurfer')?.empty();
}

/** The song is gone: nothing to show until the next one starts. */
export function clearWaveform() {
  track = null;
  releaseWaveform();
}
