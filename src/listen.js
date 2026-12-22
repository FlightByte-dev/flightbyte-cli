import { createHmac, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { receiver } from './client.js';
import { CliError, bold, dim, green, red, self, yellow } from './ui.js';

const WAIT_SECONDS = 25;
const FORWARD_TIMEOUT_MS = 10_000;

export function forwardUrl(text) {
  const address = /^\d+(\/|$)/.test(text) ? `localhost:${text}` : text;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(address) ? address : `http://${address}`);
  } catch {
    throw new CliError(`--forward does not understand "${text}". Write it like localhost:3000/hooks.`, 2);
  }
  return url.toString();
}

/** Signs a body the way FlightByte does: HMAC-SHA256 over "<time>.<body>". */
export function sign(secret, body, seconds = Math.floor(Date.now() / 1000)) {
  return `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A value as a person at that airport would read it: times in local time. */
function show(value, timeZone) {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value !== 'string' || !ISO.test(value)) return String(value);
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: timeZone ?? 'UTC', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) + (timeZone ? '' : ' UTC');
  } catch {
    return value;
  }
}

const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Good news in green, bad in red, a growing delay in yellow; everything else plain. */
const COLORS = {
  'flight.departed': green,
  'flight.arrived': green,
  'flight.reinstated': green,
  'flight.cancelled': red,
  'flight.diverted': red,
  'delay.increased': yellow,
};
/** The longest change type, so the values line up. */
const TYPE_WIDTH = 'departure.estimated.changed'.length;

/** One line per change, or one for an event that carries none. */
export function eventLines(request) {
  const at = dim(clock(request.at));
  const event = request.body;
  if (!event || typeof event !== 'object') return [`${at}  ${dim('not JSON,')} ${request.size} bytes`];
  const flight = bold((event.flightKey ?? '').split(':')[0] || '-');
  const unsigned = request.signature === 'valid' ? '' : `  ${yellow(`signature ${request.signature}`)}`;
  const changes = Array.isArray(event.changes) ? event.changes : [];
  if (changes.length === 0) return [`${at}  ${flight}  ${event.type ?? request.eventType ?? 'request'}${unsigned}`];
  return changes.map((change) => {
    const end = String(change.path ?? change.type ?? '').startsWith('arrival') ? event.flight?.arrival : event.flight?.departure;
    const zone = end?.airport?.timezone;
    // The same change type covers two clocks: leaving or reaching the gate, and the runway.
    const which = /(Gate|Runway)$/.exec(change.path ?? '')?.[1].toLowerCase();
    const values = 'from' in change || 'to' in change ? `  ${show(change.from, zone)} -> ${show(change.to, zone)}` : '';
    const type = values ? change.type.padEnd(TYPE_WIDTH) : change.type;
    return `${at}  ${flight}  ${(COLORS[change.type] ?? String)(type)}${values}${which ? dim(` (${which})`) : ''}${unsigned}`;
  });
}

async function forward(url, secret, request) {
  const body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
  const seconds = Math.floor(Date.now() / 1000);
  const headers = { ...request.headers, 'content-type': request.headers['content-type'] ?? 'application/json' };
  // The receiver keeps the parsed body, not its bytes, so it is signed again with the secret shown at the start.
  headers['x-flightbyte-timestamp'] = String(seconds);
  headers['x-flightbyte-signature'] = sign(secret, body, seconds);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS) });
    await response.body?.cancel();
    const answer = `${response.status} in ${Date.now() - startedAt}ms`;
    return `          -> ${url}  ${response.ok ? green(answer) : red(answer)}`;
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? `no answer in ${FORWARD_TIMEOUT_MS / 1000}s` : (error.cause?.code ?? error.message);
    return `          -> ${url}  ${red(reason)}`;
  }
}

/** Follows the account's test receiver until Ctrl+C, or until `signal` aborts. */
export async function listen(_args, { replay, forward: target, secret: given, json }, { signal } = {}) {
  const url = target === undefined ? null : forwardUrl(target);
  const secret = given ?? process.env.FLIGHTBYTE_WEBHOOK_SECRET ?? `whsec_${randomBytes(24).toString('base64url')}`;
  const note = (text) => (json ? console.error(text) : console.log(text));

  let { cursor, url: address } = await receiver();
  note(`Listening on your test receiver, ${address}. Ctrl+C to stop.`);
  if (url) note(`Forwarding to ${url}, signed with ${given || process.env.FLIGHTBYTE_WEBHOOK_SECRET ? 'your secret' : bold(secret)}`);
  if (replay) {
    try {
      const { events, seconds } = await receiver('/replay', { method: 'POST' });
      note(`Replaying a real recorded flight: ${events} webhooks in about ${seconds} seconds. It uses none of your plan.`);
    } catch (error) {
      if (error.code !== 'replay_running') throw error;
      note('A replay is already running; following it.');
    }
  } else {
    note(dim(`Nothing to follow yet? ${self()} watch TK1848 sends a flight here, and ${self()} listen --replay plays a recorded one.`));
  }

  let failures = 0;
  while (!signal?.aborted) {
    let page;
    try {
      page = await receiver(`?after=${encodeURIComponent(cursor)}&wait=${WAIT_SECONDS}`, { signal });
      if (failures >= 3) note('Connected again.');
      failures = 0;
    } catch (error) {
      if (signal?.aborted) return;
      // Asked wrongly or not allowed: trying again will not help. Anything else passes.
      if (error instanceof CliError && error.status !== 429 && !(error.status >= 500)) throw error;
      failures += 1;
      if (failures === 3) note(yellow('Lost the connection; trying again. Nothing is missed: your test receiver keeps the last 200 webhooks.'));
      await sleep((error.retryAfter ?? Math.min(2 ** failures, 30)) * 1000, undefined, { signal }).catch(() => undefined);
      continue;
    }
    for (const request of page.requests) {
      if (json) console.log(JSON.stringify(request.body));
      else console.log(eventLines(request).join('\n'));
      if (url) note(await forward(url, secret, request));
    }
    cursor = page.cursor;
  }
}
