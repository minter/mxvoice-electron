/**
 * Update Analytics
 *
 * Classifies auto-updater errors for the `update_failed` analytics event.
 * Only a code is reported: updater messages embed URLs, HTTP headers, and
 * stacks with local paths.
 *
 * @module update-analytics
 */

// Being offline (common at live-event venues) is not an updater problem.
// NETWORK_IO_SUSPENDED is a check that runs as the machine wakes from sleep.
const OFFLINE_PATTERN =
  /net::ERR_(INTERNET_DISCONNECTED|NETWORK_CHANGED|NETWORK_IO_SUSPENDED|NAME_NOT_RESOLVED|TIMED_OUT|CONNECTION_TIMED_OUT|CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|CONNECTION_ABORTED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED)\b|\b(ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH)\b/;

// Chromium network errors carry no `code`, only this name in the message
const NET_ERROR_PATTERN = /net::ERR_[A-Z0-9_]+/;

// Errors with no `code`: a fixed label from the message, never the message itself
const MESSAGE_CODES = [
  [/\b(ENOENT|EPERM|EACCES|EBUSY|ENOSPC|EEXIST|EROFS|EMFILE|EISDIR|ENOTDIR|EXDEV)\b/, (match) => match[1]],
  [/status(?: code)?:? (\d{3})\b/i, (match) => `HTTP_${match[1]}`],
  [/sha512|checksum mismatch/i, () => 'CHECKSUM_MISMATCH'],
  [/not signed|signature|publisherName/i, () => 'SIGNATURE_INVALID'],
  [/Cannot parse|Unexpected token|YAMLException/i, () => 'UPDATE_METADATA_INVALID'],
  [/Cannot find .*\.yml|app-update\.yml/i, () => 'UPDATE_METADATA_MISSING'],
  [/No published versions|Unable to find latest version/i, () => 'NO_RELEASE_FOUND'],
  [/timed? ?out/i, () => 'TIMEOUT'],
];

/**
 * @param {Error|undefined} error - Error emitted by electron-updater
 * @param {Object} [context]
 * @param {boolean} [context.downloading] - Whether an update download was in progress
 * @returns {{ error_code: string, stage: 'check'|'download' }|null} Event properties,
 *   or null to skip offline errors
 */
export function describeUpdateError(error, { downloading = false } = {}) {
  const code = typeof error?.code === 'string' ? error.code : null;
  if (OFFLINE_PATTERN.test(`${code ?? ''} ${error?.message ?? ''}`)) return null;
  // The updater's 'error' event covers both checking and downloading
  const stage = downloading ? 'download' : 'check';
  if (code) return { error_code: code, stage };
  const netError = NET_ERROR_PATTERN.exec(error?.message ?? '')?.[0];
  if (netError) return { error_code: netError, stage };
  if (error?.statusCode) return { error_code: `HTTP_${error.statusCode}`, stage };
  const message = String(error?.message ?? '');
  for (const [pattern, describe] of MESSAGE_CODES) {
    const match = pattern.exec(message);
    if (match) return { error_code: describe(match), stage };
  }
  return { error_code: 'unknown', stage };
}
