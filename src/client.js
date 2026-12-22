import { readFileSync } from 'node:fs';
import { APIError, ConnectionError, FlightByte } from 'flightbyte';
import { API, credential } from './auth.js';
import { CliError } from './ui.js';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const USER_AGENT = `flightbyte-cli/${VERSION}`;

export const client = async () => new FlightByte({ apiKey: await credential(), baseUrl: API, userAgent: USER_AGENT });

/** The test receiver's endpoints, which the SDK does not cover. */
export async function receiver(path = '', { method = 'GET', signal } = {}) {
  const limit = AbortSignal.timeout(40_000);
  const response = await fetch(`${API}/receiver${path}`, {
    method,
    headers: { 'x-api-key': await credential(), 'user-agent': USER_AGENT },
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
  });
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  const error = new CliError([body.message ?? `HTTP ${response.status}`].flat().join('; '));
  error.status = response.status;
  error.code = body.code;
  error.retryAfter = Number(response.headers.get('retry-after')) || null;
  throw error;
}

/** Turns what the SDK throws into a line worth reading. */
export function explain(error) {
  if (error instanceof CliError) return error;
  if (error instanceof APIError) {
    const wrapped = new CliError(error.messages?.length ? error.messages.join('; ') : error.message);
    wrapped.legs = error.legs;
    wrapped.status = error.status;
    return wrapped;
  }
  if (error instanceof ConnectionError || error?.name === 'TimeoutError' || error?.message === 'fetch failed') {
    return new CliError(`Could not reach ${new URL(API).host}. Check your connection and try again.`);
  }
  return error;
}
