/**
 * Process Gone Analytics
 *
 * Reports a renderer or child process (GPU, utility) that died, as
 * `renderer_process_gone` and `child_process_gone`. These never reach
 * `app_error` or `renderer_error`, which only see JavaScript exceptions.
 * Only Electron's own reason, exit code and process type are sent.
 *
 * @module process-gone-analytics
 */

// A process stuck in a crash loop must not flood the project
export const MAX_PROCESS_GONE_EVENTS = 10;

const text = (value) => (typeof value === 'string' && value ? value : undefined);
const whole = (value) => (Number.isInteger(value) ? value : undefined);

/**
 * @param {Object} deps
 * @param {(name: string, properties: Object) => void} deps.track
 * @param {() => boolean} [deps.isQuitting] - Processes ended by a quit are not crashes
 * @param {number} [deps.max] - Events per process lifetime, both kinds together
 */
export function createProcessGoneReporter({ track, isQuitting = () => false, max = MAX_PROCESS_GONE_EVENTS }) {
  let sent = 0;

  function report(name, details, extra = {}) {
    // Electron reports a normal exit this way too
    if (!details || details.reason === 'clean-exit' || isQuitting() || sent >= max) return;
    sent += 1;
    try {
      track(name, { ...extra, reason: text(details.reason), exit_code: whole(details.exitCode) });
    } catch {
      // Reporting a crash must never cause one
    }
  }

  return {
    /** @param {{ reason: string, exitCode?: number }} details - from 'render-process-gone' */
    rendererGone: (details) => report('renderer_process_gone', details),
    /** @param {{ type: string, reason: string, exitCode?: number, serviceName?: string }} details - from 'child-process-gone' */
    childGone: (details) => report('child_process_gone', details, {
      process_type: text(details?.type),
      service_name: text(details?.serviceName),
    }),
  };
}

export default { createProcessGoneReporter, MAX_PROCESS_GONE_EVENTS };
