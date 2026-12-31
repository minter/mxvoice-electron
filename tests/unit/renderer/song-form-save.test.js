import { beforeEach, describe, expect, it, vi } from 'vitest';

const adapters = {
  secureAnalytics: { trackEvent: vi.fn() },
  secureAudio: {},
  secureDatabase: { addSong: vi.fn(), updateSong: vi.fn(), deleteSong: vi.fn() },
  secureFileSystem: { copy: vi.fn() },
  securePath: { parse: vi.fn(), join: vi.fn() },
  secureStore: { get: vi.fn() },
  secureUtilities: { generateId: vi.fn() }
};
const helpers = { safeShowModal: vi.fn(), safeHideModal: vi.fn() };
vi.mock('../../../src/renderer/modules/adapters/secure-adapter.js', () => adapters);
vi.mock('../../../src/renderer/modules/ui/bootstrap-helpers.js', () => helpers);
vi.mock('../../../src/renderer/modules/categories/category-data.js', () => ({
  populateCategorySelect: vi.fn(), findUniqueCategoryCode: vi.fn(), refreshCategories: vi.fn()
}));

let fields;
function element(value = '') {
  return { value, style: {}, textContent: '', classList: { add: vi.fn(), remove: vi.fn() }, parentNode: { appendChild: vi.fn() } };
}
globalThis.window = { debugLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
globalThis.document = {
  getElementById: (id) => fields[id] || null,
  querySelector: () => null,
  createElement: () => element()
};

function fillForm({ volume = '100', start = '', end = '' } = {}) {
  fields = {
    'song-form-songid': element('7'),
    'song-form-filename': element('/src/song.mp3'),
    'song-form-title': element('Song'),
    'song-form-artist': element('Artist'),
    'song-form-category': element('MUSC'),
    'song-form-duration': element('3:00'),
    'song-form-volume': element(volume),
    'song-form-start-time': element(start),
    'song-form-end-time': element(end),
    'song-form-time-feedback': element()
  };
}

const { saveEditedSong, saveNewSong } = await import('../../../src/renderer/modules/song-management/song-crud.js');
const event = { preventDefault: vi.fn() };

describe.each([
  ['Edit This Song', saveEditedSong, adapters.secureDatabase.updateSong],
  ['Add New Song', saveNewSong, adapters.secureDatabase.addSong]
])('%s form', (_name, save, write) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    adapters.secureDatabase.updateSong.mockResolvedValue({ success: true });
    adapters.secureDatabase.addSong.mockResolvedValue({ success: true, data: { lastInsertRowid: 7 } });
    adapters.secureFileSystem.copy.mockResolvedValue({ success: true });
    adapters.securePath.parse.mockResolvedValue({ success: true, data: { name: 'song', ext: '.mp3' } });
    adapters.securePath.join.mockResolvedValue({ success: true, data: '/music/song.mp3' });
    adapters.secureStore.get.mockResolvedValue({ success: true, value: '/music' });
    adapters.secureUtilities.generateId.mockResolvedValue({ success: true, data: 'uuid' });
  });

  it.each([['0', 0], ['50', 50], ['', 100]])('saves a volume of "%s" as %i', async (volume, stored) => {
    fillForm({ volume });
    await save(event);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ volume: stored }));
  });

  it.each([['0:05', '0:02'], ['0:05', '0:05']])('refuses start %s with end %s and stays open', async (start, end) => {
    fillForm({ start, end });
    await save(event);
    expect(write).not.toHaveBeenCalled();
    expect(helpers.safeHideModal).not.toHaveBeenCalled();
    expect(fields['song-form-time-feedback'].textContent).toBe('Start time must be before end time');
  });

  it('saves a start time that is before the end time', async () => {
    fillForm({ start: '0:02', end: '0:05' });
    await save(event);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ start_time: 2, end_time: 5 }));
    expect(helpers.safeHideModal).toHaveBeenCalled();
  });
});
