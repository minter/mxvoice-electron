import { describe, expect, it } from 'vitest';
import { describeUpdateError } from '../../../src/main/modules/update-analytics.js';

function error(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

describe('describeUpdateError', () => {
  it('reports the updater error code without the message', () => {
    const err = error('Cannot find latest.yml in the latest release artifacts (https://…): HttpError: 404', 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND');
    expect(describeUpdateError(err)).toEqual({ error_code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', stage: 'check' });
  });

  it('falls back to the HTTP status when there is no code', () => {
    const err = error('HttpError: 503');
    err.statusCode = 503;
    expect(describeUpdateError(err)).toEqual({ error_code: 'HTTP_503', stage: 'check' });
  });

  it('reports the Chromium network error name when there is no code', () => {
    const err = error('net::ERR_CERT_DATE_INVALID\n    at SimpleURLLoaderWrapper (node:electron/js2c/browser_init:2:1)');
    expect(describeUpdateError(err)).toEqual({ error_code: 'net::ERR_CERT_DATE_INVALID', stage: 'check' });
  });

  it('reports only the network error name, not the rest of the message', () => {
    const err = error('Cannot download "https://example.invalid/latest.yml": net::ERR_SSL_PROTOCOL_ERROR');
    expect(describeUpdateError(err, { downloading: true })).toEqual({ error_code: 'net::ERR_SSL_PROTOCOL_ERROR', stage: 'download' });
  });

  it('prefers the updater error code over a network error name in the message', () => {
    const err = error('net::ERR_CERT_DATE_INVALID', 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND');
    expect(describeUpdateError(err)).toEqual({ error_code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND', stage: 'check' });
  });

  it('labels errors without a code or status as unknown', () => {
    expect(describeUpdateError(error('something odd'))).toEqual({ error_code: 'unknown', stage: 'check' });
  });

  it.each([
    'net::ERR_INTERNET_DISCONNECTED',
    'net::ERR_NETWORK_CHANGED',
    'net::ERR_NAME_NOT_RESOLVED',
    'net::ERR_CONNECTION_TIMED_OUT',
    'net::ERR_NETWORK_IO_SUSPENDED',
    'net::ERR_TIMED_OUT',
    'net::ERR_CONNECTION_CLOSED',
    'net::ERR_CONNECTION_ABORTED',
    'getaddrinfo ENOTFOUND github.com',
    'connect ETIMEDOUT 140.82.112.3:443',
    'getaddrinfo EAI_AGAIN github.com',
  ])('ignores offline errors: %s', (message) => {
    expect(describeUpdateError(error(message))).toBeNull();
  });

  it('ignores offline errors identified only by code', () => {
    expect(describeUpdateError(error('request failed', 'ENOTFOUND'))).toBeNull();
  });

  it('labels failures during a download as the download stage', () => {
    const err = error('sha512 checksum mismatch', 'ERR_CHECKSUM_MISMATCH');
    expect(describeUpdateError(err, { downloading: true })).toEqual({ error_code: 'ERR_CHECKSUM_MISMATCH', stage: 'download' });
  });

  it('handles a missing error', () => {
    expect(describeUpdateError(undefined)).toEqual({ error_code: 'unknown', stage: 'check' });
  });
});

describe('describeUpdateError without a code', () => {
  it.each([
    ["EPERM: operation not permitted, rename 'C:\\Users\\someone\\AppData\\pending\\app.exe'", 'EPERM'],
    ['ENOSPC: no space left on device, write', 'ENOSPC'],
    ['Request failed with status code 403', 'HTTP_403'],
    ['sha512 checksum mismatch, expected abc, got def', 'CHECKSUM_MISMATCH'],
    ['New version 4.4.1 is not signed by the application owner', 'SIGNATURE_INVALID'],
    ['Cannot find latest.yml in the latest release artifacts', 'UPDATE_METADATA_MISSING'],
    ['Cannot parse update info from latest.yml', 'UPDATE_METADATA_INVALID'],
    ['Unexpected token < in JSON at position 0', 'UPDATE_METADATA_INVALID'],
    ['No published versions on GitHub', 'NO_RELEASE_FOUND'],
    ['Request timed out', 'TIMEOUT'],
  ])('labels %j as %s', (message, code) => {
    expect(describeUpdateError(error(message))).toEqual({ error_code: code, stage: 'check' });
  });

  it('never reports the message itself', () => {
    const result = describeUpdateError(error("EPERM: operation not permitted, open 'C:\\Users\\someone\\secret.txt'"));
    expect(JSON.stringify(result)).not.toMatch(/someone|secret/);
  });

  it('still says unknown for an error it has no label for', () => {
    expect(describeUpdateError(error('Something else went wrong'))).toEqual({ error_code: 'unknown', stage: 'check' });
  });
});
