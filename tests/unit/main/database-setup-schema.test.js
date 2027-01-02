import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import database from '../../../src/main/modules/database-setup.js';

vi.mock('electron-store', () => ({ default: class Store {} }));
vi.mock('electron', () => ({ default: { app: {} } }));
vi.mock('../../../src/main/modules/debug-log.js', () => ({
  default: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}));

describe('database setup contracts', () => {
  let db;
  beforeEach(async () => {
    db = new DatabaseSync(':memory:');
    await database.setupDatabaseSchema(db);
  });
  afterEach(() => db.close());

  it('preserves songs and categories when the schema is initialized again', async () => {
    db.prepare('INSERT INTO categories VALUES (?, ?)').run('UNC', 'Uncategorized');
    db.prepare('INSERT INTO mrvoice (title, category) VALUES (?, ?)').run('Test', 'UNC');
    await database.setupDatabaseSchema(db);
    expect(db.prepare('SELECT title, description FROM mrvoice JOIN categories ON category = code').all())
      .toEqual([{ title: 'Test', description: 'Uncategorized' }]);
  });

  it('creates the browse index in search order and handles partially migrated libraries', () => {
    db.exec('ALTER TABLE mrvoice ADD COLUMN volume INTEGER DEFAULT 100');
    for (let i = 0; i < 2; i++) {
      database.setupDatabaseIndexes(db);
      database.migrateDatabase(db);
    }
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name")
      .all().map(row => row.name)).toEqual([
      'category_code_index', 'category_description_index', 'idx_category', 'idx_index', 'idx_info', 'idx_song_browse', 'idx_title'
    ]);
    expect(db.prepare("PRAGMA index_info('idx_song_browse')").all().map(row => row.name))
      .toEqual(['category', 'info', 'title', 'artist']);
    db.exec('INSERT INTO mrvoice DEFAULT VALUES');
    expect(db.prepare('SELECT volume, start_time, end_time FROM mrvoice').get())
      .toEqual({ volume: 100, start_time: null, end_time: null });
  });
});
