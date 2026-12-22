import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BIN = fileURLToPath(new URL('../bin/flightbyte.js', import.meta.url));
export const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'));
const listening = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const bodyOf = async (request) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  return text;
};

/** The API as the CLI sees it: OAuth, lookups, watches and the test receiver. */
export async function stubApi() {
  const seen = { subscriptions: [], tokens: [], revoked: [], reads: 0, challenge: null };
  const queue = [];
  let fail = 0;
  const valid = new Set(['frk_live_test']);
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://stub');
    const send = (status, body, headers = {}) => response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (url.pathname === '/oauth/token') {
      const form = Object.fromEntries(new URLSearchParams(await bodyOf(request)));
      seen.tokens.push(form);
      const good =
        form.grant_type === 'authorization_code'
          ? form.code === 'code_1' && createHash('sha256').update(form.code_verifier).digest('base64url') === seen.challenge
          : form.refresh_token === `fbo_rt_${seen.tokens.length - 1}`;
      if (!good) return send(400, { error: 'invalid_grant', error_description: 'The refresh token has expired.' });
      const n = seen.tokens.length;
      valid.add(`fbo_at_${n}`);
      return send(200, { access_token: `fbo_at_${n}`, refresh_token: `fbo_rt_${n}`, token_type: 'Bearer', expires_in: 3600 });
    }
    if (url.pathname === '/oauth/revoke') {
      seen.revoked.push(new URLSearchParams(await bodyOf(request)).get('token'));
      return send(200, {});
    }
    if (!valid.has(request.headers['x-api-key'])) return send(401, { statusCode: 401, message: 'Invalid, revoked or expired API key.' });
    if (url.pathname === '/v1/receiver/replay') return send(202, { url: 'https://hooks.flightbyte.dev/rcv_1', events: 16, seconds: 60 });
    if (url.pathname === '/v1/receiver') {
      seen.reads += 1;
      if (url.searchParams.has('after') && fail > 0) {
        fail -= 1;
        return send(503, { statusCode: 503, message: 'Deploying' }, { 'retry-after': '1' });
      }
      const from = Number(url.searchParams.get('after') ?? queue.length);
      const until = Date.now() + 200;
      while (queue.length <= from && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
      return send(200, { url: 'https://hooks.flightbyte.dev/rcv_1', replaying: false, requests: url.searchParams.has('after') ? queue.slice(from) : [], cursor: String(queue.length) });
    }
    if (url.pathname === '/v1/subscriptions') {
      const body = JSON.parse(await bodyOf(request));
      if (body.flightNumber === '65' && !body.origin) {
        const legs = fixture('AS65.default-leg').alternates.map((leg) => ({ origin: leg.departureIata, destination: leg.arrivalIata, scheduledDepartureLocal: leg.scheduledDepartureLocal }));
        return send(400, { statusCode: 400, message: 'AS65 operates 5 legs.', legs });
      }
      seen.subscriptions.push({ ...body, idempotencyKey: request.headers['idempotency-key'] });
      return send(201, { id: 'sub_1', status: 'active', flightKey: 'TK1:2026-12-22@IST-JFK', secret: 'whsec_mine' });
    }
    if (url.pathname.startsWith('/v1/flights/AS/65/')) return send(200, fixture(url.searchParams.get('origin') === 'SEA' ? 'AS65.origin-SEA' : 'AS65.default-leg'));
    if (url.pathname.startsWith('/v1/flights/TK/1/')) return send(200, fixture('TK1.en-route'));
    return send(404, { statusCode: 404, message: 'No such flight on that date.' });
  });
  const origin = await listening(server);
  return { origin, seen, push: (request) => queue.push(request), failReads: (n) => (fail = n), close: () => server.closeAllConnections() ?? server.close() };
}

/** A local webhook endpoint that records what reaches it. */
export async function stubEndpoint(status = 204) {
  const got = [];
  const server = createServer(async (request, response) => {
    got.push({ headers: request.headers, body: await bodyOf(request) });
    response.writeHead(status).end();
  });
  return { url: `${await listening(server)}/hooks`, got, close: () => server.closeAllConnections() ?? server.close() };
}

export const home = () => mkdtemp(join(tmpdir(), 'flightbyte-cli-'));

/** Runs the CLI as a person's shell would; `until` ends a command that runs until Ctrl+C. */
export function cli(args, { origin, config, key, env = {}, until, onOutput } = {}) {
  return new Promise((resolve) => {
    const clean = { ...process.env };
    for (const name of Object.keys(clean)) if (name.startsWith('FLIGHTBYTE_') || name === 'npm_command') delete clean[name];
    const child = spawn(process.execPath, [BIN, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...clean, NO_COLOR: '1', TZ: 'UTC', XDG_CONFIG_HOME: config ?? '/nonexistent', FLIGHTBYTE_API_URL: `${origin}/v1`, ...(key ? { FLIGHTBYTE_API_KEY: key } : {}), ...env },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    const look = () => {
      onOutput?.(stdout, stderr);
      if (until?.test(stdout + stderr)) child.kill('SIGINT');
    };
    child.stdout.on('data', (chunk) => ((stdout += chunk), look()));
    child.stderr.on('data', (chunk) => ((stderr += chunk), look()));
    child.on('close', (code) => (clearTimeout(timer), resolve({ code, stdout, stderr })));
  });
}
