import { isAtomicTempFile } from './atomic-json-file.js';

function createBackupFileOperations({ fs, path }) {
  async function copyDirectory(source, destination) {
    await fs.promises.mkdir(destination, { recursive: true });
    const entries = await fs.promises.readdir(source, { withFileTypes: true });
    for (const entry of entries) {
      const sourcePath = path.join(source, entry.name);
      const destinationPath = path.join(destination, entry.name);
      if (entry.isDirectory()) await copyDirectory(sourcePath, destinationPath);
      // A save in progress: its temp file may be renamed away before the copy
      else if (!isAtomicTempFile(entry.name)) await fs.promises.copyFile(sourcePath, destinationPath);
    }
  }

  /** Copy into a new directory, leaving nothing behind if the copy fails. */
  async function copyToNewDirectory(source, destination) {
    try {
      await copyDirectory(source, destination);
    } catch (error) {
      // Best effort; the copy's own error is the one to report
      await removeDirectory(destination).catch(() => {});
      throw error;
    }
  }

  function removeDirectory(directory) {
    return fs.promises.rm(directory, { recursive: true, force: true });
  }

  return { copyDirectory, copyToNewDirectory, removeDirectory };
}

export { createBackupFileOperations };
export default createBackupFileOperations;
