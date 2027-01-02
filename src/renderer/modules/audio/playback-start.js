import { startCrossfadeIn } from './crossfade-transition.js';
import { schedulePlaybackTick } from './playback-timer.js';

function handlePlaybackStarted({
  sound,
  crossfade,
  targetVolume,
  durationMs,
  updateTimeTracker,
  presentPlayback,
  presentation,
  ensureAudioProbe
}) {
  if (crossfade && durationMs > 0) {
    startCrossfadeIn({ sound, targetVolume, durationMs });
  }
  schedulePlaybackTick(updateTimeTracker, 0);
  presentPlayback(presentation);
  ensureAudioProbe?.();
}

export { handlePlaybackStarted };
export default handlePlaybackStarted;
