import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let hidden;
let waveform;
let sharedState;
let wavesurfer;
let regions;
const track = { source: ['/music/song.mp3'], row: { start_time: 5, end_time: 90 } };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  vi.resetModules();
  hidden = true;
  vi.stubGlobal('window', { debugLog: { warn: vi.fn() } });
  vi.stubGlobal('document', { getElementById: () => ({ classList: { contains: () => hidden } }) });
  wavesurfer = { load: vi.fn(async () => {}), empty: vi.fn(), seekTo: vi.fn(), getDuration: () => 120 };
  regions = { clearRegions: vi.fn(), addRegion: vi.fn() };
  sharedState = (await import('../../../src/renderer/modules/shared-state.js')).default;
  sharedState.set('wavesurfer', wavesurfer);
  sharedState.set('wavesurferRegions', regions);
  waveform = await import('../../../src/renderer/modules/audio/waveform.js');
});
afterEach(() => vi.unstubAllGlobals());

describe('waveform', () => {
  it('does not read the song while the waveform is hidden', async () => {
    waveform.setWaveformTrack(track);
    await settle();
    expect(wavesurfer.load).not.toHaveBeenCalled();
  });

  it('loads the playing song, its trim markers and its position when shown', async () => {
    sharedState.set('sound', { state: () => 'loaded', seek: () => 30, duration: () => 120 });
    waveform.setWaveformTrack(track);
    hidden = false;
    await waveform.loadWaveform();
    expect(wavesurfer.load).toHaveBeenCalledExactlyOnceWith(track.source);
    expect(regions.addRegion).toHaveBeenCalledWith(expect.objectContaining({ start: 5, end: 90 }));
    expect(wavesurfer.seekTo).toHaveBeenLastCalledWith(0.25);
  });

  it('loads a song that starts while the waveform is showing', async () => {
    hidden = false;
    waveform.setWaveformTrack(track);
    await settle();
    expect(wavesurfer.load).toHaveBeenCalledOnce();
  });

  it('creates the waveform on first use', async () => {
    sharedState.set('wavesurfer', null);
    sharedState.set('createWaveSurfer', () => wavesurfer);
    hidden = false;
    waveform.setWaveformTrack(track);
    await settle();
    expect(wavesurfer.load).toHaveBeenCalledOnce();
  });

  it('does not decode the song again on resume', async () => {
    hidden = false;
    waveform.setWaveformTrack(track);
    await settle();
    waveform.setWaveformTrack({ ...track });
    await settle();
    expect(wavesurfer.load).toHaveBeenCalledOnce();
  });

  it('frees the decoded song when hidden and loads it again when shown', async () => {
    hidden = false;
    waveform.setWaveformTrack(track);
    await settle();
    hidden = true;
    waveform.releaseWaveform();
    expect(wavesurfer.empty).toHaveBeenCalledOnce();
    waveform.moveWaveform(0.5);
    expect(wavesurfer.seekTo).not.toHaveBeenCalled();
    hidden = false;
    await waveform.loadWaveform();
    expect(wavesurfer.load).toHaveBeenCalledTimes(2);
  });

  it('ignores a slow load that a newer song replaced', async () => {
    hidden = false;
    let finishFirst;
    wavesurfer.load.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
    waveform.setWaveformTrack(track);
    waveform.setWaveformTrack({ source: ['/music/next.mp3'], row: {} });
    finishFirst();
    await settle();
    expect(regions.addRegion).not.toHaveBeenCalled();
  });

  it('handles a failed load and can try again', async () => {
    hidden = false;
    wavesurfer.load.mockRejectedValueOnce(new Error('bad file'));
    waveform.setWaveformTrack(track);
    await settle();
    await waveform.loadWaveform();
    expect(wavesurfer.load).toHaveBeenCalledTimes(2);
  });

  it('forgets the song when it is unloaded', async () => {
    hidden = false;
    waveform.setWaveformTrack(track);
    await settle();
    waveform.clearWaveform();
    expect(wavesurfer.empty).toHaveBeenCalledOnce();
    await waveform.loadWaveform();
    expect(wavesurfer.load).toHaveBeenCalledOnce();
  });
});
