import { describe, it, expect } from 'vitest';
import { collectLibraryStats } from '../../../src/main/modules/library-stats.js';

const stubDb = (read) => ({ prepare: sql => ({ get: () => read(sql) }) });

describe('collectLibraryStats', () => {
  it('reads song and category counts with get()', () => {
    const db = stubDb(sql => sql.includes('mrvoice') ? { count: 1234 } : { count: 17 });

    expect(collectLibraryStats(db)).toEqual({ song_count: 1234, category_count: 17 });
  });

  it('converts BigInt counts to numbers', () => {
    const db = stubDb(() => ({ count: 42n }));

    expect(collectLibraryStats(db)).toEqual({ song_count: 42, category_count: 42 });
  });

  it('returns zero when a query yields no row', () => {
    const db = stubDb(() => undefined);

    expect(collectLibraryStats(db)).toEqual({ song_count: 0, category_count: 0 });
  });
});
