# Main Process Modules

This directory contains modules that run in the main Electron process.

## Modules

### app-setup.js

Handles application setup, window creation, and lifecycle management. Enhanced with:

- **Window state persistence**: Saves and restores window position, size, maximized/fullscreen state
- **Multi-monitor support**: Tracks display ID and validates display availability on startup
- **Event-driven saving**: Automatically saves state on window resize, move, maximize, minimize, and close events
- **Backward compatibility**: Integrates with existing UI state persistence patterns

### debug-log.js

Provides debug logging functionality for the main process.

### database-setup.js

Handles database initialization and setup for the main process. This module:

- Opens the library with `DatabaseSync` from `node:sqlite`
- Sets up the schema and indexes
- Backs up legacy tables before migrating song IDs to AUTOINCREMENT
- Allows in-memory fallback only during tests

### file-operations.js

Handles file system operations and file management.

### ipc-handlers.js

Manages all IPC (Inter-Process Communication) between main and renderer processes. Enhanced with:

- **Streaming file operations**: Uses Node.js streams for efficient memory usage during large file copies
- **Progress tracking**: Provides real-time progress updates for long-running file operations
- **Error handling and cleanup**: Robust error handling with automatic cleanup of partial files
- **Stream management**: Proper stream lifecycle management with automatic cleanup
- **Audio metadata extraction**: Uses `music-metadata` with `duration: true` option for accurate metadata parsing

**Key Features:**

- `file-copy`: Streaming file copy with memory efficiency
- `file-copy-with-progress`: File copy with progress tracking capabilities
- `audio-get-metadata`: Extracts title, artist, and duration from audio files
  - Uses `duration: true` option to ensure accurate duration for OGG/Vorbis and other formats
  - Without this option, music-metadata may report incorrect (truncated) durations for certain file types
- Automatic destination directory creation
- Partial file cleanup on errors
- Comprehensive error logging and recovery

### log-service.js

Provides centralized logging service for file persistence and export.

### auto-backup-timer.js

Handles automatic periodic database backup scheduling. Configurable backup intervals with timer management.

### launcher-window.js

Creates and manages the profile launcher window. Handles profile selection UI before the main application window opens.

### library-transfer-manager.js

Manages library import and export operations. Uses `archiver` for creating backup archives and `extract-zip` for restoring them.

### profile-backup-manager.js

Handles profile backup and restore operations including database and configuration files.

### profile-manager.js

Profile CRUD operations, switching between profiles, and ensuring data isolation between profiles.

## Usage

All modules are initialized in `src/main/index-modular.js` and dependencies are injected as needed.
