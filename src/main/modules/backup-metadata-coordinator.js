import { writeJsonAtomic } from './atomic-json-file.js';

function createBackupMetadataCoordinator({ fs, getMetadataPath, getDebugLog, lockWaitMs = 5000, pollMs = 100 }) {
  const pending = new Map();

  async function withLock(profileName, operation) {
    const lockPath = `${getMetadataPath(profileName)}.lock`;
    const deadline = Date.now() + lockWaitMs;
    let handle;
    while (!handle) {
      try {
        handle = await fs.promises.open(lockPath, 'wx');
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (Date.now() >= deadline) throw new Error('Timeout waiting for metadata lock', { cause: error });
        await new Promise(resolve => setTimeout(resolve, pollMs));
      }
    }

    // Only the caller that created the lock can release it, even on a PID write failure.
    try {
      try {
        await handle.writeFile(String(process.pid), 'utf8');
      } finally {
        await handle.close();
      }
      return await operation();
    } finally {
      try {
        await fs.promises.unlink(lockPath);
      } catch (error) {
        getDebugLog()?.warn('Failed to remove metadata lock', {
          module: 'backup-metadata-coordinator', function: 'withLock', error: error.message
        });
      }
    }
  }

  function queueOperation(profileName, operation) {
    const key = getMetadataPath(profileName);
    const previous = pending.get(key) ?? Promise.resolve();
    const run = () => withLock(profileName, operation);
    // A rejected operation reports to its caller but doesn't block the next one.
    const current = previous.then(run, run);
    pending.set(key, current);
    return current.finally(() => {
      if (pending.get(key) === current) pending.delete(key);
    });
  }

  return {
    queueOperation,
    withLock,
    writeAtomic: (file, value) => writeJsonAtomic(file, value, { fs })
  };
}

export { createBackupMetadataCoordinator };
export default createBackupMetadataCoordinator;
