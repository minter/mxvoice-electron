/**
 * Main Process Entry Point
 * 
 * This is the main entry point for the MxVoice Electron application.
 * It handles app initialization, IPC setup, and main process functionality.
 * 
 * CONTEXT ISOLATION ENABLED - This version uses secure IPC communication
 * and preload scripts for enhanced security.
 */

// Add immediate logging to see if the file is being loaded
// Note: debugLog will be initialized later in this file

import { app, dialog, screen, autoUpdater as nativeAutoUpdater } from 'electron';
import path from 'path';
import fs from 'fs';
import readlines from 'n-readlines';
import Store from 'electron-store';
import log from 'electron-log';
import electronUpdater from 'electron-updater';
import { fileURLToPath, pathToFileURL } from 'url';

// Get __dirname equivalent for ES6 modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const trustedRendererUrl = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

// In test mode, allow overriding Electron's userData path to ensure isolation
// Must run BEFORE creating the Store or computing defaults that depend on userData
const E2E_USER_DATA_DIR = process.env.E2E_USER_DATA_DIR || process.env.APP_TEST_USER_DATA_DIR;
if (process.env.APP_TEST_MODE === '1' || E2E_USER_DATA_DIR) {
  const testUserData = E2E_USER_DATA_DIR || path.join(process.cwd(), 'tests', 'fixtures', 'test-user-data');
  try {
    fs.mkdirSync(testUserData, { recursive: true });
  } catch {
    // Ignore directory creation errors
  }
  app.setPath('userData', testUserData);

  // Prevent macOS keychain prompts from blocking Playwright runs when HOME is
  // isolated to a temp directory for test sandboxing.
  if (process.platform === 'darwin') {
    app.commandLine.appendSwitch('use-mock-keychain');
    app.commandLine.appendSwitch('password-store', 'basic');
  }

  // E2E background mode: run as an accessory app (no Dock icon, no Cmd-Tab
  // entry) so test windows never activate or steal focus from whatever the
  // developer is doing while the suite runs.
  if (process.env.E2E_BACKGROUND === '1' && process.platform === 'darwin') {
    app.dock?.hide();
  }
}

// Import main process modules
import * as appSetup from './modules/app-setup.js';
import * as ipcHandlers from './modules/ipc-handlers.js';
import * as fileOperations from './modules/file-operations.js';
import initializeMainDebugLog from './modules/debug-log.js';
import { initMainLogService } from './modules/log-service.js';
import * as profileManager from './modules/profile-manager.js';
import { migrateFadeToProfiles } from './modules/fade-migration.js';
import * as profileBackupManager from './modules/profile-backup-manager.js';
import * as autoBackupTimer from './modules/auto-backup-timer.js';
import * as libraryTransferManager from './modules/library-transfer-manager.js';
import * as launcherWindow from './modules/launcher-window.js';
import { selfHealDirectoryPreferences } from './modules/preferences-self-heal.js';
import { isSupportedAudioFile, copyFileStreaming } from './modules/file-utils.js';
import { collectLibraryStats } from './modules/library-stats.js';
import { configureUpdateChannel, usesGitHubUpdates } from './modules/update-channel.js';
import { configureUpdateSecurity } from './modules/update-security.js';
import { describeUpdateError } from './modules/update-analytics.js';
import { decideUpdateNotice, runBackgroundCheck, startBackgroundUpdateChecks } from './modules/update-scheduler.js';
import { createProfileSwitcher, applyWindowState } from './modules/profile-switcher.js';
import { syncPrereleasePreference } from './modules/prerelease-preference.js';
import { createShowStore } from './modules/show-store.js';
import { createRecoveryStore } from './modules/recovery-store.js';
import { createShowSession } from './modules/show-session.js';
import { createRendererGoneHandler } from './modules/renderer-crash-handler.js';
import { createExitMarker } from './modules/exit-marker.js';
import { createProcessGoneReporter } from './modules/process-gone-analytics.js';
import { createSquirrelReadiness, createUpdateInstaller } from './modules/update-install.js';
import { getProfileDirectoryKey, hasUsableDirectoryKey, getProfileShowsPath, getProfileStatePath, getRecoveryDirectory, getRecoveryPath } from './modules/profile-paths.js';
import { quietlyAnnouncedVersion, recordAvailableUpdate, recordDownloadedUpdate } from './modules/pending-update.js';

if (process.env.APP_TEST_MODE === '1') {
  globalThis.__e2eShowAboutDialog = appSetup.showAboutDialog;
  // Stub only the network boundary; exercise the real scheduler and handlers.
  globalThis.__e2eBackgroundUpdate = (info) => runBackgroundCheck({
    updateState,
    autoUpdater: { checkForUpdates: async () => autoUpdater.emit('update-available', info) },
  });
  globalThis.__e2eUpdateDownloaded = (info) => autoUpdater.emit('update-downloaded', info);
  // Check for Updates… with the network stubbed: `info` is the update found, or null
  globalThis.__e2eManualUpdate = (info) => appSetup.checkForUpdatesFromMenu({
    packaged: true,
    updater: {
      checkForUpdates: async () => {
        if (info) autoUpdater.emit('update-available', info);
        return { isUpdateAvailable: !!info, updateInfo: info };
      },
    },
  });
}

const appStartTime = Date.now();

// Initialize Octokit for GitHub API (will be initialized after debugLog is available)
let _octokit;


// Profile context - set via command line arg or launcher
let currentProfile = null;

/**
 * Parse command line arguments to check for profile
 * @returns {string|null} Profile name if provided, null otherwise
 */
function getProfileFromArgs() {
  const args = process.argv.slice(1); // Skip electron executable
  
  for (const arg of args) {
    if (arg.startsWith('--profile=')) {
      return arg.substring('--profile='.length);
    }
  }
  
  return null;
}

/**
 * Get the current active profile
 * @returns {string|null} Current profile name or null if not set
 */
export function getCurrentProfile() {
  return currentProfile;
}

/**
 * Get profile-specific directory path
 * 
 * IMPORTANT: Always use this function to get profile directories.
 * Never manually construct profile paths - this ensures profile names
 * are consistently sanitized for filesystem safety.
 * 
 * @param {string} type - Type of directory ('hotkeys', 'holding-tank', 'state', 'preferences', etc.)
 * @returns {string} Profile-specific directory path (sanitized)
 */
export function getProfileDirectory(type) {
  const profile = getCurrentProfile();
  if (!profile) {
    throw new Error('No current profile set');
  }
  if (!hasUsableDirectoryKey(profile)) {
    throw new Error('Profile name has no usable folder name');
  }
  const sanitized = profileManager.sanitizeProfileName(profile);
  const profilesDir = profileManager.getProfilesDirectory();

  switch (type) {
    case 'hotkeys':
      return path.join(profilesDir, sanitized, 'hotkeys');
    case 'holding-tank':
      return path.join(profilesDir, sanitized, 'holding-tank');
    case 'state':
      return path.join(profilesDir, sanitized);
    case 'preferences':
      return path.join(profilesDir, sanitized);
    default:
      return path.join(profilesDir, sanitized);
  }
}

// Pending files from open-file events (macOS dock drop) that arrive before the window is ready
const pendingOpenFiles = [];
let pendingOpenFileTimer = null;

/**
 * Flush pending open-file paths to the renderer once the window is ready
 */
function flushPendingOpenFiles() {
  const files = pendingOpenFiles.splice(0);
  const valid = files.filter(f => isSupportedAudioFile(f));
  if (!valid.length) return;
  if (!mainWindow?.webContents) return;
  mainWindow.webContents.send('external-files-dropped', valid);
}

// macOS: files dropped on the dock icon (or double-clicked when app is default handler)
// This event fires once per file, so we batch with a short timer.
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  pendingOpenFiles.push(filePath);
  clearTimeout(pendingOpenFileTimer);
  pendingOpenFileTimer = setTimeout(() => flushPendingOpenFiles(), 200);
});

// Single-instance lock - prevent multiple app instances from running
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  // Another instance is already running, quit immediately
  // Note: debugLog may not be initialized yet, so we can't log here
  app.quit();
} else {
  // Handle second instance attempts - focus the existing window
  // On Windows, files dropped on the .exe shortcut arrive as argv entries
  app.on('second-instance', (_event, commandLine, _workingDirectory) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();

      // Check for file paths in argv (Windows file drop on shortcut)
      const droppedFiles = commandLine.slice(1).filter(arg =>
        !arg.startsWith('-') && isSupportedAudioFile(arg)
      );
      if (droppedFiles.length && mainWindow.webContents) {
        mainWindow.webContents.send('external-files-dropped', droppedFiles);
      }
    }
  });
}

// Store configuration
const defaults = {
  browser_width: 1280,
  browser_height: 1024,
  music_directory: path.join(app.getPath('userData'), 'mp3'),
  hotkey_directory: path.join(app.getPath('userData'), 'hotkeys'),
  database_directory: app.getPath('userData'),
  fade_out_seconds: 3,
  debug_log_enabled: true,
  first_run_completed: false,
  analytics_device_id: '',
  analytics_opt_out: false,
  analytics_banner_shown: false
}

// Use a stable config file name and explicit project directory to ensure
// consistent persistence across platforms/build modes (notably Windows)
const store = new Store({
  defaults: defaults,
  name: 'config',
  projectName: app.getName(),
  clearInvalidConfig: true
});

// Helper function to get debug preference (breaks circular dependency with profile-manager)
// Debug logging is a universal setting, not profile-specific
async function getDebugPreference() {
  try {
    if (store) {
      return !!store.get('debug_log_enabled');
    }
    return true; // Default to enabled if store is not available
  } catch {
    return true; // Default to enabled on error
  }
}

// Initialize main process DebugLog with injected preference getter
const debugLog = initializeMainDebugLog({ store, getDebugPreference });

// Add immediate logging now that debugLog is available
debugLog.info('Main process starting...', {
  module: 'main',
  function: 'bootstrap',
  timestamp: new Date().toISOString()
});

// 4.3.1: restore directory prefs that may have been wiped by the
// pre-4.3.1 preferences-save bug. Strict no-op for valid configs.
selfHealDirectoryPreferences({ store, app, debugLog });

// Initialize Octokit for GitHub API now that debugLog is available
import("@octokit/rest")
  .then(({ Octokit }) => {
    _octokit = new Octokit();
    debugLog.info('Octokit module loaded successfully', { 
      module: 'main', 
      function: 'Octokit initialization' 
    });
  })
  .catch(err => {
    debugLog.error("Failed to load Octokit module", { 
      module: 'main',
      function: "Octokit initialization",
      error: err.message 
    });
  });

// Centralized Log Service for file persistence and export (inject preference getter)
const logService = initMainLogService({ store, getDebugPreference });

// Log the resolved store path for diagnostics (after logger is initialized)
debugLog.info('Electron Store initialized', { function: 'store-init', storePath: store.path, appName: app.getName() });

// Auto-updater configuration
const autoUpdater = configureUpdateSecurity(electronUpdater.autoUpdater);

debugLog.info('Auto-updater module loaded', { 
  function: "auto-updater setup",
  hasAutoUpdater: !!autoUpdater,
  autoUpdaterType: typeof autoUpdater,
  platform: process.platform,
  arch: process.arch,
  electronVersion: process.versions.electron
});

// Configure auto-updater to use our debug logger instead of electron-log
if (autoUpdater) {
  autoUpdater.logger = {
    info: (message) => debugLog.info(`[AutoUpdater] ${message}`, {
      module: 'auto-updater',
      platform: process.platform,
      arch: process.arch
    }),
    warn: (message) => debugLog.warn(`[AutoUpdater] ${message}`, {
      module: 'auto-updater',
      platform: process.platform,
      arch: process.arch
    }),
    error: (message) => debugLog.error(`[AutoUpdater] ${message}`, {
      module: 'auto-updater',
      platform: process.platform,
      arch: process.arch
    }),
    debug: (message) => debugLog.debug(`[AutoUpdater] ${message}`, {
      module: 'auto-updater',
      platform: process.platform,
      arch: process.arch
    }),
    log: (message) => debugLog.info(`[AutoUpdater] ${message}`, {
      module: 'auto-updater',
      platform: process.platform,
      arch: process.arch
    })
  };
}

// Set architecture-aware update feed URL for macOS and Windows
if (autoUpdater) {
  const currentVersion = app.getVersion(); // Use actual app version for auto-update config
  
  debugLog.info(`Configuring auto-updater for ${process.platform}`, { 
    function: "auto-updater setup",
    platform: process.platform,
    arch: process.arch,
    version: currentVersion,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node
  });
  
  if (usesGitHubUpdates(currentVersion)) {
    // 4.0+ users: Use GitHub provider for multi-architecture support
    debugLog.info(`Using GitHub provider for version ${currentVersion} on ${process.platform}`, { 
      function: "auto-updater setup",
      provider: "github",
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node
    });
    
    // Check user preference for prerelease updates OR if currently running a pre-release version
    const userPrefersPrereleases = store.get('prerelease_updates') || false;
    const { allowPrerelease: shouldAllowPrereleases, isCurrentlyPrerelease } =
      configureUpdateChannel(autoUpdater, { currentVersion, userPrefersPrereleases });
    
    debugLog.info(`Prerelease updates ${shouldAllowPrereleases ? 'enabled' : 'disabled'}`, { 
      function: "auto-updater setup",
      prereleaseEnabled: shouldAllowPrereleases,
      userPreference: userPrefersPrereleases,
      isCurrentlyPrerelease: isCurrentlyPrerelease,
      currentVersion: currentVersion,
      platform: process.platform,
      arch: process.arch
    });
    // Explicitly configure GitHub provider; allow prereleases and let provider resolve URLs
    const feedConfig = {
      provider: "github",
      owner: "minter",
      repo: "mxvoice-electron",
      private: false,
      channel: "latest"
    };
    
    debugLog.info('Setting GitHub feed URL', { 
      function: "auto-updater setup",
      feedConfig: feedConfig,
      platform: process.platform,
      arch: process.arch
    });
    
    autoUpdater.setFeedURL(feedConfig);
    
    // Log GitHub feed configuration details
    debugLog.info('GitHub feed URL set successfully', { 
      function: "auto-updater setup",
      feedConfig: feedConfig,
      platform: process.platform,
      arch: process.arch,
      version: currentVersion
    });
  } else {
    // 3.x users: Use your custom server (legacy support)
    debugLog.info(`Using custom server for version ${currentVersion} on ${process.platform}`, { 
      function: "auto-updater setup",
      provider: "custom",
      server: "download.mxvoice.app",
      platform: process.platform,
      arch: process.arch
    });
    const server = "https://download.mxvoice.app";
    const arch = process.arch; // 'x64' or 'arm64'
    const platform = process.platform === "darwin" ? "darwin" : "win32";
    const feed = `${server}/update/${platform}/${arch}/${currentVersion}`;
    
    debugLog.info('Setting custom server feed URL', { 
      function: "auto-updater setup",
      server: server,
      platform: platform,
      arch: arch,
      version: currentVersion,
      feed: feed
    });
    
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
    
    // Log custom server feed configuration details
    debugLog.info('Custom server feed URL set successfully', { 
      function: "auto-updater setup",
      provider: "generic",
      url: feed,
      platform: process.platform,
      arch: process.arch,
      version: currentVersion
    });
  }
  
  // Log final auto-updater configuration
  debugLog.info('Auto-updater configuration completed', {
    function: "auto-updater setup",
    platform: process.platform,
    arch: process.arch,
    version: currentVersion,
    provider: usesGitHubUpdates(currentVersion) ? 'github' : 'custom',
    allowPrerelease: autoUpdater.allowPrerelease,
    autoDownload: autoUpdater.autoDownload,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    isPackaged: app.isPackaged,
    isDev: process.env.NODE_ENV === 'development',
    timestamp: new Date().toISOString()
  });
}

// Global variables
let mainWindow;
let db; // Database connection for main process
let dbModule; // Lazy-loaded database module
let audioInstances = new Map(); // Track audio instances in main process
const updateState = { downloaded: false, userApprovedInstall: false };

// Enable live reload (only in development)
// Use dynamic import for electron-util to avoid CommonJS module issues
import('electron-util').then(electronUtil => {
  if (electronUtil.is && electronUtil.is.development) {
    // Use dynamic import for electron-reload to avoid ES6 module issues
    import('electron-reload').then(electronReload => {
      try {
        electronReload.default(__dirname);
        debugLog.info('Electron reload enabled for development', { 
          function: "electron-reload setup" 
        });
      } catch (error) {
        debugLog.warn('Electron reload failed', { 
          function: "electron-reload setup",
          error: error.message 
        });
      }
    }).catch(error => {
      debugLog.warn('Could not load electron-reload', { 
        function: "electron-reload import",
        error: error.message 
      });
    });
  }
}).catch(error => {
  debugLog.warn('Could not load electron-util', { 
    function: "electron-util import",
    error: error.message 
  });
});

// Initialize database
async function initializeMainDatabaseWrapper() {
  try {
    if (!dbModule) {
      dbModule = await import('./modules/database-setup.js');
    }
    debugLog.info('Initializing main database', { 
      function: "initializeMainDatabaseWrapper" 
    });
    
    db = await dbModule.initializeMainDatabase();
    // An existing library that would not open was set aside for a new, empty one
    if (dbModule.takeOpenProblem?.() === 'replaced') {
      trackEvent('library_open_failed', { outcome: 'replaced' });
    }
    
    if (db) {
      debugLog.info('Main database initialized successfully', { 
        function: "initializeMainDatabaseWrapper",
        dbType: typeof db,
        constructor: db?.constructor?.name
      });
    } else {
      debugLog.warn('Database initialization returned null - app will continue without database', { 
        function: "initializeMainDatabaseWrapper" 
      });
    }
  } catch (error) {
    debugLog.error('Error initializing main database', { 
      function: "initializeMainDatabaseWrapper",
      error: error.message 
    });
    dbModule?.takeOpenProblem?.();
    trackEvent('library_open_failed', { outcome: 'failed' });
    db = null;
    throw error;
  }
}

// Check first run
async function checkFirstRun() {
  debugLog.info(`First run preference returns ${store.get('first_run_completed')}`, {
    function: "checkFirstRun"
  });
  if (!store.get('first_run_completed')) {
    const shouldCheckLegacyConfig = process.env.APP_TEST_MODE !== '1';
    const oldConfig = shouldCheckLegacyConfig ? checkOldConfig() : false;
    debugLog.info(`Old config function returned ${oldConfig}`, { 
      function: "checkFirstRun" 
    });
    if (oldConfig) {
      debugLog.info("Migrated old config settings, checking no further", { 
        function: "checkFirstRun" 
      });
    } else {
      debugLog.info("Preparing for first-time setup", { 
        function: "checkFirstRun" 
      });
      fs.mkdirSync(store.get('music_directory'), { recursive: true });
      fs.mkdirSync(store.get('hotkey_directory'), { recursive: true });

      // Initialize database for first run
      if (!dbModule) {
        dbModule = await import('./modules/database-setup.js');
      }
      const initDb = await dbModule.initializeMainDatabase();
      
      // Insert initial data using prepared statements
      const categoryStmt = initDb.prepare(`INSERT OR IGNORE INTO categories VALUES(?, ?)`);
      categoryStmt.run(['UNC', 'Uncategorized']);
      categoryStmt.finalize();
      
      const songStmt = initDb.prepare(`INSERT OR IGNORE INTO mrvoice (title, artist, category, filename, time, modtime) VALUES (?, ?, ?, ?, ?, ?)`);
      songStmt.run(['Rock Bumper', 'Patrick Short', 'UNC', 'PatrickShort-CSzRockBumper.mp3', '00:49', Math.floor(Date.now() / 1000)]);
      songStmt.finalize();
      
      // Save the database to file - node-sqlite3-wasm handles this automatically
      const dbPath = path.join(store.get('database_directory'), 'mxvoice.db');
      debugLog.info(`Database path: ${dbPath}`, { function: "checkFirstRun" });
      debugLog.info(`Database will be saved to ${dbPath} by node-sqlite3-wasm`, { function: "checkFirstRun" });
      
      // Copy sample music file using streaming for better memory efficiency
      const sourceFile = path.join(__dirname, '..', 'assets', 'music', 'CSz Rock Bumper.mp3');
      const destFile = path.join(store.get('music_directory'), 'PatrickShort-CSzRockBumper.mp3');
      const copyResult = await copyFileStreaming(sourceFile, destFile, { debugLog });
      
      if (copyResult.success) {
        debugLog.info(`Sample music file copied successfully`, { 
          function: "checkFirstRun",
          bytesCopied: copyResult.bytesCopied
        });
      } else {
        debugLog.warn(`Failed to copy sample music file`, { 
          function: "checkFirstRun",
          error: copyResult.error
        });
      }
      
      debugLog.info(`mxvoice.db created at ${store.get('database_directory')}`, { 
        function: "checkFirstRun" 
      });
      store.set('first_run_completed', true);
    }
  }
}

// Check old config
function checkOldConfig() {
  let config_path;
  if (process.platform == 'darwin') {
    config_path = path.join(app.getPath('home'), 'mrvoice.cfg');
  }
  else if (process.platform == 'win32') {
    config_path = path.join('C:', 'mrvoice.cfg');
  }

  if (fs.existsSync(config_path)) {
    // An old config file exists, we need to load the preferences
    debugLog.info(`Found old Mr. Voice 2 config file at ${config_path}`, { 
      function: "checkOldConfig" 
    });
    const old_settings = {};

    const line_reader = new readlines(config_path);

    let line;
    while ((line = line_reader.next())) {
      const [key, val] = line.toString().trim().split('::');
      if (key && val) {
        old_settings[key] = val;
      }
    }
    store.set('database_directory', path.dirname(old_settings['db_file']));
    store.set('music_directory', old_settings['filepath']);
    store.set('hotkey_directory', old_settings['savedir']);
    store.set('first_run_completed', true);
    return true;

    // Save renaming the old config file for final releases
    // fs.rename(config_path, config_path + '.converted', function(err) {
    //   if ( err ) debugLog.error('RENAME ERROR', { 
    //     function: "checkOldConfig",
    //     error: err.message 
    //   });
    // });
  } else {
    return false;
  }
}

// Initialize analytics
let analytics = null;

// For modules created before analytics exists; a no-op until it does
function trackEvent(name, properties) {
  analytics?.trackEvent(name, properties);
}

// How the last process ended, read at launch for app_launched; this one is
// marked clean once it is really quitting (will-quit is not emitted on a
// Windows session end or by app.exit())
const exitMarker = createExitMarker({
  fs,
  getPath: () => path.join(app.getPath('userData'), 'last-session.json'),
  appVersion: app.getVersion(),
  debugLog
});
let quitStarted = false;
const processGone = createProcessGoneReporter({
  track: (name, properties) => analytics?.trackEvent(name, properties),
  isQuitting: () => quitStarted
});

async function initializeAnalytics() {
  // Before anything can fail or return: the marker is kept whether or not
  // analytics is on, so the first launch after consent reports correctly
  const previousExit = exitMarker.begin();
  app.on('will-quit', () => exitMarker.mark('clean'));
  app.on('before-quit', () => { quitStarted = true; });
  app.on('child-process-gone', (_event, details) => processGone.childGone(details));

  if (!app.isPackaged && process.env.ANALYTICS_ENABLED !== '1') {
    debugLog.info('Skipping analytics module load in dev/test mode', {
      function: 'initializeAnalytics'
    });
    analytics = null;
    return;
  }

  const appVersion = app.getVersion();
  try {
    const { createAnalytics } = await import('./modules/analytics.js');
    analytics = createAnalytics({
      store,
      debugLog,
      appVersion,
      isPackaged: app.isPackaged,
      sessionStartTime: appStartTime,
      getCloseProperties: () => showSession?.closeSummary?.() ?? {}
    });
    analytics.init();
  } catch (error) {
    analytics = null;
    debugLog.warn('Analytics module unavailable; continuing without analytics', {
      function: 'initializeAnalytics',
      error: error.message
    });
    return;
  }

  // Count profiles for launch event
  let profileCount = 0;
  try {
    const profilesDir = path.join(app.getPath('userData'), 'profiles');
    if (fs.existsSync(profilesDir)) {
      profileCount = fs.readdirSync(profilesDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory()).length;
    }
  } catch {
    // Ignore — profiles dir may not exist yet on first run
  }

  // Consent and opt-out are enforced for every caller inside trackEvent.
  analytics.trackEvent('app_launched', {
    os: process.platform,
    os_version: process.getSystemVersion?.() ?? null,
    arch: process.arch,
    electron_version: process.versions.electron,
    profile_count: profileCount,
    ...previousExit,
    // Person properties so any event can be broken down by the install's current version/OS
    $set: { app_version: appVersion, os: process.platform, arch: process.arch },
  });

  // Track uncaught errors
  process.on('uncaughtException', (error) => {
    if (analytics) {
      analytics.trackEvent('app_error', {
        error_code: 'main_uncaught_exception',
        error_message: error?.message,
        stack_trace: error?.stack,
      });
    }
  });

  process.on('unhandledRejection', (reason) => {
    if (analytics) {
      analytics.trackEvent('app_error', {
        error_code: 'main_unhandled_rejection',
        error_message: reason instanceof Error ? reason.message : String(reason),
        stack_trace: reason instanceof Error ? reason.stack : undefined,
      });
    }
  });
}

// Track library size after database is available
function trackLibraryStats() {
  if (!analytics || !db) return;
  try {
    analytics.trackEvent('library_stats', collectLibraryStats(db));
  } catch (error) {
    debugLog.warn('Failed to track library stats', {
      function: 'trackLibraryStats',
      error: error.message,
    });
  }
}

// Profile switching runs in-process; created once at app ready
let profileSwitcher = null;

// The live show session; created once at app ready
let showSession = null;

// Offers to reload the main window's page after it dies; created at app ready
let rendererGoneHandler = null;

const UPDATE_NOT_INSTALLED_MESSAGE = "The update couldn't be installed. Mx. Voice will keep running; try again from the menu later.";

/** Tell the user an update install didn't quit; the show keeps running. */
function notifyUpdateNotInstalled() {
  trackEvent('update_not_installed');
  if (process.env.APP_TEST_MODE === '1') {
    // E2E seam: no native dialog. Tests read the count and the message.
    globalThis.__e2eUpdateNotInstalled = (globalThis.__e2eUpdateNotInstalled || 0) + 1;
    globalThis.__e2eUpdateNotInstalledMessage = UPDATE_NOT_INSTALLED_MESSAGE;
    return;
  }
  const options = { type: 'warning', buttons: ['OK'], message: UPDATE_NOT_INSTALLED_MESSAGE };
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const shown = parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
  shown.catch((error) => {
    debugLog.warn('Could not show the update-not-installed message', { function: 'notifyUpdateNotInstalled', error: error.message });
  });
}

// macOS: Squirrel.Mac fetches each update from electron-updater after its
// download; the install waits for that. Tracked from startup, before the
// update-downloaded handlers below are registered.
let squirrelReadiness = null;
if (process.platform === 'darwin') {
  try {
    squirrelReadiness = createSquirrelReadiness({ nativeUpdater: nativeAutoUpdater, updater: autoUpdater });
  } catch (error) {
    debugLog.warn('Native autoUpdater unavailable', { function: 'createSquirrelReadiness', error: error.message });
  }
}

// The native updater quitting to install; Electron's updater (macOS) and
// electron-updater both emit it
function onNativeQuitForUpdate(listener) {
  try {
    nativeAutoUpdater?.on?.('before-quit-for-update', listener);
    return () => nativeAutoUpdater?.removeListener?.('before-quit-for-update', listener);
  } catch (error) {
    debugLog.warn('Native autoUpdater unavailable', { function: 'onNativeQuitForUpdate', error: error.message });
    return () => {};
  }
}

// Install a downloaded update: save state and hand the show session off
// first. One that doesn't quit gives the session back and says so.
const installUpdateNow = createUpdateInstaller({
  prepareForUpdateInstall: () => appSetup.prepareForUpdateInstall(),
  getAutoUpdater: () => autoUpdater,
  waitForInstallReady: squirrelReadiness ? () => squirrelReadiness.waitUntilReady() : undefined,
  cancelHandoff: async () => {
    // before-quit-for-update may have fired: closes must ask and save again
    appSetup.requireCloseConfirmation();
    await showSession?.cancelHandoff();
  },
  // handoff() fences synchronously, before its first await
  handOffAgain: () => showSession?.handoff('update'),
  onQuitStarted: (listener) => {
    app.on('before-quit', listener);
    const offNative = onNativeQuitForUpdate(listener);
    return () => {
      app.removeListener('before-quit', listener);
      offNative();
    };
  },
  onQuitForUpdate: onNativeQuitForUpdate,
  notifyInstallFailed: notifyUpdateNotInstalled,
  debugLog
});

/**
 * Initialize main-process services once per process, before any window exists.
 * ipcMain.handle throws on a second registration of a channel, so none of
 * this may run from createWindow(). Everything reads the window, profile and
 * database through live getters.
 */
function initializeMainProcessServices() {
  profileSwitcher = createProfileSwitcher({
    getMainWindow: () => mainWindow,
    getCurrentProfile,
    setCurrentProfile: (name) => { currentProfile = name; },
    prepareForSwitch: () => appSetup.prepareMainWindowForClose({ exit: 'switch' }),
    profileManager,
    autoBackupTimer,
    store,
    rebuildMenu: () => appSetup.createApplicationMenu(),
    loadWindowState: (name) => appSetup.loadWindowState(store, name),
    applyWindowState: (win, state) => {
      // Its maximize/fullscreen/resize events would otherwise save the old
      // layout's interim bounds into the new profile (fullscreen exit animates)
      appSetup.suppressWindowStateSaves(1500);
      applyWindowState(win, state, screen);
    },
    getAnalytics: () => analytics,
    debugLog
  });

  const showStore = createShowStore({
    fs,
    getProfileShowsPath,
    getProfileStatePath,
    getProfileDirectoryKey,
    hasUsableDirectoryKey,
    profileExists: (name) => profileManager.profileExists(name),
    // 3.x/4.0 kept hotkeys and the holding tank in the global config.json
    getLegacyConfigPath: () => path.join(app.getPath('userData'), 'config.json'),
    loadProfilePreferences: (name) => profileManager.loadProfilePreferences(name),
    markMigrationCompleted: async (name) => {
      const preferences = await profileManager.loadProfilePreferences(name);
      if (!preferences) throw new Error('Preferences could not be read');
      preferences.migration_completed = true;
      if (await profileManager.saveProfilePreferences(name, preferences) === false) {
        throw new Error('Preferences could not be saved');
      }
    },
    debugLog
  });
  const recoveryStore = createRecoveryStore({
    fs,
    getRecoveryPath,
    getRecoveryDirectory,
    debugLog,
    onUnreadable: (kind) => trackEvent('recovery_record_unreadable', { kind })
  });
  showSession = createShowSession({
    showStore,
    recoveryStore,
    listProfiles: () => profileManager.getAvailableProfiles().map((p) => p.name),
    getCurrentProfile,
    rebuildMenu: () => appSetup.createApplicationMenu(),
    debugLog,
    track: trackEvent
  });
  rendererGoneHandler = createRendererGoneHandler({
    showSession,
    dialog,
    getMainWindow: () => mainWindow,
    app,
    debugLog
  });

  const dependencies = {
    markCleanExit: () => exitMarker.mark('clean'),
    getMainWindow: () => mainWindow,
    getDb: () => db,
    setDb: (next) => { db = next; },
    getProfileDirectory,
    store,
    audioInstances,
    autoUpdater,
    fileOperations,
    debugLog,
    updateState,
    logService,
    getCurrentProfile,
    autoBackupTimer,
    analytics,
    appStartTime,
    profileSwitcher,
    showSession,
    recoveryStore,
    installUpdate: installUpdateNow,
    trustedRendererUrl
  };

  appSetup.initializeAppSetup(dependencies);

  debugLog.info('Initializing IPC handlers', { function: "initializeMainProcessServices" });
  ipcHandlers.initializeIpcHandlers(dependencies);

  fileOperations.initializeFileOperations(dependencies);

  libraryTransferManager.initializeLibraryTransferManager({
    debugLog,
    getDb: () => db,
    setDb: (next) => { db = next; },
    store,
    showSession,
    recoveryStore
  });

  launcherWindow.initializeLauncherWindow({
    debugLog,
    profileManager,
    showSession,
    recoveryStore,
    getCurrentProfile,
    mainAppLauncher: async (profileName) => {
      currentProfile = profileName;

      debugLog.info('Launching main app from launcher', {
        function: "mainAppLauncher",
        profile: profileName
      });

      await createWindow();

      // Start auto-backup timer for this profile
      autoBackupTimer.startAutoBackupTimer(profileName);

      // Test auto-update scenarios if enabled
      testAutoUpdateScenarios();
    }
  });

  // Hand-off keys from the relaunch-based switch; nothing reads them now
  store.delete('fallback-profile');
  store.delete('auto-select-profile');
}

// Main window creation function
const createWindow = async () => {
  try {
    debugLog.info('Starting main window creation', { function: "createWindow" });
    
    // The updater was set up before this profile opened; give it this
    // profile's prerelease preference before the window's first update check
    try {
      const prerelease = await syncPrereleasePreference({ profileName: currentProfile, profileManager, store });
      debugLog.info('Prerelease preference from the profile', { function: "createWindow", profile: currentProfile, prerelease });
    } catch (error) {
      debugLog.warn('Could not read the profile\'s prerelease preference', { function: "createWindow", error: error.message });
    }

    // Check first run (which also checks old config)
    debugLog.info('Checking first run...', { function: "createWindow" });
    await checkFirstRun();
    ipcHandlers.refreshDirectoryPreferenceAuthority();
    debugLog.info('First run check completed', { function: "createWindow" });
    
    // Initialize database connection for main process
    debugLog.info('Initializing main database...', { function: "createWindow" });
    await initializeMainDatabaseWrapper();
    debugLog.info('Main database initialization completed', { function: "createWindow", hasDb: !!db, dbType: typeof db });

    // Create the window with restored state from store (profile-specific if available)
    const windowState = await appSetup.loadWindowState(store, currentProfile);
    log.info('Window state for creation', { 
      function: "createWindow",
      windowState: windowState,
      profile: currentProfile
    });
    
    const windowOptions = windowState ? {
      width: windowState.width || defaults.browser_width,
      height: windowState.height || defaults.browser_height,
      x: windowState.x,
      y: windowState.y,
      isMaximized: windowState.isMaximized,
      isFullScreen: windowState.isFullScreen,
      displayId: windowState.displayId
    } : {
      width: store.get('browser_width') || defaults.browser_width,
      height: store.get('browser_height') || defaults.browser_height
    };

    log.info('Window creation options', { 
      function: "createWindow",
      windowOptions: windowOptions
    });

    mainWindow = appSetup.createWindow(windowOptions);
    mainWindow.webContents.on('render-process-gone', rendererGoneHandler);
    mainWindow.webContents.on('render-process-gone', (_event, details) => processGone.rendererGone(details));
    // Windows shutdown, restart or log off: recorded before the handler returns
    mainWindow.on('session-end', () => exitMarker.mark('session-end'));

    // Track library stats now that DB is available
    trackLibraryStats();

    // Set up window state saving now that store is available
    appSetup.setupWindowStateSaving();

    // Migrate old preferences after modules are initialized
    fileOperations.migrateOldPreferences();
    ipcHandlers.refreshDirectoryPreferenceAuthority();

    // Create the menu
    appSetup.createApplicationMenu();

    // Analytics already initialized in app ready handler
  } catch (error) {
    debugLog?.error('Failed to create main window', { 
      function: "createWindow",
      error: error.message,
      stack: error.stack
    });
    
    dialog.showErrorBox(
      'Mx. Voice could not open your library',
      `Your persistent library database could not be opened. No temporary database was created, so your data remains untouched.\n\n${error.message}`
    );
    app.quit();
  }
};

// Setup app lifecycle
function setupApp() {
  // Listen for preference changes that affect auto-updater
  store.onDidChange('prerelease_updates', (newValue) => {
    if (autoUpdater) {
      const currentVersion = getTestVersion();
      const { allowPrerelease: shouldAllowPrereleases, isCurrentlyPrerelease } =
        configureUpdateChannel(autoUpdater, { currentVersion, userPrefersPrereleases: newValue });
      if (newValue && analytics) {
        analytics.trackEvent('auto_update_action', { action: 'prerelease_opted_in' });
      }
      debugLog.info(`Auto-updater prerelease setting updated`, {
        function: "preference-change",
        prereleaseEnabled: shouldAllowPrereleases,
        userPreference: newValue,
        isCurrentlyPrerelease: isCurrentlyPrerelease,
        currentVersion: currentVersion,
        platform: process.platform,
        arch: process.arch
      });
    }
  });

  // This method will be called when Electron has finished
  // initialization and is ready to create browser windows.
  app.on('ready', async () => {
    debugLog.info('Electron app ready event fired', { function: "app ready event" });

    // Initialize analytics (before other modules so it can track errors)
    await initializeAnalytics();

    // Initialize profile manager
    profileManager.initializeProfileManager({ debugLog });
    
    // Initialize profile backup manager
    await profileBackupManager.initializeProfileBackupManager({ debugLog });
    
    // Initialize auto-backup timer
    autoBackupTimer.initializeAutoBackupTimer({ debugLog, track: trackEvent });

    // 4.3.2 faded with the app-wide length; copy it into each profile once,
    // before any window reads a profile's value.
    await migrateFadeToProfiles({
      store,
      listProfiles: () => profileManager.getAvailableProfiles().map((p) => p.name),
      isRegistryReadable: () => profileManager.isProfileRegistryReadable(),
      loadProfilePreferences: (name) => profileManager.loadProfilePreferences(name),
      saveProfilePreferences: (name, prefs) => profileManager.saveProfilePreferences(name, prefs),
      debugLog
    });

    initializeMainProcessServices();

    // Quit handling (state flush, backup timer, analytics) and close-to-quit.
    // Needs app setup, which initializeMainProcessServices() just created.
    appSetup.setupAppLifecycle();

    // quitAndInstall() is really quitting: the native updater closes the
    // windows itself next, which must not ask "Quit?" (it would cancel it).
    // Emitted by Electron's updater (macOS) and by electron-updater.
    try {
      nativeAutoUpdater?.on?.('before-quit-for-update', () => appSetup.allowUnconfirmedClose());
    } catch (error) {
      debugLog.warn('Native autoUpdater unavailable', { function: 'app ready event', error: error.message });
    }
    
    // Check if profile was provided via command line
    currentProfile = getProfileFromArgs();

    // An unknown name (typo, deleted, never created) would run a session in
    // which nothing can be saved: pick a profile in the launcher instead.
    // A profile whose directory survived a lost registry is registered again.
    if (currentProfile && !profileManager.adoptProfileDirectory(currentProfile)) {
      debugLog.warn('Profile from --profile= does not exist; showing the launcher', {
        function: "app ready event",
        profile: currentProfile
      });
      currentProfile = null;
    }

    if (currentProfile) {
      // Profile provided (or default) - launch main app directly
      debugLog.info('Profile set, launching main app', {
        function: "app ready event",
        profile: currentProfile,
        source: getProfileFromArgs() ? 'command-line' : 'default'
      });

      createWindow();
      
      // Start auto-backup timer for this profile
      autoBackupTimer.startAutoBackupTimer(currentProfile);

      // Test auto-update scenarios if enabled
      testAutoUpdateScenarios();
    } else {
      // No profile - show launcher window
      debugLog.info('No profile provided, showing launcher', {
        function: "app ready event"
      });
      
      // Show launcher window
      await launcherWindow.createLauncherWindow();
    }
  });

  // Linux artifacts do not yet have independent publisher authentication.
  // Its updater is null, so launch checks, IPC and the menu cannot reach it.
  if (!autoUpdater) return;

  // Setup auto-updater events
  autoUpdater.on('update-available', (updateInfo) => {
    updateState.downloaded = false;
    const background = !!updateState.backgroundCheck;
    const windowAvailable = !!mainWindow && !mainWindow.isDestroyed();
    const notice = decideUpdateNotice({
      version: updateInfo.version,
      background,
      lastQuietVersion: quietlyAnnouncedVersion(updateState),
      windowAvailable,
    });
    // Pass release notes to renderer for sanitization
    // GitHub provides HTML in releaseNotes, which will be sanitized by DOMPurify in the renderer
    const releaseNotesHtml = `<h1>Version ${updateInfo.releaseName}</h1>` + (updateInfo.releaseNotes || '');
    if (notice === 'none') {
      // macOS keeps running with the window closed: remember the update so the
      // next window's indicator restores it (it asks for the pending update)
      if (background && !windowAvailable) {
        recordAvailableUpdate(updateState, {
          version: updateInfo.version, name: updateInfo.releaseName, notes: releaseNotesHtml, quiet: true,
        });
      }
      return;
    }
    analytics?.trackEvent('update_available', { offered_version: updateInfo.version, background });
    debugLog.info(`Update available: ${updateInfo.releaseName}`, { 
      function: "autoUpdater update-available",
      currentVersion: app.getVersion(),
      updateVersion: updateInfo.releaseName,
      provider: usesGitHubUpdates(app.getVersion()) ? 'github' : 'custom',
      platform: process.platform,
      arch: process.arch,
      updateInfo: {
        version: updateInfo.version,
        releaseDate: updateInfo.releaseDate,
        releaseNotes: updateInfo.releaseNotes ? updateInfo.releaseNotes.substring(0, 100) + '...' : null
      }
    });
    
    // Both paths record it, so a reload always restores the newest known update
    recordAvailableUpdate(updateState, {
      version: updateInfo.version,
      name: updateInfo.releaseName,
      notes: releaseNotesHtml,
      quiet: notice === 'quiet',
    });

    // Background checks run mid-session (possibly mid-show): never open the
    // modal, just show the quiet toolbar indicator
    if (notice === 'quiet') {
      mainWindow.webContents.send('update_available_quiet', updateInfo.releaseName, releaseNotesHtml);
      return;
    }

    mainWindow.webContents.send('display_release_notes', updateInfo.releaseName, releaseNotesHtml);
    debugLog.info('display_release_notes call done', { 
      function: "autoUpdater update-available" 
    });
  });

  // Add more auto-updater event logging for testing
  autoUpdater.on('checking-for-update', () => {
    debugLog.info('Checking for updates...', { 
      function: "autoUpdater checking-for-update",
      currentVersion: app.getVersion(),
      provider: usesGitHubUpdates(app.getVersion()) ? 'github' : 'custom',
      platform: process.platform,
      arch: process.arch,
      feedURL: autoUpdater.getFeedURL?.() || 'not set'
    });
  });

  autoUpdater.on('update-not-available', () => {
    debugLog.info('No updates available', { 
      function: "autoUpdater update-not-available",
      currentVersion: app.getVersion(),
      provider: usesGitHubUpdates(app.getVersion()) ? 'github' : 'custom',
      platform: process.platform,
      arch: process.arch
    });
  });

  autoUpdater.on('error', (err) => {
    const updateFailure = describeUpdateError(err, { downloading: !!updateState.downloading });
    if (updateFailure) analytics?.trackEvent('update_failed', updateFailure);
    debugLog.error(`Auto-updater error: ${err.message}`, { 
      function: "autoUpdater error",
      currentVersion: app.getVersion(),
      provider: usesGitHubUpdates(app.getVersion()) ? 'github' : 'custom',
      error: err.message,
      errorStack: err.stack,
      platform: process.platform,
      arch: process.arch
    });
    
    // Additional error handling for checksum mismatches
    if (err.message.includes('checksum mismatch')) {
      debugLog.error('Checksum mismatch detected - this could indicate file corruption or build issues', {
        function: "autoUpdater error",
        errorType: 'checksum_mismatch',
        currentVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch
      });
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    try {
      // Send IPC event - ipc-bridge dispatches custom event in renderer
      mainWindow?.webContents.send('update_download_progress', progress || {});
    } catch (error) {
      debugLog.warn('Failed to send update download progress to renderer', { 
        module: 'main', 
        function: 'autoUpdater download-progress',
        error: error?.message || 'Unknown error' 
      });
    }
    debugLog.info('Auto-updater download progress', { 
      function: 'autoUpdater download-progress', 
      ...progress,
      platform: process.platform,
      arch: process.arch
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    recordDownloadedUpdate(updateState, info?.version);
    analytics?.trackEvent('update_downloaded', { version: info?.version });
    try {
      // Send IPC event - ipc-bridge dispatches custom event in renderer
      const version = info?.version || '';
      mainWindow?.webContents.send('update_ready', version);
    } catch (error) {
      debugLog.warn('Failed to send update ready to renderer', { 
        module: 'main', 
        function: 'autoUpdater update-downloaded',
        error: error?.message || 'Unknown error' 
      });
    }
    debugLog.info('Update downloaded and ready to install', { 
      function: 'autoUpdater update-downloaded', 
      version: info?.version,
      platform: process.platform,
      arch: process.arch,
      updateInfo: {
        version: info?.version,
        releaseDate: info?.releaseDate,
        releaseNotes: info?.releaseNotes ? info?.releaseNotes.substring(0, 100) + '...' : null
      }
    });
    // If user already approved install, proceed automatically now
    if (updateState.userApprovedInstall) {
      try {
        debugLog.info('User approved install earlier; quitting to install now', { function: 'autoUpdater update-downloaded' });
        installUpdateNow().catch((e) => {
          debugLog.error('Auto-install on ready failed', { function: 'autoUpdater update-downloaded', error: e?.message });
        });
      } catch (e) {
        debugLog.error('Auto-install on ready failed', { function: 'autoUpdater update-downloaded', error: e?.message });
      }
    }
  });

  // Installs at venues can stay open for weeks; keep checking while running
  if (process.platform === 'darwin' || process.platform === 'win32') {
    startBackgroundUpdateChecks({ autoUpdater, updateState });
  }
}

// Temporary testing functions for auto-update validation
function testAutoUpdateScenarios() {
  if (process.env.TEST_AUTO_UPDATE === 'true') {
    debugLog.info('Testing auto-update scenarios...', { 
      function: "testAutoUpdateScenarios" 
    });
    
    const currentVersion = getTestVersion(); // Use test version if available
    const isV4 = usesGitHubUpdates(currentVersion);
    
    debugLog.info(`Current version: ${currentVersion}, Provider: ${isV4 ? 'github' : 'custom'}`, { 
      function: "testAutoUpdateScenarios",
      version: currentVersion,
      provider: isV4 ? 'github' : 'custom',
      platform: process.platform,
      arch: process.arch,
      testVersion: process.env.TEST_UPDATE_VERSION || 'not set'
    });
    
    // Test provider configuration
    if (isV4) {
      debugLog.info('Testing GitHub provider configuration', { 
        function: "testAutoUpdateScenarios",
        owner: "minter",
        repo: "mxvoice-electron",
        platform: process.platform,
        arch: process.arch,
        currentVersion: currentVersion
      });
    } else {
      debugLog.info('Testing custom server configuration', { 
        function: "testAutoUpdateScenarios",
        server: "https://download.mxvoice.app",
        arch: process.arch,
        platform: process.platform,
        currentVersion: currentVersion
      });
    }
    
    // Simulate update check for testing
    setTimeout(() => {
      debugLog.info('Simulating update check for testing...', { 
        function: "testAutoUpdateScenarios",
        hasAutoUpdater: !!autoUpdater,
        autoUpdaterType: typeof autoUpdater,
        platform: process.platform,
        arch: process.arch
      });
      if (autoUpdater) {
        autoUpdater.checkForUpdatesAndNotify();
      }
    }, 3000);
  }
}

// Version override for testing - allows testing different versions without package.json changes
function getTestVersion() {
  if (process.env.TEST_UPDATE_VERSION) {
    const originalVersion = app.getVersion();
    debugLog.info(`Using test version override: ${process.env.TEST_UPDATE_VERSION}`, { 
      function: "getTestVersion",
      originalVersion: originalVersion,
      testVersion: process.env.TEST_UPDATE_VERSION,
      platform: process.platform,
      arch: process.arch
    });
    return process.env.TEST_UPDATE_VERSION;
  }
  return app.getVersion();
}

// Initialize the app
setupApp();

// Export for testing
export {
  appSetup,
  ipcHandlers,
  fileOperations
};

// Default export for module loading
export default {
  appSetup,
  ipcHandlers,
  fileOperations
}; 
