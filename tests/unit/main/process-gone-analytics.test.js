import { describe, expect, it, vi } from 'vitest';
import { createProcessGoneReporter, MAX_PROCESS_GONE_EVENTS } from '../../../src/main/modules/process-gone-analytics.js';

describe('process gone analytics', () => {
  it('reports a renderer that died with its reason and exit code', () => {
    const track = vi.fn();
    createProcessGoneReporter({ track }).rendererGone({ reason: 'oom', exitCode: -536870904 });
    expect(track).toHaveBeenCalledWith('renderer_process_gone', { reason: 'oom', exit_code: -536870904 });
  });

  it('reports a child process that died with its type and service name', () => {
    const track = vi.fn();
    const reporter = createProcessGoneReporter({ track });
    reporter.childGone({ type: 'GPU', reason: 'crashed', exitCode: 133 });
    reporter.childGone({ type: 'Utility', reason: 'killed', exitCode: 9, serviceName: 'audio.mojom.AudioService', name: 'Audio Service' });
    expect(track.mock.calls).toEqual([
      ['child_process_gone', { process_type: 'GPU', service_name: undefined, reason: 'crashed', exit_code: 133 }],
      ['child_process_gone', { process_type: 'Utility', service_name: 'audio.mojom.AudioService', reason: 'killed', exit_code: 9 }],
    ]);
  });

  it('ignores a normal exit, a process ended by quitting, and missing details', () => {
    const track = vi.fn();
    let quitting = false;
    const reporter = createProcessGoneReporter({ track, isQuitting: () => quitting });
    reporter.rendererGone({ reason: 'clean-exit', exitCode: 0 });
    reporter.childGone({ type: 'GPU', reason: 'clean-exit' });
    reporter.rendererGone(undefined);
    reporter.childGone(undefined);
    quitting = true;
    reporter.childGone({ type: 'GPU', reason: 'killed', exitCode: 1 });
    expect(track).not.toHaveBeenCalled();
  });

  it('drops values that are not what Electron documents', () => {
    const track = vi.fn();
    createProcessGoneReporter({ track }).childGone({ type: 7, reason: '', exitCode: '1', serviceName: {} });
    expect(track).toHaveBeenCalledWith('child_process_gone', {
      process_type: undefined, service_name: undefined, reason: undefined, exit_code: undefined,
    });
  });

  it('stops after the cap, across both kinds', () => {
    const track = vi.fn();
    const reporter = createProcessGoneReporter({ track });
    for (let i = 0; i < MAX_PROCESS_GONE_EVENTS; i += 1) reporter.childGone({ type: 'GPU', reason: 'crashed', exitCode: i });
    reporter.rendererGone({ reason: 'crashed', exitCode: 1 });
    expect(track).toHaveBeenCalledTimes(MAX_PROCESS_GONE_EVENTS);
  });

  it('never throws when tracking fails', () => {
    const reporter = createProcessGoneReporter({ track: () => { throw new Error('no client'); } });
    expect(() => reporter.rendererGone({ reason: 'crashed', exitCode: 1 })).not.toThrow();
  });
});
