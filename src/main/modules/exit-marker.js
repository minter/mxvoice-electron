/**
 * Exit Marker
 *
 * One small file in userData saying how this process's session stands:
 * 'running' from launch, then 'clean' once the app is really quitting, or
 * 'session-end' when Windows shuts down, restarts or logs off under it. The
 * next launch reads what the last one left, so analytics can tell a session
 * that never finished quitting (crash, force-close, power loss) from one
 * that did. A marker still 'running' is that unclean exit.
 *
 * Every write is synchronous: an exit path cannot wait for a promise.
 * Nothing here identifies the user or a profile.
 *
 * @module exit-marker
 */

import nodeFs from 'fs';

export const EXIT_MARKER_VERSION = 1;
const EXIT_STATES = new Set(['clean', 'session-end']);
// What app_launched reports for each state the last process left behind
const REPORTED = { running: 'unclean', clean: 'clean', 'session-end': 'session_end' };

/**
 * @param {Object} deps
 * @param {() => string} deps.getPath - Absolute path of the marker file
 * @param {string} deps.appVersion - This process's app version
 * @param {Object} [deps.fs]
 * @param {Object} [deps.debugLog]
 * @param {() => number} [deps.now]
 */
export function createExitMarker({ fs = nodeFs, getPath, appVersion, debugLog = null, now = Date.now }) {
  let state = null;
  let startedAt = null;

  const warn = (message, fn, error) =>
    debugLog?.warn?.(message, { module: 'exit-marker', function: fn, error: error?.message });

  function write(fn) {
    try {
      fs.writeFileSync(getPath(), JSON.stringify({ version: EXIT_MARKER_VERSION, state, appVersion, startedAt }));
    } catch (error) {
      warn('Could not write the exit marker', fn, error);
    }
  }

  function readPrevious() {
    let text;
    try {
      text = fs.readFileSync(getPath(), 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return { previous_exit: 'none' };
      warn('Could not read the exit marker', 'begin', error);
      return { previous_exit: 'unknown' };
    }
    let marker;
    try {
      marker = JSON.parse(text);
    } catch {
      return { previous_exit: 'unknown' };
    }
    const exit = marker?.version === EXIT_MARKER_VERSION ? REPORTED[marker.state] : undefined;
    if (!exit) return { previous_exit: 'unknown' };
    return {
      previous_exit: exit,
      ...(typeof marker.appVersion === 'string' && { previous_app_version: marker.appVersion }),
    };
  }

  /**
   * Read how the last process ended, then mark this one as running. Call
   * once per process, at launch.
   * @returns {{ previous_exit: 'none'|'clean'|'session_end'|'unclean'|'unknown', previous_app_version?: string }}
   */
  function begin() {
    const previous = readPrevious();
    state = 'running';
    startedAt = now();
    write('begin');
    return previous;
  }

  /**
   * Record how this process is ending. A session end is never downgraded
   * to a clean exit by the quit that may follow it.
   * @param {'clean'|'session-end'} next
   */
  function mark(next) {
    if (!EXIT_STATES.has(next)) throw new Error(`Invalid exit state: ${String(next)}`);
    // Never begun (a second instance quitting at once): the file isn't ours
    if (state === null || state === next || state === 'session-end') return;
    state = next;
    write('mark');
  }

  return { begin, mark };
}

export default { createExitMarker, EXIT_MARKER_VERSION };
