import { NotFoundError } from 'flightbyte';
import { client, explain, receiver } from './client.js';
import { describe, legLines, parseDate, parseFlight, routeOf } from './flight.js';
import { CliError, bold, confirm, dim, interactive, self } from './ui.js';

const print = (lines) => console.log([lines].flat().join('\n'));

export async function status([number, day], { origin, json }) {
  const query = { ...parseFlight(number), date: parseDate(day), ...(origin ? { origin: origin.toUpperCase() } : {}) };
  const flight = await (await client()).flights.get(query);
  if (json) return print(JSON.stringify(flight, null, 2));
  print(describe(flight));
  const legs = flight.alternates ?? [];
  if (!origin && legs.length > 1) {
    print(['', `${query.carrier}${query.flightNumber} flies ${legs.length} legs on ${query.date}. Pick one with --origin:`, ...legLines(legs)]);
  }
}

export async function watch([number, day], { origin, to, yes, json }) {
  if (!number) throw new CliError(`Which flight? For example: ${self()} watch TK1848`, 2);
  const flight = { ...parseFlight(number), date: parseDate(day), ...(origin ? { origin: origin.toUpperCase() } : {}) };
  const name = `${flight.carrier}${flight.flightNumber}`;
  if (to !== undefined && !/^https:\/\//i.test(to)) {
    throw new CliError(`--to takes a public https:// address. For localhost, leave --to out and run: ${self()} listen --forward localhost:3000/hooks`, 2);
  }
  if (!yes && !interactive()) throw new CliError('A watch uses one of your plan\'s flights. Add --yes to create it without a question.', 2);

  const api = await client();
  let route = '';
  if (!yes) {
    // Shown before anything is spent, so a typo is caught here. Flights more than about two days out are not published yet, and can still be watched.
    try {
      const found = await api.flights.get(flight);
      if (!origin && (found.alternates?.length ?? 0) > 1) {
        throw new CliError([`${name} flies ${found.alternates.length} legs on ${flight.date}. Pick one with --origin:`, ...legLines(found.alternates)].join('\n'));
      }
      route = `, ${routeOf(found)}`;
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      if (origin && flight.date <= parseDate('tomorrow')) throw error;
      route = ' (not published yet; the watch starts when it is)';
    }
    if (!(await confirm(`Watch ${bold(name)} on ${flight.date}${route}? It uses 1 watched flight of your plan.`))) {
      console.log('Nothing was created.');
      return;
    }
  }

  const webhookUrl = to ?? (await receiver()).url;
  let created;
  try {
    // The same key returns the same watch, so running this twice never spends two flights.
    created = await api.subscriptions.create({ ...flight, webhookUrl }, { idempotencyKey: ['cli', name, flight.date, flight.origin ?? '', webhookUrl].join('|') });
  } catch (error) {
    const known = explain(error);
    if (known.legs?.length) {
      known.message = [`${name} flies ${known.legs.length} legs on ${flight.date}. Pick one with --origin:`, ...known.legs.map((leg) => `    ${leg.origin} to ${leg.destination}  ${leg.scheduledDepartureLocal ?? ''}`)].join('\n');
    }
    throw known;
  }
  if (json) return print(JSON.stringify(created, null, 2));
  print(`Watching ${bold(created.flightKey)} ${dim(`(${created.status}, ${created.id})`)}`);
  if (to) print([`Signing secret, for checking the webhooks at your address: ${created.secret}`]);
  else print(`Its webhooks go to your test receiver. Follow them with: ${self()} listen`);
}
