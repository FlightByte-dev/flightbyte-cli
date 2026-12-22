<p align="center">
  <a href="https://flightbyte.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/FlightByte-dev/flightbyte-cli/main/assets/logo-dark.svg">
      <img src="https://raw.githubusercontent.com/FlightByte-dev/flightbyte-cli/main/assets/logo-light.svg" alt="FlightByte" width="340">
    </picture>
  </a>
</p>

<h1 align="center">FlightByte CLI</h1>

<p align="center">
  Live flight status and flight webhooks in your terminal.<br>
  Look a flight up by number, watch it, and follow every gate change and delay as it happens,<br>
  on screen or on localhost.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/flightbyte-cli"><img src="https://img.shields.io/npm/v/flightbyte-cli?style=flat-square&color=EF6A1A&label=npm" alt="npm version"></a>
  <img src="https://img.shields.io/badge/Node-20.19%2B-121212?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node 20.19+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-121212?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://flightbyte.dev/docs"><b>Docs</b></a> ·
  <a href="https://app.flightbyte.dev/signup?utm_source=npm&utm_medium=readme&utm_campaign=cli"><b>Get a free account</b></a> ·
  <a href="https://flightbyte.dev/docs/webhooks"><b>Webhook docs</b></a> ·
  <a href="https://t.me/flightbyte"><b>Support</b></a>
</p>

<p align="center">
  <img src="assets/demo.svg" alt="flightbyte listen --replay printing a flight's webhooks as they arrive: gate, terminal, baggage belt and delay changes, departure and landing" width="860">
</p>

---

## Quick start

1. Run it. There is nothing to install and no key to copy: the first run opens your browser to sign in or create a free account, no card needed.

   ```bash
   npx flightbyte-cli TK1
   ```

   ```text
   TK1  Turkish Airlines, IST to JFK: In the air
   Departure IST  2026-12-22 15:21, 1 min late, gate D14
   Arrival   JFK  2026-12-22 18:36, 16 min late, terminal 1
   Aircraft  Boeing 777-300ER, TC-LJH
   ```

2. See webhooks arrive, without a server or a flight of your own. This plays American 2793 from Dallas to Los Angeles, a real recorded flight, in about a minute:

   ```bash
   npx flightbyte-cli listen --replay
   ```

3. Keep it. Installed, the command is called `flightbyte`:

   ```bash
   npm install -g flightbyte-cli
   ```

## What you can do

| You want to | You run |
| --- | --- |
| *Check a gate and a delay* | `flightbyte TK1848` shows the live status: gate, terminal, baggage belt, times in the airport's own time zone, delay and aircraft. |
| *Look up AS65, which flies five legs a day* | `flightbyte AS65` lists them all; `--origin SEA` picks one. |
| *Be told when a flight changes* | `flightbyte watch TK1848 tomorrow` watches it, then `flightbyte listen` prints every change as it comes in. |
| *Build a webhook receiver on your laptop* | `flightbyte listen --forward localhost:3000/hooks` passes each webhook to your code, signed, with no tunnel. |
| *Test that receiver right now* | Add `--replay` and 17 real webhooks arrive in about a minute. |
| *Use flight data in a script* | `flightbyte TK1848 --json \| jq .status.phase` |

## Commands

| Command | What it does | Uses your plan |
| --- | --- | --- |
| `flightbyte TK1848 [date]` | Shows a flight. The date is the local departure date at the origin, or `tomorrow`; today if you leave it out.<br><sub>`--origin IST` `--json`</sub> | 1 lookup |
| `flightbyte watch TK1848 [date]` | Watches a flight and sends every change to your test receiver, or to your own address with `--to`. Shows the route and asks first; `--yes` skips the question.<br><sub>`--origin IST` `--to https://...` `--yes` `--json`</sub> | 1 watched flight, and 2 lookups for the route and the request |
| `flightbyte listen` | Follows the webhooks your test receiver gets, until Ctrl+C.<br><sub>`--replay` `--forward localhost:3000/hooks` `--secret whsec_...` `--json`</sub> | nothing |
| `flightbyte login` | Connects this computer through the browser.<br><sub>`--no-browser` prints the address instead</sub> | nothing |
| `flightbyte logout` | Disconnects it. | nothing |

With `--json`, a lookup prints the API's answer as it came and `listen` prints one webhook per line. Exit codes are `0` for success, `1` when something failed and `2` when the command was not understood.

The free plan has 120 lookups and 3 watched flights a month. Lookups cover a few days back to about two days ahead; a watch can be set up to 90 days ahead.

## Test webhooks on localhost

```bash
flightbyte listen --forward localhost:3000/hooks --replay
```

```text
Forwarding to http://localhost:3000/hooks, signed with whsec_...
18:28:14  AA2793  departure.gate.changed       A7 -> A34
          -> http://localhost:3000/hooks  204 in 4ms
18:28:18  AA2793  departure.gate.changed       A34 -> A36
          -> http://localhost:3000/hooks  204 in 5ms
```

Your receiver gets the same events and `x-flightbyte-*` headers as in production, signed the same way, so its signature check runs for real. The secret is printed when the command starts and changes every time; keep one with `--secret` or `FLIGHTBYTE_WEBHOOK_SECRET`.

No receiver yet? [flightbyte-webhook-examples](https://github.com/FlightByte-dev/flightbyte-webhook-examples) has one to copy in Node.js, Python and Go.

## Built to be safe to run

- **It never spends a flight by surprise.** `watch` shows the route and asks. Outside a terminal it refuses until you add `--yes`, and running it twice still makes one watch.
- **It never guesses a leg.** When a number flies several in a day, `watch` stops and lists them.
- **No key to paste.** Signing in uses OAuth with PKCE, so no API key lands in your shell history. The sign-in is kept in `~/.config/flightbyte/credentials.json` (`%APPDATA%` on Windows), readable by you alone, and you can end it from [Connected apps](https://app.flightbyte.dev/connected-apps).
- **Nothing is missed.** If the connection drops, `listen` picks up where it left off; the test receiver keeps the last 200 webhooks for a week.
- **One dependency:** the official [Node.js SDK](https://github.com/FlightByte-dev/flightbyte-node), which has none.

## Configuration

Where there is no browser, such as a server or CI, set a key from the [dashboard](https://app.flightbyte.dev/keys) and nothing asks you to sign in:

```bash
FLIGHTBYTE_API_KEY=frk_live_... flightbyte TK1848 --json
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLIGHTBYTE_API_KEY` | none | Your API key. Used instead of the browser sign-in when it is set. |
| `FLIGHTBYTE_WEBHOOK_SECRET` | a new one each run | What `listen --forward` signs webhooks with. |
| `FLIGHTBYTE_API_URL` | `https://api.flightbyte.dev/v1` | API base URL. |
| `NO_COLOR` | none | Turns colors off. |

## What it is not for

FlightByte reports what the airline and the airport say about a flight: times, gates, delays, cancellations. It has no live map positions, no airport departure boards and no fares. [This comparison of flight data APIs](https://flightbyte.dev/guides/best-flight-data-apis) says who has those.

## Development

```bash
npm ci
npm test
```

There is no build step. The tests run the real command against a local stub of the API, so they need no key and no network. They cover signing in, renewing and signing out, lookups, watches, and forwarded webhooks, whose signatures are checked with the SDK.

<details>
<summary><b>Project layout</b></summary>

```text
bin/flightbyte.js   the command
src/main.js         arguments, help and exit codes
src/auth.js         browser sign-in, stored credentials and their renewal
src/client.js       the SDK client, and the test receiver's endpoints
src/commands.js     lookup and watch
src/listen.js       listen, replay and forwarding
src/flight.js       flight numbers, dates and how a flight is printed
scripts/demo.mjs    draws assets/demo.svg
test/               the tests and the stub they run against
```

</details>

## License

[MIT](LICENSE)

<br>

<p align="center">
  <a href="https://flightbyte.dev"><img src="https://raw.githubusercontent.com/FlightByte-dev/flightbyte-cli/main/assets/icon.svg" alt="FlightByte" width="36"></a>
  <br>
  <sub><b>FlightByte</b> · Flight intelligence, byte by byte · <a href="https://flightbyte.dev">flightbyte.dev</a></sub>
</p>
