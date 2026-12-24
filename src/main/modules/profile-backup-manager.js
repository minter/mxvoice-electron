/**
 * Profile Backup Manager Module
 * 
 * Handles automatic and manual backups of user profiles with restore functionality.
 * Includes comprehensive safety mechanisms to prevent metadata corruption and race conditions.
 * 
 * Architecture:
 * - Backups stored in userData/profile-backups/{profileName}/
 * - Each backup is a timestamped snapshot of the profile directory
 * - Metadata tracked in backup-metadata.json with atomic write operations
 * - Automatic cleanup based on count and age limits
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  getBackupBaseDirectory,
  getBackupDirectory,
  getBackupMetadataPath,
  getProfileDirectory,
  hasUsableDirectoryKey
} from './profile-paths.js';
import { createBackupMetadataCoordinator } from './backup-metadata-coordinator.js';
import { createBackupMetadataStore } from './backup-metadata-store.js';
import { createBackupDirectoryScanner } from './backup-directory-scanner.js';
import { createBackupFileOperations } from './backup-file-operations.js';
import { selectBackupsForRetention } from './backup-retention-policy.js';
import { createProfileChangeDetector } from './profile-change-detector.js';
import { validateBackupSettings } from './profile-preference-validator.js';
import { normalizePreferencesFile } from './profile-preference-files.js';
import { parseDocument } from './show-document.js';
import { isPathInside } from './ipc/guards.js';

// Note: __dirname/__filename equivalents removed — not currently needed in this module

let debugLog = null;

// Async replacement for fs.existsSync — does not block the main process
async function pathExists(p) {
  try { await fs.promises.access(p); return true; } catch { return false; }
}

// Backup creation locks per profile to prevent duplicate backups
const backupCreationLocks = new Map();

const metadataCoordinator = createBackupMetadataCoordinator({
  fs,
  getMetadataPath: getBackupMetadataPath,
  pathExists,
  getDebugLog: () => debugLog
});
const directoryScanner = createBackupDirectoryScanner({
  fs,
  path,
  getBackupDirectory,
  getMetadataPath: getBackupMetadataPath,
  pathExists,
  writeMetadata: (metadataPath, data) => metadataCoordinator.writeAtomic(metadataPath, data),
  getDebugLog: () => debugLog
});
const backupFiles = createBackupFileOperations({ fs, path });
const metadataStore = createBackupMetadataStore({
  fs,
  getMetadataPath: getBackupMetadataPath,
  pathExists,
  coordinator: metadataCoordinator,
  rebuildMetadata: (profileName) => rebuildMetadataFromDirectories(profileName),
  getDebugLog: () => debugLog
});
const changeDetector = createProfileChangeDetector({
  fs,
  path,
  crypto,
  getProfileDirectory,
  pathExists,
  readMetadata: (profileName) => metadataStore.readSafe(profileName),
  getDebugLog: () => debugLog
});

/**
 * Initialize the Profile Backup Manager
 * @param {Object} dependencies - Module dependencies
 */
async function initializeProfileBackupManager(dependencies) {
  debugLog = dependencies.debugLog;
  
  debugLog?.info('Profile Backup Manager initialized', { 
    module: 'profile-backup-manager', 
    function: 'initializeProfileBackupManager' 
  });
  
  // Ensure backup directory exists
  const backupDir = getBackupBaseDirectory();
  if (!await pathExists(backupDir)) {
    await fs.promises.mkdir(backupDir, { recursive: true });
    debugLog?.info('Created backup base directory', { 
      module: 'profile-backup-manager',
      path: backupDir 
    });
  }
}

/**
 * Get the base backup directory path
 * @returns {string} Path to profile-backups directory
 */
/**
 * Generate backup ID from timestamp
 * @returns {string} Backup ID in format backup-YYYY-MM-DDTHH-MM-SS-sssZ
 */
function generateBackupId() {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  const hours = String(now.getUTCHours()).padStart(2, '0');
  const minutes = String(now.getUTCMinutes()).padStart(2, '0');
  const seconds = String(now.getUTCSeconds()).padStart(2, '0');
  const milliseconds = String(now.getUTCMilliseconds()).padStart(3, '0');
  
  return `backup-${year}-${month}-${day}T${hours}-${minutes}-${seconds}-${milliseconds}Z`;
}

// Matches IDs from generateBackupId(), optionally with the prefix restoreBackup() adds
const BACKUP_ID_PATTERN = /^(?:pre-restore-)?backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

/**
 * Resolve a backup ID (which may come from IPC) to its directory, rejecting
 * anything that isn't a well-formed ID or would escape the backup directory.
 * @param {string} profileName - Profile name
 * @param {string} backupId - Backup ID
 * @returns {string|null} Backup path, or null if the ID is invalid
 */
function resolveBackupPath(profileName, backupId) {
  if (typeof backupId !== 'string' || !BACKUP_ID_PATTERN.test(backupId)) return null;
  const backupDir = getBackupDirectory(profileName);
  const backupPath = path.join(backupDir, backupId);
  if (!isPathInside(backupPath, backupDir)) return null;
  return backupPath;
}

/**
 * Atomic write operation for metadata file
 * @param {string} metadataPath - Path to metadata file
 * @param {Object} data - Data to write
 * @returns {Promise<void>}
 */
async function writeMetadataAtomic(metadataPath, data) {
  return metadataCoordinator.writeAtomic(metadataPath, data);
}

/**
 * File-based lock for metadata operations
 * @param {string} profileName - Profile name
 * @param {Function} operation - Operation to execute with lock
 * @returns {Promise<any>}
 */
async function withMetadataLock(profileName, operation) {
  return metadataCoordinator.withLock(profileName, operation);
}

/**
 * Queue metadata operation to serialize access
 * @param {string} profileName - Profile name
 * @param {Function} operation - Operation to queue
 * @returns {Promise<any>}
 */
async function queueMetadataOperation(profileName, operation) {
  return metadataCoordinator.queueOperation(profileName, operation);
}

/**
 * Safe read of metadata with recovery mechanisms
 * @param {string} profileName - Profile name
 * @returns {Promise<Object>} Metadata object
 */
async function readMetadataSafe(profileName) {
  return metadataStore.readSafe(profileName);
}

/**
 * Rebuild metadata from backup directories
 * @param {string} profileName - Profile name
 * @returns {Promise<Object>} Rebuilt metadata
 */
async function rebuildMetadataFromDirectories(profileName) {
  return directoryScanner.rebuildMetadata(profileName);
}

/**
 * Calculate backup size and file count
 * @param {string} backupPath - Path to backup directory
 * @returns {Promise<{size: number, fileCount: number}>}
 */
async function calculateBackupSize(backupPath) {
  return directoryScanner.calculateSize(backupPath);
}

/**
 * Update metadata using safe read-modify-write pattern
 * @param {string} profileName - Profile name
 * @param {Function} updateFn - Function to update metadata
 * @returns {Promise<Object>} Updated metadata
 */
async function updateMetadata(profileName, updateFn) {
  return metadataStore.update(profileName, updateFn);
}

/**
 * Copy directory recursively
 * @param {string} src - Source directory
 * @param {string} dest - Destination directory
 * @returns {Promise<void>}
 */
async function copyDirectoryRecursive(src, dest) {
  return backupFiles.copyDirectory(src, dest);
}

/**
 * Create a backup of a profile
 * @param {string} profileName - Profile name
 * @param {Object} [options] - Options for backup creation
 * @param {string} [options.mode] - Backup mode: 'manual' | 'auto' | 'pre-restore'
 * @returns {Promise<{success: boolean, backupId?: string, error?: string}>}
 */
async function createBackup(profileName, options = {}) {
  const backupMode = options.mode || 'manual';
  // Check if backup creation is already in progress for this profile
  if (backupCreationLocks.has(profileName)) {
    debugLog?.warn('Backup creation already in progress for profile', {
      module: 'profile-backup-manager',
      function: 'createBackup',
      profileName
    });
    return { success: false, error: 'Backup creation already in progress' };
  }
  
  // Set lock
  backupCreationLocks.set(profileName, true);
  
  try {
    const profileDir = getProfileDirectory(profileName);
    
    if (!await pathExists(profileDir)) {
      return { success: false, error: 'Profile directory does not exist' };
    }

    // Generate backup ID
    const backupId = generateBackupId();
    const backupDir = getBackupDirectory(profileName);
    const backupPath = path.join(backupDir, backupId);

    // Ensure backup directory exists (recursive mkdir is idempotent)
    await fs.promises.mkdir(backupDir, { recursive: true });
    
    debugLog?.info('Creating backup', {
      module: 'profile-backup-manager',
      function: 'createBackup',
      profileName,
      backupId,
      profileDir,
      backupPath
    });
    
    // Copy profile directory to backup location
    await backupFiles.copyToNewDirectory(profileDir, backupPath);
    
    // Calculate backup size and file count
    const { size, fileCount } = await calculateBackupSize(backupPath);
    
    // Calculate and store hash for change detection
    const profileHash = await calculateProfileHash(profileName);
    
    // Update metadata atomically
    await updateMetadata(profileName, (metadata) => {
      // A first-run metadata rebuild may already discover the directory that
      // was just copied. Remove that entry before adding the richer record.
      metadata.backups = (metadata.backups || []).filter((backup) => backup.id !== backupId);
      metadata.backups.unshift({
        id: backupId,
        timestamp: Date.now(),
        size: size,
        fileCount: fileCount,
        mode: backupMode
      });
      
      // Update counts and hash
      metadata.backupCount = metadata.backups.length;
      metadata.lastBackup = Date.now();
      metadata.profileName = profileName;
      if (profileHash) {
        metadata.lastBackupHash = profileHash;
      }
      
      return metadata;
    });
    
    debugLog?.info('Backup created successfully', {
      module: 'profile-backup-manager',
      function: 'createBackup',
      profileName,
      backupId,
      size,
      fileCount
    });
    
    return { success: true, backupId };
  } catch (error) {
    debugLog?.error('Failed to create backup', {
      module: 'profile-backup-manager',
      function: 'createBackup',
      profileName,
      error: error.message,
      stack: error.stack
    });
    return { success: false, error: error.message };
  } finally {
    // Release lock
    backupCreationLocks.delete(profileName);
  }
}

/**
 * Classify one shows file as show-store does when it opens a profile:
 * 'missing', 'bad' (not JSON, or the wrong shape, so the previous copy is
 * tried) or 'good'; 'refused' for a read error or a newer version, which
 * fail the open instead.
 */
async function classifyShowsFile(file) {
  let text;
  try {
    text = await fs.promises.readFile(file, 'utf8');
  } catch (error) {
    return { state: error?.code === 'ENOENT' ? 'missing' : 'refused' };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { state: 'bad' };
  }
  const parsed = parseDocument(raw);
  if (parsed.ok) return { state: 'good', doc: parsed.doc };
  return { state: parsed.error === 'version' ? 'refused' : 'bad' };
}

/**
 * A backup is restorable unless its preferences cannot be read at all.
 * Out-of-range backup settings do not block a restore: the backup is the
 * recovery path, and the restored file is corrected after it is copied in.
 */
async function validateBackupPreferences(backupPath) {
  const result = await normalizePreferencesFile(path.join(backupPath, 'preferences.json'), { write: false });
  if (!result.success) return { success: false, error: `Backup preferences ${result.error}` };
  return { success: true };
}

/**
 * Show names in a backup's shows, in document order, as opening the restored
 * profile would find them: shows.json, else its previous copy. Null for a
 * pre-shows backup (neither file), and 'unreadable' when the profile would
 * not open its shows; never throws.
 * @param {string} profileName - Profile name
 * @param {string} backupId - Backup ID
 * @returns {Promise<string[]|null|'unreadable'>}
 */
async function readBackupShowNames(profileName, backupId) {
  try {
    const file = path.join(getBackupDirectory(profileName), backupId, 'shows.json');
    const main = await classifyShowsFile(file);
    if (main.state === 'good') return main.doc.shows.map((b) => b.name);
    if (main.state === 'refused') return 'unreadable';
    const prev = await classifyShowsFile(`${file}.prev`);
    if (prev.state === 'good') return prev.doc.shows.map((b) => b.name);
    if (main.state === 'missing' && prev.state === 'missing') return null;
    return 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/**
 * List all backups for a profile
 * @param {string} profileName - Profile name
 * @returns {Promise<{success: boolean, backups?: Array, error?: string}>}
 */
async function listBackups(profileName) {
  try {
    const metadata = await readMetadataSafe(profileName);
    const backups = await Promise.all(
      (metadata.backups || []).map(async (backup) => ({
        ...backup,
        shows: await readBackupShowNames(profileName, backup.id)
      }))
    );

    return {
      success: true,
      backups
    };
  } catch (error) {
    debugLog?.error('Failed to list backups', {
      module: 'profile-backup-manager',
      function: 'listBackups',
      profileName,
      error: error.message
    });
    return { success: false, error: error.message };
  }
}

/**
 * Get backup metadata
 * @param {string} profileName - Profile name
 * @returns {Promise<{success: boolean, metadata?: Object, error?: string}>}
 */
async function getBackupMetadata(profileName) {
  try {
    const metadata = await readMetadataSafe(profileName);
    
    return {
      success: true,
      metadata: metadata
    };
  } catch (error) {
    debugLog?.error('Failed to get backup metadata', {
      module: 'profile-backup-manager',
      function: 'getBackupMetadata',
      profileName,
      error: error.message
    });
    return { success: false, error: error.message };
  }
}

/**
 * Whether a backup can be restored: a well-formed id that this profile's
 * metadata lists and whose folder exists. Checked before the show session
 * ends, so a restore that can't start leaves the session running.
 * @param {string} profileName - Profile name
 * @param {string} backupId - Backup ID (may come from IPC)
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function checkBackupRestorable(profileName, backupId) {
  if (!hasUsableDirectoryKey(profileName)) {
    return { success: false, error: 'Profile name has no usable folder name' };
  }
  const backupPath = resolveBackupPath(profileName, backupId);
  if (!backupPath) {
    return { success: false, error: 'Invalid backup ID' };
  }
  const metadata = await readMetadataSafe(profileName);
  const listed = (metadata?.backups || []).some((backup) => backup.id === backupId);
  if (!listed || !await pathExists(backupPath)) {
    return { success: false, error: 'Backup does not exist' };
  }
  return validateBackupPreferences(backupPath);
}

/**
 * Restore a profile from a backup
 * @param {string} profileName - Profile name
 * @param {string} backupId - Backup ID to restore from
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function restoreBackup(profileName, backupId) {
  try {
    const backupDir = getBackupDirectory(profileName);
    const backupPath = resolveBackupPath(profileName, backupId);
    if (!backupPath) {
      return { success: false, error: 'Invalid backup ID' };
    }
    const profileDir = getProfileDirectory(profileName);
    
    if (!await pathExists(backupPath)) {
      return { success: false, error: 'Backup does not exist' };
    }

    const preferencesCheck = await validateBackupPreferences(backupPath);
    if (!preferencesCheck.success) return preferencesCheck;

    debugLog?.info('Restoring backup', {
      module: 'profile-backup-manager',
      function: 'restoreBackup',
      profileName,
      backupId,
      backupPath,
      profileDir
    });

    // Create pre-restore backup first (safety measure)
    const preRestoreBackupId = `pre-restore-${generateBackupId()}`;
    const preRestorePath = path.join(backupDir, preRestoreBackupId);

    if (await pathExists(profileDir)) {
      await backupFiles.copyToNewDirectory(profileDir, preRestorePath);
      const { size, fileCount } = await calculateBackupSize(preRestorePath);
      
      // Add pre-restore backup to metadata (explicit mode)
      await updateMetadata(profileName, (metadata) => {
        metadata.backups.unshift({
          id: preRestoreBackupId,
          timestamp: Date.now(),
          size: size,
          fileCount: fileCount,
          mode: 'pre-restore'
        });
        metadata.backupCount = metadata.backups.length;
        return metadata;
      });
    }
    
    // Remove existing profile directory and restore from backup
    await backupFiles.removeDirectory(profileDir);
    await fs.promises.mkdir(profileDir, { recursive: true });
    await copyDirectoryRecursive(backupPath, profileDir);

    // Correct out-of-range backup settings in the restored copy only; the
    // backup itself stays as it was taken
    try {
      const normalized = await normalizePreferencesFile(path.join(profileDir, 'preferences.json'));
      if (normalized.success && normalized.changed) {
        debugLog?.warn('Corrected out-of-range backup settings in a restored profile', {
          module: 'profile-backup-manager',
          function: 'restoreBackup',
          profileName,
          backupId,
          reason: normalized.warning
        });
      }
    } catch (error) {
      debugLog?.warn('Could not correct restored preferences', {
        module: 'profile-backup-manager',
        function: 'restoreBackup',
        profileName,
        error: error.message
      });
    }
    
    debugLog?.info('Backup restored successfully', {
      module: 'profile-backup-manager',
      function: 'restoreBackup',
      profileName,
      backupId,
      preRestoreBackupId
    });
    
    return { success: true };
  } catch (error) {
    debugLog?.error('Failed to restore backup', {
      module: 'profile-backup-manager',
      function: 'restoreBackup',
      profileName,
      backupId,
      error: error.message,
      stack: error.stack
    });
    return { success: false, error: error.message };
  }
}

/**
 * Delete a backup
 * @param {string} profileName - Profile name
 * @param {string} backupId - Backup ID to delete
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function deleteBackup(profileName, backupId) {
  try {
    const backupPath = resolveBackupPath(profileName, backupId);
    if (!backupPath) {
      return { success: false, error: 'Invalid backup ID' };
    }
    
    if (!await pathExists(backupPath)) {
      return { success: false, error: 'Backup does not exist' };
    }

    // Remove backup directory
    await backupFiles.removeDirectory(backupPath);
    
    // Update metadata
    await updateMetadata(profileName, (metadata) => {
      metadata.backups = metadata.backups.filter(b => b.id !== backupId);
      metadata.backupCount = metadata.backups.length;
      if (metadata.backups.length > 0) {
        metadata.lastBackup = metadata.backups[0].timestamp;
      } else {
        metadata.lastBackup = null;
      }
      return metadata;
    });
    
    debugLog?.info('Backup deleted successfully', {
      module: 'profile-backup-manager',
      function: 'deleteBackup',
      profileName,
      backupId
    });
    
    return { success: true };
  } catch (error) {
    debugLog?.error('Failed to delete backup', {
      module: 'profile-backup-manager',
      function: 'deleteBackup',
      profileName,
      backupId,
      error: error.message
    });
    return { success: false, error: error.message };
  }
}

/**
 * Clean up old backups based on count and age limits
 * @param {string} profileName - Profile name
 * @param {number} maxCount - Maximum number of backups to keep
 * @param {number} maxAge - Maximum age in milliseconds
 * @returns {Promise<{success: boolean, deletedCount?: number, error?: string}>}
 */
async function cleanupOldBackups(profileName, maxCount, maxAge) {
  try {
    const metadata = await readMetadataSafe(profileName);
    const selection = selectBackupsForRetention(
      metadata.backups,
      { maxCount, maxAge }
    );
    if (!selection.valid) {
      debugLog?.warn('Refusing to clean up backups with an invalid retention policy', {
        module: 'profile-backup-manager',
        function: 'cleanupOldBackups',
        profileName,
        error: selection.error
      });
      return { success: false, error: selection.error };
    }
    const { keep: backupsToKeep, remove: backupsToDelete } = selection;
    
    // Delete old backups
    const backupDir = getBackupDirectory(profileName);
    let deletedCount = 0;
    
    for (const backup of backupsToDelete) {
      const backupPath = path.join(backupDir, backup.id);
      if (await pathExists(backupPath)) {
        await backupFiles.removeDirectory(backupPath);
        deletedCount++;
      }
    }
    
    // Update metadata
    await updateMetadata(profileName, (metadata) => {
      metadata.backups = backupsToKeep;
      metadata.backupCount = backupsToKeep.length;
      if (backupsToKeep.length > 0) {
        metadata.lastBackup = backupsToKeep[0].timestamp;
      } else {
        metadata.lastBackup = null;
      }
      return metadata;
    });
    
    debugLog?.info('Cleanup completed', {
      module: 'profile-backup-manager',
      function: 'cleanupOldBackups',
      profileName,
      deletedCount,
      remainingCount: backupsToKeep.length
    });
    
    return { success: true, deletedCount };
  } catch (error) {
    debugLog?.error('Failed to cleanup old backups', {
      module: 'profile-backup-manager',
      function: 'cleanupOldBackups',
      profileName,
      error: error.message
    });
    return { success: false, error: error.message };
  }
}

/**
 * Calculate hash of profile directory for change detection
 * @param {string} profileName - Profile name
 * @returns {Promise<string>} Hash of profile contents
 */
async function calculateProfileHash(profileName) {
  return changeDetector.calculateHash(profileName);
}

/**
 * Check if profile has changed since last backup
 * @param {string} profileName - Profile name
 * @returns {Promise<{changed: boolean, currentHash?: string, lastHash?: string}>}
 */
async function hasProfileChanged(profileName) {
  return changeDetector.hasChanged(profileName);
}

/**
 * Create backup with change detection and cleanup
 * @param {string} profileName - Profile name
 * @param {Object} settings - Backup settings
 * @returns {Promise<{success: boolean, backupId?: string, created?: boolean, error?: string}>}
 */
async function createBackupIfChanged(profileName, settings = {}) {
  try {
    const validation = validateBackupSettings(settings);
    if (!validation.valid) {
      return { success: false, created: false, error: `Invalid backup settings: ${validation.error}` };
    }
    const validatedSettings = validation.value;

    // Check if auto-backup is enabled
    if (validatedSettings.autoBackupEnabled === false) {
      return { success: true, created: false, reason: 'auto-backup disabled' };
    }
    
    // Check if profile has changed
    const changeCheck = await hasProfileChanged(profileName);
    
    if (!changeCheck.changed) {
      debugLog?.debug('Profile unchanged, skipping backup', {
        module: 'profile-backup-manager',
        function: 'createBackupIfChanged',
        profileName
      });
      return { success: true, created: false, reason: 'no changes' };
    }
    
    // Create backup (auto mode)
    const result = await createBackup(profileName, { mode: 'auto' });
    
    if (result.success && result.backupId) {
      // Update metadata with new hash
      await updateMetadata(profileName, (metadata) => {
        metadata.lastBackupHash = changeCheck.currentHash;
        return metadata;
      });
      
      // Run cleanup only with the validated retention policy
      await cleanupOldBackups(
        profileName,
        validatedSettings.maxBackupCount,
        validatedSettings.maxBackupAge
      );
    }
    
    return { ...result, created: result.success };
  } catch (error) {
    debugLog?.error('Failed to create backup with change detection', {
      module: 'profile-backup-manager',
      function: 'createBackupIfChanged',
      profileName,
      error: error.message
    });
    return { success: false, error: error.message };
  }
}

export {
  initializeProfileBackupManager,
  createBackup,
  listBackups,
  getBackupMetadata,
  checkBackupRestorable,
  restoreBackup,
  deleteBackup,
  cleanupOldBackups,
  getBackupDirectory,
  readMetadataSafe,
  writeMetadataAtomic,
  withMetadataLock,
  queueMetadataOperation,
  rebuildMetadataFromDirectories,
  calculateProfileHash,
  hasProfileChanged,
  createBackupIfChanged
};
