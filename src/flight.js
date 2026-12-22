import { FlightByte } from 'flightbyte';
import { CliError, bold, dim, green, red, yellow } from './ui.js';

/** "tk 1848" or "TK1848" to its parts. */
export function parseFlight(text) {
  const match = /^([A-Z]{3}|[A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(text.toUpperCase().replace(/[\s-]/g, ''));
  if (!match) throw new CliError(`"${text}" is not a flight number. Write it like TK1848.`, 2);
  return { carrier: match[1], flightNumber: match[2] };
}

export function parseDate(text) {
  if (text === undefined || text === 'today') return FlightByte.formatDate(new Date());
  if (text === 'tomorrow') return FlightByte.formatDate(new Date(Date.now() + 86_400_000));
  const date = new Date(`${text}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new CliError(`"${text}" is not a date. Write it like 2026-12-31, or "tomorrow".`, 2);
  }
  return text;
}

const PHASES = {
  scheduled: ['Scheduled', bold],
  boarding: ['Boarding', bold],
  departed: ['Left the gate', green],
  en_route: ['In the air', green],
  landed: ['Landed', green],
  arrived: ['At the gate', green],
  cancelled: ['Cancelled', red],
  diverted: ['Diverted', red],
  redirected: ['Diverted', red],
};

export const routeOf = (flight) => `${flight.departure.airport.iata} to ${flight.arrival.airport.iata}`;

function side(label, end, cancelled) {
  const times = end.times;
  // The best time known now: actual, else estimated, else scheduled.
  const best = times.actualGate ?? times.estimatedGate ?? times.scheduledGate;
  const parts = [best ? best.local.slice(0, 16).replace('T', ' ') : 'no time yet'];
  if (!cancelled) {
    const late = end.delayMinutes ?? 0;
    parts.push(late > 0 ? yellow(`${late} min late`) : late < 0 ? `${-late} min early` : 'on time');
    if (end.terminal) parts.push(`terminal ${end.terminal}`);
    if (end.gate) parts.push(`gate ${end.gate}`);
    if (end.baggage) parts.push(`belt ${end.baggage}`);
  }
  return `${dim(label.padEnd(9))} ${end.airport.iata}  ${parts.join(', ')}`;
}

export const legLines = (legs) =>
  legs.map((leg) => `  ${leg.selected ? '*' : ' '} ${leg.departureIata} to ${leg.arrivalIata}  ${leg.scheduledDepartureLocal ?? ''}`.trimEnd());

export function describe(flight) {
  const { status } = flight;
  const [label, color] = PHASES[status.phase] ?? ['Unknown', dim];
  const lines = [
    `${bold(`${flight.carrier.iata}${flight.flightNumber}`)}  ${flight.carrier.name}, ${routeOf(flight)}: ${color(label)}`,
    side('Departure', flight.departure, status.cancelled),
    side('Arrival', flight.arrival, status.cancelled),
  ];
  if (flight.diverted?.iata ?? flight.diverted?.airport?.iata) lines.push(`${dim('Diverted')}  to ${flight.diverted.iata ?? flight.diverted.airport.iata}`);
  if (flight.equipment?.name) lines.push(`${dim('Aircraft'.padEnd(9))} ${[flight.equipment.name, flight.equipment.tailNumber].filter(Boolean).join(', ')}`);
  return lines;
}
