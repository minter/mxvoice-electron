import { describe, expect, it, vi } from 'vitest';
import { handlePlaybackStarted } from '../../../src/renderer/modules/audio/playback-start.js';

describe('playback start orchestration', () => {
  it('starts fade-in, time tracking, presentation, and probe setup', () => {
    const sound = { fade: vi.fn() };
    vi.useFakeTimers();
    const updateTimeTracker = vi.fn();
    const presentPlayback = vi.fn();
    const ensureAudioProbe = vi.fn();
    const presentation = { songId: 3 };

    handlePlaybackStarted({
      sound, crossfade: true, targetVolume: 0.7, durationMs: 2000,
      updateTimeTracker,
      presentPlayback, presentation, ensureAudioProbe
    });

    expect(sound.fade).toHaveBeenCalledWith(0, 0.7, 2000);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(updateTimeTracker).toHaveBeenCalledOnce();
    expect(presentPlayback).toHaveBeenCalledWith(presentation);
    expect(ensureAudioProbe).toHaveBeenCalledOnce();
  });

  it('does not require crossfade or probe instrumentation', () => {
    const sound = { fade: vi.fn() };
    handlePlaybackStarted({
      sound, crossfade: false, targetVolume: 1, durationMs: 0,
      updateTimeTracker: () => {}, presentPlayback: () => {}, presentation: {}
    });
    expect(sound.fade).not.toHaveBeenCalled();
  });

  it('shows the clock right away, so a quick pause does not leave it at 0:00', () => {
    vi.useFakeTimers();
    const updateTimeTracker = vi.fn();
    handlePlaybackStarted({
      sound: {}, crossfade: false, durationMs: 0,
      updateTimeTracker, presentPlayback: () => {}, presentation: {}
    });
    vi.advanceTimersByTime(10);
    expect(updateTimeTracker).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
