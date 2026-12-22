import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Webhook } from 'flightbyte';
import { cli, home, stubApi, stubEndpoint } from './stub.js';

const key = 'frk_live_test';
const gate = (n, signature = 'valid') => ({
  id: `r${n}`,
  at: '2026-12-22T12:00:00.000Z',
  signature,
  size: 100,
  headers: { 'content-type': 'application/json', 'x-flightbyte-event-id': `evt_${n}`, 'x-flightbyte-signature': 't=1,v1=old' },
  body: {
    id: `evt_${n}`,
    type: 'flight.updated',
    createdAt: '2026-12-22T12:00:00.000Z',
    subscriptionId: 'sub_1',
    flightKey: 'TK1:2026-12-22@IST-JFK',
    flight: { arrival: { airport: { iata: 'JFK', timezone: 'America/New_York' } }, departure: { airport: { iata: 'IST', timezone: 'Europe/Istanbul' } } },
    changes: [
      { type: 'departure.gate.changed', path: 'departure.gate', from: 'D11', to: 'D14' },
      { type: 'arrival.estimated.changed', path: 'arrival.times.estimatedGate', from: '2026-12-22T23:20:00.000Z', to: '2026-12-22T23:36:00.000Z' },
      { type: 'arrival.baggage.changed', path: 'arrival.baggage', from: null, to: '7' },
    ],
  },
});

describe('flightbyte', () => {
  let api;
  before(async () => (api = await stubApi()));
  after(() => api.close());
  const run = (args, options = {}) => cli(args, { origin: api.origin, key, ...options });

  it('shows a flight, and the legs when a number flies several', async () => {
    const all = await run(['as 65', '2026-12-21']);
    assert.equal(all.code, 0, all.stderr);
    assert.match(all.stdout, /^AS65 {2}Alaska Airlines, JNU to ANC: Cancelled\n/);
    assert.match(all.stdout, /flies 5 legs on 2026-12-21\. Pick one with --origin:\n {4}SEA to KTN {2}07:00/);
    const one = await run(['AS65', '2026-12-21', '--origin', 'sea']);
    assert.match(one.stdout, /Departure SEA {2}2026-12-21 07:31, 31 min late, gate N9/);
    assert.doesNotMatch(one.stdout, /legs/);
  });

  it('prints the API answer untouched with --json', async () => {
    const { stdout } = await run(['TK1', '2026-12-22', '--json']);
    assert.equal(JSON.parse(stdout).flightKey, 'TK1:2026-12-22@IST-JFK');
  });

  it('explains what went wrong in one line and a useful exit code', async () => {
    for (const [args, code, message] of [
      [['XX999'], 1, /No such flight/],
      [['TK'], 2, /not a flight number/],
      [['TK1', '2026-02-30'], 2, /not a date/],
      [['TK1', '--replay'], 2, /--replay does not go with a lookup/],
      [['watch', 'TK1'], 2, /Add --yes/],
      [['watch', 'TK1', '--yes', '--to', 'http://localhost:3000'], 2, /listen --forward/],
    ]) {
      const result = await run(args);
      assert.equal(result.code, code, args.join(' '));
      assert.match(result.stderr, message);
      assert.equal(result.stderr.trim().split('\n').length, 1);
    }
    const refused = await run(['TK1'], { key: 'frk_live_wrong' });
    assert.match(refused.stderr, /Invalid, revoked or expired/);
    const nobody = await run(['TK1'], { key: undefined, config: await home() });
    assert.match(nobody.stderr, /Not connected\. Run "flightbyte login", or set FLIGHTBYTE_API_KEY/);
  });

  it('watches to the test receiver, once, and never guesses a leg', async () => {
    const first = await run(['watch', 'TK1', '2026-12-22', '--yes']);
    assert.match(first.stdout, /Watching TK1:2026-12-22@IST-JFK \(active, sub_1\)[\s\S]*flightbyte listen/);
    await run(['watch', 'tk1', '2026-12-22', '-y']);
    assert.equal(api.seen.subscriptions[0].webhookUrl, 'https://hooks.flightbyte.dev/rcv_1');
    assert.deepEqual(api.seen.subscriptions[0], api.seen.subscriptions[1]);
    const legs = await run(['watch', 'AS65', '2026-12-21', '--yes']);
    assert.equal(legs.code, 1);
    assert.match(legs.stderr, /flies 5 legs[\s\S]*SEA to KTN/);
    assert.match((await run(['watch', 'TK1', '--yes', '--to', 'https://yourapp.com/hooks'])).stdout, /whsec_mine/);
  });

  it('follows webhooks, in local time, and forwards them signed with the secret it shows', async () => {
    const endpoint = await stubEndpoint();
    let pushed = false;
    const { stdout } = await run(['listen', '--forward', endpoint.url], {
      until: /204 in/,
      onOutput: (out) => {
        if (pushed || !out.includes('Forwarding')) return;
        pushed = true;
        api.push(gate(1));
      },
    });
    assert.match(stdout, /12:00:00 {2}TK1 {2}departure\.gate\.changed {7}D11 -> D14/);
    assert.match(stdout, /arrival\.estimated\.changed {4}18:20 -> 18:36 \(gate\)/);
    assert.match(stdout, /arrival\.baggage\.changed {6}none -> 7/);
    const secret = /signed with (whsec_\S+)/.exec(stdout)[1];
    const [{ headers, body }] = endpoint.got;
    const event = await Webhook.constructEvent(body, headers['x-flightbyte-signature'], secret);
    assert.equal(event.id, 'evt_1');
    assert.equal(headers['x-flightbyte-event-id'], 'evt_1');
    endpoint.close();
  });

  it('keeps following through a deploy, misses nothing, and says when a signature is not valid', async () => {
    let pushed = false;
    const { stdout } = await run(['listen', '--json'], {
      until: /evt_3/,
      onOutput: (_out, err) => {
        if (pushed || !err.includes('Listening')) return;
        pushed = true;
        api.failReads(1);
        api.push(gate(2));
        api.push(gate(3));
      },
    });
    assert.deepEqual(stdout.trim().split('\n').map((line) => JSON.parse(line).id), ['evt_2', 'evt_3']);
    let again = false;
    const bad = await run(['listen', '--replay'], {
      until: /signature/,
      onOutput: (out) => {
        if (again || !out.includes('Replaying')) return;
        again = true;
        api.push(gate(4, 'invalid'));
      },
    });
    assert.match(bad.stdout, /16 webhooks in about 60 seconds[\s\S]*signature invalid/);
  });

  it('signs in through the browser, renews, and signs out', async () => {
    const config = await home();
    const file = join(config, 'flightbyte', 'credentials.json');
    let opened = false;
    const answers = [];
    const result = await cli(['login', '--no-browser'], {
      origin: api.origin,
      config,
      onOutput: (_out, err) => {
        const url = /(http\S+\/oauth\/authorize\S+)\n/.exec(err)?.[1];
        if (opened || !url) return;
        opened = true;
        const asked = new URL(url).searchParams;
        api.seen.challenge = asked.get('code_challenge');
        assert.equal(asked.get('client_id'), 'https://flightbyte.dev/oauth/cli.json');
        assert.equal(asked.get('resource'), api.origin);
        const back = (params) => fetch(`${asked.get('redirect_uri')}?${new URLSearchParams(params)}`).then((r) => answers.push(r.status));
        // Someone else's answer first: refused, and the sign-in still works.
        void back({ code: 'stolen', state: 'guess', iss: api.origin }).then(() => back({ code: 'code_1', state: asked.get('state'), iss: api.origin }));
      },
    });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(answers, [400, 200]);
    assert.match(result.stdout, /Connected\./);
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);

    const signedIn = (args) => cli(args, { origin: api.origin, config });
    assert.equal((await signedIn(['TK1'])).code, 0);
    // About to run out: renewed before use, and the new refresh token kept.
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), expiresAt: Date.now() + 1_000 }));
    assert.equal((await signedIn(['TK1'])).code, 0);
    assert.equal(api.seen.tokens.at(-1).grant_type, 'refresh_token');
    const { refreshToken } = JSON.parse(await readFile(file, 'utf8'));
    assert.match((await signedIn(['logout'])).stdout, /Disconnected/);
    assert.deepEqual(api.seen.revoked, [refreshToken]);
    assert.match((await signedIn(['logout'])).stdout, /was not connected/);

    // Ended elsewhere: says so and forgets it, instead of failing for ever.
    await writeFile(file, JSON.stringify({ api: api.origin, accessToken: 'x', refreshToken: 'gone', expiresAt: 0 }));
    assert.match((await signedIn(['TK1'])).stderr, /Your sign-in has ended\. Connect again with: flightbyte login/);
    await assert.rejects(stat(file));
  });
});
