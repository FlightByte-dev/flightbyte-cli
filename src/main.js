import { parseArgs } from 'node:util';
import { login, logout } from './auth.js';
import { VERSION, explain } from './client.js';
import { status, watch } from './commands.js';
import { listen } from './listen.js';
import { CliError, bold, green, red, self } from './ui.js';

const help = () => `${bold('flightbyte')}  flight status, watches and webhooks in your terminal

  ${self()} TK1848 [date]     Show a flight. The date is the local one at the origin, or "tomorrow"
  ${self()} watch TK1848      Watch a flight; every change is sent as a signed webhook
  ${self()} listen            Follow the webhooks your test receiver gets
  ${self()} login             Connect this computer through the browser
  ${self()} logout            Disconnect it

Options
  --origin IST               Pick the leg, when a number flies several in a day
  --to https://...           watch: send the webhooks to your own address
  --yes                      watch: do not ask before using a flight of your plan
  --replay                   listen: play a real recorded flight, about a minute, free
  --forward localhost:3000   listen: pass each webhook on to a local server, signed
  --secret whsec_...         listen: the secret to sign forwarded webhooks with
  --json                     Print JSON; listen prints one webhook per line
  --help, --version

On a server or in CI, set FLIGHTBYTE_API_KEY instead of signing in.
Docs: https://flightbyte.dev/docs`;

const options = {
  origin: { type: 'string' },
  to: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  replay: { type: 'boolean' },
  forward: { type: 'string' },
  secret: { type: 'string' },
  json: { type: 'boolean' },
  'no-browser': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

/** Which options each command takes; another one is a mistake worth pointing out. */
const TAKES = {
  status: ['origin', 'json'],
  watch: ['origin', 'to', 'yes', 'json'],
  listen: ['replay', 'forward', 'secret', 'json'],
  login: ['no-browser'],
  logout: [],
};

async function run(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true });
  } catch (error) {
    throw new CliError(`${error.message.split('. ')[0].replace(/\.$/, '')}. See ${self()} --help`, 2);
  }
  const { values, positionals } = parsed;
  if (values.version) return console.log(VERSION);
  if (values.help || positionals.length === 0 || positionals[0] === 'help') return console.log(help());

  const named = Object.hasOwn(TAKES, positionals[0]);
  const command = named ? positionals[0] : 'status';
  const args = named ? positionals.slice(1) : positionals;
  const stray = Object.keys(values).find((name) => !TAKES[command].includes(name));
  if (stray) throw new CliError(`--${stray} does not go with ${named ? command : 'a lookup'}. See ${self()} --help`, 2);
  const most = command === 'status' || command === 'watch' ? 2 : 0;
  if (args.length > most) throw new CliError(`Did not expect "${args[most]}". See ${self()} --help`, 2);

  if (command === 'login') {
    await login({ open: !values['no-browser'] });
    return console.log(`${green('Connected.')} Try: ${self()} TK1`);
  }
  if (command === 'logout') return console.log((await logout()) ? 'Disconnected.' : 'This computer was not connected.');
  if (command === 'status' && !args[0]) return console.log(help());
  return { status, watch, listen }[command](args, values);
}

/** Runs one command and answers its exit code. */
export async function main(argv) {
  try {
    await run(argv);
    return 0;
  } catch (error) {
    const known = explain(error);
    if (known instanceof CliError) {
      console.error(`${red('Error:')} ${known.message}`);
      return known.exitCode;
    }
    console.error(known);
    return 1;
  }
}
