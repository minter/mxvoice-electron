import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const handlers = new Map();
vi.mock('electron', () => ({ default: { ipcMain: { handle: (key, fn) => handlers.set(key, fn) } } }));
const { register } = await import('../../../src/main/modules/ipc/database-handlers.js');

describe('playback lookup', () => {
  const trustedRendererUrl = 'file:///app/index.html';
  const mainFrame = { url: trustedRendererUrl };
  const sender = { mainFrame };
  const request = { sender, senderFrame: mainFrame };
  let db, root, music, lookup;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mxvoice-lookup-')));
    music = path.join(root, 'music');
    mkdirSync(music);
    db = new DatabaseSync(':memory:');
    db.exec("CREATE TABLE mrvoice (id INTEGER PRIMARY KEY, filename TEXT, volume INTEGER); INSERT INTO mrvoice VALUES (1,'clip.wav',50)");
    register({
      getDb: () => db, getMainWindow: () => ({ webContents: sender }), trustedRendererUrl,
      directoryPreferenceAuthority: { getMusicDirectory: () => music }
    });
    lookup = handlers.get('get-playback-song');
  });
  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('checks the current metadata and file on every request', async () => {
    const filePath = path.join(music, 'clip.wav');
    writeFileSync(filePath, '');
    expect(await lookup(request, '1')).toMatchObject({ success: true, filePath, data: { volume: 50 } });
    db.exec('UPDATE mrvoice SET volume=20');
    expect(await lookup(request, 1)).toMatchObject({ success: true, data: { volume: 20 } });
    unlinkSync(filePath);
    expect(await lookup(request, 1)).toMatchObject({ success: false, reason: 'missing', data: { id: 1 } });
    expect(await lookup(request, 2)).toMatchObject({ success: false, error: 'Song not found' });
  });

  it('restricts access to the main frame and managed files', async () => {
    expect(await lookup({ sender, senderFrame: { url: trustedRendererUrl } }, 1)).toMatchObject({ success: false });
    writeFileSync(path.join(root, 'outside.wav'), '');
    db.exec("UPDATE mrvoice SET filename='../outside.wav'");
    const result = await lookup(request, 1);
    expect(result).toMatchObject({ success: false, reason: 'path' });
    expect(result).not.toHaveProperty('filePath');
  });
});
