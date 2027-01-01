import { describe, expect, it, vi } from 'vitest';
import { createBackupMetadataStore } from '../../../src/main/modules/backup-metadata-store.js';

const file = '/backups/Show/metadata.json';
const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
function createHarness() {
  const stat = vi.fn();
  const readFile = vi.fn();
  const writeAtomic = vi.fn();
  const queueOperation = vi.fn((_profile, operation) => operation());
  const rebuildMetadata = vi.fn().mockResolvedValue({ backups: [], rebuilt: true });
  const store = createBackupMetadataStore({
    fs: { promises: { stat, readFile } },
    getMetadataPath: () => file,
    coordinator: { queueOperation, writeAtomic },
    rebuildMetadata,
    getDebugLog: () => null,
    retryDelay: vi.fn()
  });
  return { store, stat, readFile, writeAtomic, queueOperation, rebuildMetadata };
}

describe('backup metadata store', () => {
  it('lists a new profile without trying to lock a missing directory', async () => {
    const { store, stat, queueOperation } = createHarness();
    stat.mockRejectedValue(missing);
    await expect(store.readSafe('Show')).resolves.toMatchObject({ backups: [], backupCount: 0 });
    expect(queueOperation).not.toHaveBeenCalled();
  });

  it('backs up the validated generation once before an in-place update', async () => {
    const { store, readFile, writeAtomic, queueOperation } = createHarness();
    readFile.mockResolvedValue('{"backups":[1]}');
    const snapshots = [];
    writeAtomic.mockImplementation((target, value) => snapshots.push([target, structuredClone(value)]));
    await store.update('Show', metadata => {
      metadata.backups.push(2);
      return metadata;
    });
    expect(queueOperation).toHaveBeenCalledTimes(1);
    expect(snapshots).toEqual([[file + '.bak', { backups: [1] }], [file, { backups: [1, 2] }]]);
  });

  it.each(['{', '{"backups":false}'])('restores valid .bak after invalid primary %s', async data => {
    const { store, readFile, writeAtomic, queueOperation } = createHarness();
    readFile.mockResolvedValueOnce(data).mockResolvedValueOnce('{"backups":[1]}');
    await expect(store.readSafe('Show')).resolves.toEqual({ backups: [1] });
    expect(queueOperation).toHaveBeenCalledTimes(1);
    expect(writeAtomic).toHaveBeenCalledExactlyOnceWith(file, { backups: [1] });
  });

  it('never replaces unreadable metadata with an older copy', async () => {
    const { store, readFile, writeAtomic, rebuildMetadata } = createHarness();
    readFile.mockRejectedValue(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    await expect(store.readSafe('Show')).rejects.toThrow('busy');
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(writeAtomic).not.toHaveBeenCalled();
    expect(rebuildMetadata).not.toHaveBeenCalled();
  });

  it('never treats a failed .bak write as primary corruption', async () => {
    const { store, readFile, writeAtomic, rebuildMetadata } = createHarness();
    readFile.mockResolvedValue('{"backups":[1]}');
    writeAtomic.mockRejectedValue(new Error('disk full'));
    await expect(store.update('Show', m => m)).rejects.toThrow('disk full');
    expect(writeAtomic.mock.calls.map(([target]) => target)).toEqual(Array(3).fill(file + '.bak'));
    expect(rebuildMetadata).not.toHaveBeenCalled();
  });

  it('rebuilds when primary and backup metadata are unavailable', async () => {
    const { store, readFile, rebuildMetadata } = createHarness();
    readFile.mockRejectedValue(missing);
    await expect(store.readSafe('Show')).resolves.toMatchObject({ rebuilt: true });
    expect(rebuildMetadata).toHaveBeenCalledExactlyOnceWith('Show');
  });
});
