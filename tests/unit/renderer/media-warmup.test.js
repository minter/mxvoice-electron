import { afterEach, expect, it, vi } from 'vitest';
import { warmMediaPipeline } from '../../../src/renderer/modules/audio/audio-utils.js';

afterEach(() => vi.unstubAllGlobals());

it('loads silent PCM without requesting playback', () => {
  const media = { play: vi.fn() };
  vi.stubGlobal('Audio', class { constructor() { return media; } });
  warmMediaPipeline();
  expect(media.preload).toBe('auto');
  const wav = Buffer.from(media.src.split(',')[1], 'base64');
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
  expect(wav.subarray(44).every(sample => sample === 128)).toBe(true);
  expect(media.play).not.toHaveBeenCalled();
});
