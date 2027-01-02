## Audio Module

The Audio module provides playback and control for the MxVoice application. It encapsulates the end‑to‑end flow: querying the database for a track, resolving the on‑disk path, creating and managing the Howler sound instance, tracking progress, and coordinating UI state.

### Structure
```
audio/
├── audio-manager.js     # Playback pipeline: DB → path → Howl → UI updates
├── audio-controller.js  # Controls: stop, pause, loop, UI resets
├── audio-utils.js       # Utilities for time/progress tracking
├── playback-timer.js    # Timer behind progress, trim points and early crossfade
├── waveform.js          # Loads the waveform only while it is showing
├── audio-probe.js       # Test mode audio analysis (E2E only)
├── index.js             # Module entry; exports singleton + named bindings
└── README.md
```

## Cue latency

Production initializes Chromium's media pipeline by loading a silent WAV without playing it. Tests use Web Audio for the signal probe. On each cue, the renderer reads the profile's crossfade setting alongside a single `getPlaybackSong` request. The main process looks up the current song, validates its path against the configured music directory and checks that the file still exists. A later cue or Stop invalidates pending lookups. No song files are preloaded.

## Exports and interface

- Default export: a singleton instance of the Audio module (class with methods below)
- Named exports: bound function references for direct import

Available methods/functions:
- Playback: `playSongFromId(songId)`, `playSongWithFilename(filename, row, songId)`, `playSelected()`
- Autoplay: `autoplay_next()`, `cancel_autoplay()`
- Controls: `stopPlaying(fadeOut = false)`, `pausePlaying(fadeOut = false)`
- UI helpers: `resetUIState()`, `showPlayButton()`, `showPauseButton()`, `loop_on(bool)`
- Cache management: `initializeMusicDirectoryCache()`, `updateMusicDirectoryCache(newDirectory)`
- Module information from `getInfo()`

## Usage

### Option A: Use the singleton instance (default export)
```javascript
import audio from './audio/index.js';

audio.playSongFromId('123');
audio.stopPlaying(true);
audio.resetUIState();

const info = audio.getInfo();
```

### Option B: Import named functions
```javascript
import { playSongFromId, stopPlaying, pausePlaying } from './audio/index.js';

playSongFromId('123');
stopPlaying(true);
pausePlaying();
```

## Integration with App Bootstrap

The Audio module is included in `module-config.js` and loaded by the App Bootstrap system. Because the default export is an object instance, it is used directly and its `init()` method (if present) is called automatically.

Example access after bootstrap:
```javascript
// After AppBootstrap.loadBasicModules(...)
const audioModule = moduleRegistry.audio; // singleton instance
audioModule.playSelected();
```

## Dependencies

- Howler.js: audio playback (uses global `Howl` instance)
- WaveSurfer (optional): waveform visualization via `sharedState` (`wavesurfer`)
- Secure adapters: `secureStore`, `secureDatabase`, `securePath` from `../adapters/secure-adapter.js`
- Shared state: central state via `../shared-state.js`

## Per-Track Audio Enhancements

Songs can store per-track audio settings in the database:
- **Per-track volume** (`volume`): Individual volume level (0-100) applied during playback
- **Start/end trim** (`start_time`, `end_time`): Trim points for playback; playback begins at `start_time` and ends at `end_time`
- **Crossfade**: Smooth crossfade transitions between songs in playlist mode; duration is configurable via Preferences (`crossfade_seconds`)

When a song has trim points, WaveSurfer displays a visual region overlay showing the active playback range.

## Audio state management

Managed via `sharedState`:
- `sound`: current Howler sound instance
- `autoplay`: whether autoplay is enabled
- `loop`: loop mode
- `holdingTankMode`: 'storage' or 'playlist'
- `wavesurfer`: optional waveform instance
- `trackStartTime`: current track's start trim point (or null)
- `trackEndTime`: current track's end trim point (or null)
- `crossfadeTriggered`: whether crossfade has been triggered for current track

## Error handling

- Robust logging via the centralized DebugLog system
- Database/query, path resolution, and playback errors are handled and logged
- Guards against missing IDs, invalid paths, and unavailable preferences

## Performance considerations

- Music directory caching: The music directory path is cached on initialization and updated whenever preferences change, eliminating repeated IPC calls during playback
- On‑demand file loading and cleanup of Howler instances
- Progress tracking runs only while playing; the playback timer is stopped
- Expensive operations gated behind preferences when applicable
- Audio context pre-warming on Windows to prevent suspension delays

## Migration from renderer.js

Extracted mappings:
- `playSongFromId`, `playSelected`, `song_ended`, `autoplay_next`, `cancel_autoplay` → `audio-manager.js`
- `stopPlaying`, `pausePlaying`, `resetUIState`, `showPlayButton`, `showPauseButton`, `loop_on` → `audio-controller.js`

## Test Mode (E2E Only)

When running in E2E test mode (`process.env.E2E` is set), the Audio module automatically:

- Creates a test Web Audio context with fixed sample rate (48kHz)
- Installs an audio probe that measures RMS at the master output
- Provides a test oscillator for reliable audio signal generation
- Exposes `window.electronTest.audioProbe` and `window.electronTest.testOscillator`

This enables Playwright tests to verify audio behavior without system audio dependencies.

**Production Safety**: Test mode is completely inactive in production builds. No performance impact or additional audio processing occurs for end users.

## Notes

- The default export is the ready‑to‑use audio singleton; no manual construction required
- Named exports are bound to the singleton for convenient direct import
- If loaded via App Bootstrap, `init()` is invoked automatically