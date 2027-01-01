/**
 * Library Stats
 *
 * Reads library size for the `library_stats` analytics event.
 *
 * @module library-stats
 */

/**
 * Count songs and categories in the library database.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {{ song_count: number, category_count: number }}
 */
export function collectLibraryStats(db) {
  const songs = db.prepare('SELECT count(*) AS count FROM mrvoice').get();
  const categories = db.prepare('SELECT count(*) AS count FROM categories').get();
  return {
    song_count: Number(songs?.count) || 0,
    category_count: Number(categories?.count) || 0,
  };
}
