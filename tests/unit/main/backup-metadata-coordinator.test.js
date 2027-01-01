import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackupMetadataCoordinator } from '../../../src/main/modules/backup-metadata-coordinator.js';

let dir, file, lock;
beforeEach(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mxvoice-metadata-'));
  file = path.join(dir, 'metadata.json');
  lock = file + '.lock';
});
afterEach(() => fs.promises.rm(dir, { recursive: true, force: true }));

function createCoordinator(options = {}) {
  return createBackupMetadataCoordinator({
    fs, getMetadataPath: () => file, getDebugLog: () => null, pollMs: 1, ...options
  });
}

describe('backup metadata coordinator', () => {
  it('leaves the last good file intact and removes its own temp on rename failure', async () => {
    await createCoordinator().writeAtomic(file, { backups: ['original'] });
    const rename = vi.fn().mockRejectedValue(new Error('rename failed'));
    const coordinator = createCoordinator({ fs: { promises: { ...fs.promises, rename } } });
    await expect(coordinator.writeAtomic(file, { backups: [] })).rejects.toThrow('rename failed');
    expect(JSON.parse(await fs.promises.readFile(file, 'utf8'))).toEqual({ backups: ['original'] });
    expect(await fs.promises.readdir(dir)).toEqual(['metadata.json']);
  });

  it('only one simultaneous contender can acquire the lock, and the loser leaves it intact', async () => {
    const release = Promise.withResolvers();
    const operation = vi.fn(() => release.promise);
    const compete = () => createCoordinator({ lockWaitMs: 0 }).withLock('Show', operation);
    const attempts = [compete(), compete()];
    try {
      await expect(Promise.race(attempts)).rejects.toThrow('Timeout waiting for metadata lock');
      expect(await fs.promises.stat(lock)).toBeTruthy();
    } finally {
      release.resolve();
      await Promise.allSettled(attempts);
    }
    expect(operation).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('never unlinks a lock on an acquisition error other than contention', async () => {
    const error = Object.assign(new Error('denied'), { code: 'EACCES' });
    const unlink = vi.fn();
    const coordinator = createCoordinator({ fs: { promises: { open: vi.fn().mockRejectedValue(error), unlink } } });
    await expect(coordinator.withLock('Show', vi.fn())).rejects.toBe(error);
    expect(unlink).not.toHaveBeenCalled();
  });

  it('closes the handle and releases only its own lock when writing the PID fails', async () => {
    const handle = { writeFile: vi.fn().mockRejectedValue(new Error('disk full')), close: vi.fn() };
    const open = vi.fn().mockResolvedValue(handle);
    const unlink = vi.fn();
    const operation = vi.fn();
    const coordinator = createCoordinator({ fs: { promises: { open, unlink } } });
    await expect(coordinator.withLock('Show', operation)).rejects.toThrow('disk full');
    expect(open).toHaveBeenCalledWith(lock, 'wx');
    expect(handle.close).toHaveBeenCalledBefore(unlink);
    expect(unlink).toHaveBeenCalledExactlyOnceWith(lock);
    expect(operation).not.toHaveBeenCalled();
  });

  it('releases a failed operation and runs the next queued operation on the same path', async () => {
    const coordinator = createCoordinator();
    const order = [];
    const first = coordinator.queueOperation('Show', async () => {
      order.push('start');
      expect(await fs.promises.readFile(lock, 'utf8')).toBe(String(process.pid));
      order.push('end');
      throw new Error('failed update');
    });
    const next = coordinator.queueOperation('Show!', async () => order.push('next'));
    await expect(first).rejects.toThrow('failed update');
    await next;
    expect(order).toEqual(['start', 'end', 'next']);
    expect(fs.existsSync(lock)).toBe(false);
  });
});
