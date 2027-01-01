import path from 'node:path';

function createBackupMetadataStore({
  fs,
  getMetadataPath,
  coordinator,
  rebuildMetadata,
  getDebugLog,
  retryDelay = (attempt) => new Promise((resolve) => setTimeout(resolve, 100 * attempt))
}) {
  function validate(metadata) {
    if (!Array.isArray(metadata?.backups)) throw new Error('Invalid metadata structure');
    return metadata;
  }

  // Only missing or malformed JSON permits recovery. A transient read error
  // must never let an older generation overwrite the primary.
  async function readValid(file) {
    let data;
    try {
      data = await fs.promises.readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return validate(JSON.parse(data));
    } catch (error) {
      getDebugLog()?.warn('Invalid backup metadata', { file, error: error.message });
      return null;
    }
  }

  async function readLocked(profileName) {
    const file = getMetadataPath(profileName);
    const primary = await readValid(file);
    if (primary) {
      // Refresh the existing .bak format once, before an update can mutate primary.
      await coordinator.writeAtomic(`${file}.bak`, primary);
      return primary;
    }
    const backup = await readValid(`${file}.bak`);
    if (backup) {
      await coordinator.writeAtomic(file, backup);
      getDebugLog()?.warn('Restored metadata from backup file', { profileName });
      return backup;
    }
    const rebuilt = validate(await rebuildMetadata(profileName));
    await coordinator.writeAtomic(`${file}.bak`, rebuilt);
    return rebuilt;
  }

  async function readSafe(profileName) {
    // Listing a profile before its first backup must not create a directory.
    try {
      await fs.promises.stat(path.dirname(getMetadataPath(profileName)));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { profileName, backups: [], lastBackup: null, backupCount: 0 };
    }
    return coordinator.queueOperation(profileName, () => readLocked(profileName));
  }

  async function update(profileName, updateFn) {
    return coordinator.queueOperation(profileName, async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          const updated = validate(updateFn(await readLocked(profileName)));
          await coordinator.writeAtomic(getMetadataPath(profileName), updated);
          return updated;
        } catch (error) {
          if (attempt === 3) {
            throw new Error(`Failed to update metadata after retries: ${error.message}`, { cause: error });
          }
          await retryDelay(attempt);
        }
      }
    });
  }

  return { readSafe, update, validate };
}

export { createBackupMetadataStore };
export default createBackupMetadataStore;
