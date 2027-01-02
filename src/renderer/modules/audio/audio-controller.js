/**
 * Audio Controller Module
 * 
 * This module handles audio control functionality
 * in the MxVoice Electron application.
 * 
 * PHASE 2 SECURITY MIGRATION: Now uses secure adapters for store operations
 */

// Fade length is a profile preference, set in Preferences
import { getPreference } from '../preferences/profile-preference-adapter.js';

import { cancelPendingPlayback } from './playback-replacement.js';

// Import shared state
import sharedState from '../shared-state.js';
import { getSongActionTarget } from '../ui/song-action-target.js';
import { trackPlaybackControl } from './playback-analytics.js';

// Import debug logger
let debugLog = null;
try {
  // Try to get debug logger from global scope
  if (window.debugLog) {
    debugLog = window.debugLog;
  }
} catch (_error) {
  // Debug logger not available
}

// The sound a stop-with-fade is fading out, until it is unloaded
let fadingOutSound = null;

// Used when the profile has no usable fade length. Keep in step with
// getDefaultPreferences() in src/main/modules/profile-manager.js.
export const DEFAULT_FADE_OUT_SECONDS = 3;

/**
 * Read the profile's fade length, in milliseconds
 * @returns {Promise<number>}
 */
async function readFadeOutMs() {
  try {
    const result = await getPreference('fade_out_seconds', window.secureElectronAPI);
    const seconds = Number(result?.success ? result.value : NaN);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    debugLog?.warn('No usable fade_out_seconds; using the default', {
      module: 'audio-controller',
      function: 'readFadeOutMs',
      result
    });
  } catch (error) {
    debugLog?.warn('Could not read fade_out_seconds; using the default', {
      module: 'audio-controller',
      function: 'readFadeOutMs',
      error: error?.message
    });
  }
  return DEFAULT_FADE_OUT_SECONDS * 1000;
}

/**
 * Whether the current sound is fading out after a stop
 * @returns {boolean}
 */
function isFadingOut() {
  return fadingOutSound !== null && sharedState.get('sound') === fadingOutSound;
}

/**
 * Stop audio playback. A stop while the current sound is already fading
 * out cuts it, so a second press never restarts or stretches the fade.
 * 
 * @param {boolean} fadeOut - Whether to fade out the audio
 */
function stopPlaying(fadeOut = false) {
  cancelPendingPlayback();
  if (fadeOut && isFadingOut()) {
    fadeOut = false;
  }
  debugLog?.info('stopPlaying called with parameters', { 
    module: 'audio-controller',
    function: 'stopPlaying',
    fadeOut: fadeOut,
    typeof_fadeOut: typeof fadeOut,
    argumentsLength: arguments.length
  });
  // Clean up any outgoing crossfade sound
  const outgoing = sharedState.get('outgoingSound');
  if (outgoing) {
    outgoing.off('fade');
    outgoing.unload();
    sharedState.set('outgoingSound', null);
  }

  const sound = sharedState.get('sound');
  const autoplay = sharedState.get('autoplay');
  const holdingTankMode = sharedState.get('holdingTankMode');
  const globalAnimation = sharedState.get('globalAnimation');

  debugLog?.info('🔍 sound object:', {
    module: 'audio-controller',
    function: 'stopPlaying',
    sound: sound
  });
  debugLog?.info('🔍 autoplay:', { 
    module: 'audio-controller',
    function: 'stopPlaying',
    autoplay: autoplay
  });
  debugLog?.info('🔍 holdingTankMode:', { 
    module: 'audio-controller',
    function: 'stopPlaying',
    holdingTankMode: holdingTankMode
  });
  
  // Cancel any ongoing animation frame to prevent memory leaks
  if (globalAnimation) {
    cancelAnimationFrame(globalAnimation);
    sharedState.set('globalAnimation', null);
  }
  
  if (sound) {
    debugLog?.info('🔍 Sound exists, stopping...', { 
      module: 'audio-controller',
      function: 'stopPlaying'
    });
    trackPlaybackControl(fadeOut ? 'stop_fade' : 'stop');
    if (autoplay && holdingTankMode === "playlist") {
      const np = document.querySelector('.now_playing');
      if (np) np.classList.remove('now_playing');
    }
    if (fadeOut) {
      debugLog?.info("Taking fade out path", { 
        module: 'audio-controller',
        function: 'stopPlaying',
        fadeOut: fadeOut
      });
      fadingOutSound = sound;
      readFadeOutMs().then(fadeDuration => {
        // Cut or replaced while the fade length was being read
        if (sharedState.get('sound') !== sound) {
          return;
        }
        debugLog?.info("Fade duration:", { 
          module: 'audio-controller',
          function: 'stopPlaying',
          fadeDuration: fadeDuration
        });
        
        // Check if sound is still valid
        if (!sound || !sound.volume) {
          debugLog?.info("Sound is no longer valid, stopping", { 
            module: 'audio-controller',
            function: 'stopPlaying'
          });
          resetUIState();
          return;
        }
        
        // Remove any existing fade listeners to avoid conflicts
        sound.off("fade");
        
        // Set up fade completion handler
        sound.on("fade", function () {
          debugLog?.info("Fade event fired, unloading sound", { 
            module: 'audio-controller',
            function: 'stopPlaying'
          });
          if (sound) {
            const isCurrentSound = sharedState.get('sound') === sound;
            sound.unload();
            if (isCurrentSound) {
              sharedState.set('sound', null);
              resetUIState();
            }
          }
        });
        
        // Start the fade
        const currentVolume = sound.volume();
        sound.fade(currentVolume, 0, fadeDuration);
        debugLog?.info("Fade started with volume:", { 
          module: 'audio-controller',
          function: 'stopPlaying',
          currentVolume: currentVolume,
          fadeDuration: fadeDuration
        });
      });
    } else {
      debugLog?.info('Taking immediate stop path', { 
        module: 'audio-controller',
        function: 'stopPlaying',
        fadeOut: fadeOut
      });
      fadingOutSound = null;
      sound.unload();
      if (sharedState.get('sound') === sound) {
        sharedState.set('sound', null);
      }
      resetUIState();
    }
  } else {
    debugLog?.info('🔍 No sound object found in shared state', { 
      module: 'audio-controller',
      function: 'stopPlaying'
    });
    resetUIState();
  }
}

/**
 * Pause audio playback
 * 
 * @param {boolean} fadeOut - Whether to fade out the audio
 */
function pausePlaying(fadeOut = false) {
  debugLog?.info('🔍 pausePlaying called with fadeOut:', { 
    module: 'audio-controller',
    function: 'pausePlaying',
    fadeOut: fadeOut
  });
  const sound = sharedState.get('sound');
  const globalAnimation = sharedState.get('globalAnimation');
  
  debugLog?.info('🔍 sound object:', { 
    module: 'audio-controller',
    function: 'pausePlaying',
    sound: sound
  });
  debugLog?.info('🔍 sound.playing():', { 
    module: 'audio-controller',
    function: 'pausePlaying',
    playing: sound ? sound.playing() : 'no sound'
  });
  
  if (sound) {
    // A fade-out stop owns the sound until it unloads it: a pause would drop
    // that unload and leave the song paused at part volume
    if (isFadingOut()) {
      debugLog?.info('Pause ignored: the song is fading out to stop', {
        module: 'audio-controller',
        function: 'pausePlaying'
      });
      return;
    }
    if (sound.playing()) {
      debugLog?.info('🔍 Sound is playing, pausing...', {
        module: 'audio-controller',
        function: 'pausePlaying'
      });
      trackPlaybackControl(fadeOut ? 'pause_fade' : 'pause');
      showPlayButton();

      // Cancel animation frame to prevent memory leaks
      if (globalAnimation) {
        cancelAnimationFrame(globalAnimation);
        sharedState.set('globalAnimation', null);
      }
      
      // Clear any existing fade event handlers to prevent conflicts
      sound.off("fade");
      
      document.getElementById('song_spinner')?.classList.remove('fa-spin');
      document.querySelector('#progress_bar .progress-bar')?.classList.remove('progress-bar-animated', 'progress-bar-striped');
      if (fadeOut) {
        const old_volume = sound.volume();
        sound.on("fade", function () {
          sound.pause();
          sound.volume(old_volume);
        });
        readFadeOutMs().then(fadeDuration => {
          sound.fade(sound.volume(), 0, fadeDuration);
        });
      } else {
        sound.pause();
      }
    } else {
      debugLog?.info('🔍 Sound is paused, resuming...', {
        module: 'audio-controller',
        function: 'pausePlaying'
      });
      trackPlaybackControl('resume');
      showPauseButton();
      sound.play();
      document.getElementById('song_spinner')?.classList.add('fa-spin');
      document.querySelector('#progress_bar .progress-bar')?.classList.add('progress-bar-animated', 'progress-bar-striped');
    }
  } else {
    debugLog?.info('🔍 No sound object found in shared state', { 
      module: 'audio-controller',
      function: 'pausePlaying'
    });
  }
}

function getSelectedHotkeyElement() {
  const currentHotkeyId = window.currentSelectedHotkey;
  const currentHotkey =
    currentHotkeyId ? document.getElementById(currentHotkeyId) : null;

  if (currentHotkey?.getAttribute('songid')) {
    return currentHotkey;
  }

  return document.querySelector(
    '.hotkeys .list-group-item.active-hotkey.selected-row[songid]'
  );
}

function getPlaybackSelectionSongId() {
  return (
    getSongActionTarget()?.getAttribute('songid') ||
    getSelectedHotkeyElement()?.getAttribute('songid') ||
    null
  );
}

/**
 * Reset UI state after audio changes
 */
function resetUIState() {
  debugLog?.info('🔍 resetUIState called', { 
    module: 'audio-controller',
    function: 'resetUIState'
  });
  
  // Cancel any ongoing animation frame to prevent memory leaks
  const globalAnimation = sharedState.get('globalAnimation');
  if (globalAnimation) {
    cancelAnimationFrame(globalAnimation);
    sharedState.set('globalAnimation', null);
  }
  
  const duration = document.getElementById('duration'); if (duration) duration.textContent = '0:00';
  const timer = document.getElementById('timer'); if (timer) timer.textContent = '0:00';
  const progress = document.getElementById('audio_progress'); if (progress) progress.style.width = '0%';
  const now = document.getElementById('song_now_playing'); if (now) { now.style.display = 'none'; now.removeAttribute('songid'); }
  document.getElementById('play_button')?.classList.remove('d-none');
  document.getElementById('pause_button')?.classList.add('d-none');
  document.getElementById('song_spinner')?.classList.remove('fa-spin');
  document.querySelector('#progress_bar .progress-bar')?.classList.remove('progress-bar-animated', 'progress-bar-striped');
  if (!getPlaybackSelectionSongId()) {
    const playBtn = document.getElementById('play_button');
    if (playBtn) playBtn.setAttribute('disabled', 'true');
  }
  const stopBtn = document.getElementById('stop_button'); if (stopBtn) stopBtn.setAttribute('disabled', 'true');
}

/**
 * Show the pause button (playing state)
 */
function showPauseButton() {
  debugLog?.info('🔍 showPauseButton called', {
    module: 'audio-controller',
    function: 'showPauseButton'
  });
  document.getElementById('play_button')?.classList.add('d-none');
  document.getElementById('pause_button')?.classList.remove('d-none');
}

/**
 * Show the play button (paused/stopped state)
 */
function showPlayButton() {
  debugLog?.info('🔍 showPlayButton called', {
    module: 'audio-controller',
    function: 'showPlayButton'
  });
  document.getElementById('play_button')?.classList.remove('d-none');
  document.getElementById('pause_button')?.classList.add('d-none');
}

/**
 * Toggle play button state (legacy wrapper - prefers explicit showPlayButton/showPauseButton)
 */
function toggle_play_button() {
  const playButton = document.getElementById('play_button');
  if (playButton?.classList.contains('d-none')) {
    showPlayButton();
  } else {
    showPauseButton();
  }
}

/**
 * Toggle loop mode
 * 
 * @param {boolean} bool - Whether to enable loop mode
 */
function loop_on(bool) {
  debugLog?.info('🔍 loop_on called with bool:', { 
    module: 'audio-controller',
    function: 'loop_on',
    bool: bool
  });
  trackPlaybackControl(bool == true ? 'loop_on' : 'loop_off');
  if (bool == true) {
    document.getElementById('loop_button')?.classList.add('active');
  } else {
    document.getElementById('loop_button')?.classList.remove('active');
  }
}

// Export individual functions for direct access
export {
  stopPlaying,
  isFadingOut,
  pausePlaying,
  getPlaybackSelectionSongId,
  resetUIState,
  toggle_play_button,
  showPlayButton,
  showPauseButton,
  loop_on
};

// Default export for module loading
export default {
  stopPlaying,
  isFadingOut,
  pausePlaying,
  getPlaybackSelectionSongId,
  resetUIState,
  toggle_play_button,
  showPlayButton,
  showPauseButton,
  loop_on
}; 
