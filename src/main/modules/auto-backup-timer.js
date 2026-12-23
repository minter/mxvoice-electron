/**
 * Auto-Backup Timer Module
 * 
 * Manages automatic backup scheduling with change detection.
 * Creates backups at configured intervals only when profile data has changed.
 */

import * as profileManager from './profile-manager.js';
import * as profileBackupManager from './profile-backup-manager.js';
import {
  getSafeBackupSettings,
  validateBackupSettings
} from './profile-preference-validator.js';

let debugLog = null;
// Analytics: (name, properties) => void
let track = null;
let backupTimer = null;
let currentProfile = null;
// Bumped on every start/stop. A backup already running when the timer is
// restarted (profile switch) must not reschedule itself next to the new
// timer, even when the same profile is started again.
let timerGeneration = 0;

/**
 * Initialize the Auto-Backup Timer
 * @param {Object} dependencies - Module dependencies
 */
function initializeAutoBackupTimer(dependencies) {
  debugLog = dependencies.debugLog;
  track = dependencies.track ?? null;
  
  debugLog?.info('Auto-Backup Timer initialized', { 
    module: 'auto-backup-timer', 
    function: 'initializeAutoBackupTimer' 
  });
}

/**
 * Start auto-backup timer for a profile
 * @param {string} profileName - Profile name
 */
async function startAutoBackupTimer(profileName) {
  // Clear any existing timer
  stopAutoBackupTimer();
  const generation = timerGeneration;
  
  currentProfile = profileName;
  
  // Load backup settings
  const preferences = await profileManager.loadProfilePreferences(profileName);
  // Stopped or restarted while the settings were loading
  if (generation !== timerGeneration) return;
  const validation = validateBackupSettings(preferences?.backup_settings);
  const settings = validation.valid
    ? validation.value
    : getSafeBackupSettings(preferences?.backup_settings);

  if (!validation.valid) {
    debugLog?.warn?.('Unsafe auto-backup settings were replaced with safe values', {
      module: 'auto-backup-timer',
      function: 'startAutoBackupTimer',
      profileName,
      error: validation.error
    });
  }
  
  if (!settings.autoBackupEnabled) {
    debugLog?.info('Auto-backup disabled for profile', {
      module: 'auto-backup-timer',
      function: 'startAutoBackupTimer',
      profileName
    });
    return;
  }
  
  const interval = settings.backupInterval;
  
  debugLog?.info('Starting auto-backup timer', {
    module: 'auto-backup-timer',
    function: 'startAutoBackupTimer',
    profileName,
    intervalMs: interval,
    intervalMinutes: Math.round(interval / 60000)
  });
  
  // Schedule first backup check
  scheduleNextBackup(profileName, settings, interval, generation);
}

/**
 * Schedule the next backup
 * @param {string} profileName - Profile name
 * @param {Object} settings - Backup settings
 * @param {number} interval - Interval in milliseconds
 */
// Analytics must never stop the timer
function reportBackupFailed() {
  try {
    track?.('backup_failed', { mode: 'auto' });
  } catch (_error) {
    // nothing to do: the failure itself is already logged
  }
}

function scheduleNextBackup(profileName, settings, interval, generation = timerGeneration) {
  backupTimer = setTimeout(async () => {
    try {
      debugLog?.info('Auto-backup timer triggered', {
        module: 'auto-backup-timer',
        function: 'scheduleNextBackup',
        profileName
      });
      
      // Create backup if changed (auto mode)
      const result = await profileBackupManager.createBackupIfChanged(profileName, settings);
      
      if (result.created) {
        debugLog?.info('Auto-backup created', {
          module: 'auto-backup-timer',
          function: 'scheduleNextBackup',
          profileName,
          backupId: result.backupId
        });
      } else {
        debugLog?.debug('Auto-backup skipped', {
          module: 'auto-backup-timer',
          function: 'scheduleNextBackup',
          profileName,
          reason: result.reason
        });
        // success: false is a backup that should have run and did not
        if (result.success === false) reportBackupFailed();
      }
      
      // Schedule next backup
      if (generation === timerGeneration) {
        scheduleNextBackup(profileName, settings, interval, generation);
      }
    } catch (error) {
      debugLog?.error('Auto-backup timer error', {
        module: 'auto-backup-timer',
        function: 'scheduleNextBackup',
        profileName,
        error: error.message
      });
      reportBackupFailed();
      
      // Continue scheduling even on error
      if (generation === timerGeneration) {
        scheduleNextBackup(profileName, settings, interval, generation);
      }
    }
  }, interval);
}

/**
 * Stop auto-backup timer
 */
function stopAutoBackupTimer() {
  timerGeneration++;
  if (backupTimer) {
    clearTimeout(backupTimer);
    backupTimer = null;
    
    debugLog?.info('Auto-backup timer stopped', {
      module: 'auto-backup-timer',
      function: 'stopAutoBackupTimer',
      profileName: currentProfile
    });
  }
  
  currentProfile = null;
}

/**
 * Get current profile being monitored
 * @returns {string|null} Current profile name
 */
function getCurrentProfile() {
  return currentProfile;
}

export {
  initializeAutoBackupTimer,
  startAutoBackupTimer,
  stopAutoBackupTimer,
  getCurrentProfile
};

