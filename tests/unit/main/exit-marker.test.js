import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExitMarker } from '../../../src/main/modules/exit-marker.js';

let root;
let debugLog;
const markerPath = () => path.join(root, 'last-session.json');
const onDisk = () => JSON.parse(fs.readFileSync(markerPath(), 'utf8'));

function launch(overrides = {}) {
  return createExitMarker({ fs, getPath: markerPath, appVersion: '4.4.1', debugLog, now: () => 1000, ...overrides });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxv-exit-marker-'));
  debugLog = { warn: vi.fn() };
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('exit marker', () => {
  it('reports no previous session on a first launch, and marks this one running', () => {
    expect(launch().begin()).toEqual({ previous_exit: 'none' });
    expect(onDisk()).toEqual({ version: 1, state: 'running', appVersion: '4.4.1', startedAt: 1000 });
  });

  it('a session that never finished quitting is reported as unclean, with its version', () => {
    launch({ appVersion: '4.4.0' }).begin();
    expect(launch().begin()).toEqual({ previous_exit: 'unclean', previous_app_version: '4.4.0' });
  });

  it('a clean quit is reported as clean', () => {
    const first = launch();
    first.begin();
    first.mark('clean');
    expect(launch().begin()).toEqual({ previous_exit: 'clean', previous_app_version: '4.4.1' });
  });

  it('a Windows session end is reported, and the quit that follows does not downgrade it', () => {
    const first = launch();
    first.begin();
    first.mark('session-end');
    first.mark('clean');
    expect(onDisk().state).toBe('session-end');
    expect(launch().begin()).toEqual({ previous_exit: 'session_end', previous_app_version: '4.4.1' });
  });

  it('a clean exit recorded first still becomes a session end', () => {
    const first = launch();
    first.begin();
    first.mark('clean');
    first.mark('session-end');
    expect(launch().begin().previous_exit).toBe('session_end');
  });

  it('a process that never began leaves the marker alone', () => {
    const first = launch();
    first.begin();
    // A second instance quits at once, before its own launch is recorded
    launch().mark('clean');
    expect(onDisk().state).toBe('running');
  });

  it('writes once per state', () => {
    const writeFileSync = vi.spyOn(fs, 'writeFileSync');
    try {
      const marker = launch();
      marker.begin();
      marker.mark('clean');
      marker.mark('clean');
      expect(writeFileSync).toHaveBeenCalledTimes(2);
    } finally {
      writeFileSync.mockRestore();
    }
  });

  it('rejects a state it does not know', () => {
    const marker = launch();
    marker.begin();
    expect(() => marker.mark('running')).toThrow(/Invalid exit state/);
  });

  it.each([
    ['not JSON', '{"version":1,'],
    ['another version', JSON.stringify({ version: 2, state: 'clean' })],
    ['an unknown state', JSON.stringify({ version: 1, state: 'napping' })],
    ['not an object', 'null'],
  ])('reports unknown for a marker that is %s, then replaces it', (_label, text) => {
    fs.writeFileSync(markerPath(), text);
    expect(launch().begin()).toEqual({ previous_exit: 'unknown' });
    expect(onDisk().state).toBe('running');
  });

  it('leaves out a previous version that is not a string', () => {
    fs.writeFileSync(markerPath(), JSON.stringify({ version: 1, state: 'clean', appVersion: 7 }));
    expect(launch().begin()).toEqual({ previous_exit: 'clean' });
  });

  it('a marker that cannot be read or written is logged, never thrown', () => {
    const brokenFs = {
      readFileSync: () => { throw Object.assign(new Error('locked'), { code: 'EPERM' }); },
      writeFileSync: () => { throw new Error('disk full'); },
    };
    const marker = launch({ fs: brokenFs });
    expect(marker.begin()).toEqual({ previous_exit: 'unknown' });
    expect(() => marker.mark('clean')).not.toThrow();
    expect(debugLog.warn).toHaveBeenCalledWith('Could not read the exit marker', expect.objectContaining({ error: 'locked' }));
    expect(debugLog.warn).toHaveBeenCalledWith('Could not write the exit marker', expect.objectContaining({ error: 'disk full' }));
  });
});
