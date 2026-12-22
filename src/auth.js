import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { CliError, confirm, interactive, self } from './ui.js';

export const API = (process.env.FLIGHTBYTE_API_URL || 'https://api.flightbyte.dev/v1').replace(/\/+$/, '');
const ISSUER = new URL(API).origin;
const CLIENT_ID = process.env.FLIGHTBYTE_OAUTH_CLIENT_ID || 'https://flightbyte.dev/oauth/cli.json';
const LOGIN_MINUTES = 15;
/** Renewed this long before it runs out, so a held request never outlives its token. */
const RENEW_BEFORE_MS = 60_000;

const credentialsFile = () => {
  const base =
    process.env.XDG_CONFIG_HOME || (process.platform === 'win32' && process.env.APPDATA ? process.env.APPDATA : join(homedir(), '.config'));
  return join(base, 'flightbyte', 'credentials.json');
};

async function readStored() {
  try {
    const stored = JSON.parse(await readFile(credentialsFile(), 'utf8'));
    // Signed in to another API (a local one, say): not a credential for this one.
    return stored.api === ISSUER ? stored : null;
  } catch {
    return null;
  }
}

/** Readable by this user alone, and replaced whole, so two terminals never leave half a file. */
async function store(tokens) {
  const file = credentialsFile();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}`;
  const stored = {
    api: ISSUER,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
  await writeFile(next, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
  await chmod(next, 0o600);
  await rename(next, file);
  return stored;
}

async function requestTokens(fields) {
  const response = await fetch(`${ISSUER}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  const error = new CliError(body.error_description || `Signing in failed (HTTP ${response.status}).`);
  error.code = body.error;
  throw error;
}

async function renew(stored) {
  try {
    return await store(await requestTokens({ grant_type: 'refresh_token', refresh_token: stored.refreshToken }));
  } catch (error) {
    if (error.code !== 'invalid_grant') throw error;
    // Another terminal may have renewed it first; then its tokens are in the file.
    const current = await readStored();
    if (current && current.refreshToken !== stored.refreshToken) return current;
    await rm(credentialsFile(), { force: true });
    throw new CliError(`Your sign-in has ended. Connect again with: ${self()} login`);
  }
}

/**
 * What to send as the key: FLIGHTBYTE_API_KEY when it is set, for servers and
 * CI, else this computer's sign-in, renewed when it is about to run out.
 */
export async function credential() {
  const key = process.env.FLIGHTBYTE_API_KEY?.trim() || process.env.FLIGHTBYTE_KEY?.trim();
  if (key) return key;
  let stored = await readStored();
  if (!stored) {
    if (!interactive()) {
      throw new CliError(`Not connected. Run "${self()} login", or set FLIGHTBYTE_API_KEY where there is no browser.`);
    }
    if (!(await confirm('Not connected yet. Open the browser to sign in or create a free account?', true))) {
      throw new CliError('Not connected.');
    }
    stored = await login();
  }
  if (stored.expiresAt - Date.now() < RENEW_BEFORE_MS) stored = await renew(stored);
  return stored.accessToken;
}

function openBrowser(url) {
  const [command, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined);
  child.unref();
}

const page = (title, text) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<body style="font:16px/1.6 system-ui,sans-serif;max-width:26rem;margin:20vh auto;padding:0 1.5rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body></html>`;

/** Sign in through the browser: OAuth with PKCE, answered on a port of this computer. */
export async function login({ open = true } = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;

  const url = new URL('/oauth/authorize', ISSUER);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state,
    resource: ISSUER,
  }).toString();

  let timer;
  try {
    const answered = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new CliError(`Nobody answered in the browser within ${LOGIN_MINUTES} minutes.`)), LOGIN_MINUTES * 60_000);
      server.on('request', (request, response) => {
        const back = new URL(request.url, redirectUri);
        const params = back.searchParams;
        const reply = (status, title, text) =>
          response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(page(title, text));
        if (back.pathname !== '/callback') return reply(404, 'Not found', 'There is nothing here.');
        // Anything else that finds this port is ignored, not taken for the answer.
        if (params.get('state') !== state || params.get('iss') !== ISSUER) return reply(400, 'Not this sign-in', 'Go back to the terminal and start again.');
        const code = params.get('code');
        if (code) {
          reply(200, 'Connected', 'You can close this tab and go back to the terminal.');
          return resolve(code);
        }
        reply(200, 'Not connected', 'You can close this tab.');
        return reject(new CliError(params.get('error') === 'access_denied' ? 'You declined the request, so nothing was connected.' : params.get('error_description') || 'Signing in failed.'));
      });
    });
    console.error(`Opening your browser. If it does not open, go to:\n${url}\n`);
    if (open) openBrowser(url.toString());
    const code = await answered;
    return await store(
      await requestTokens({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, resource: ISSUER }),
    );
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

/** Ends the sign-in on the server and forgets it here. */
export async function logout() {
  const stored = await readStored();
  if (!stored) return false;
  await fetch(`${ISSUER}/oauth/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, token: stored.refreshToken }),
    signal: AbortSignal.timeout(20_000),
  });
  await rm(credentialsFile(), { force: true });
  return true;
}
