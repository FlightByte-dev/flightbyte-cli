// Draws assets/demo.svg, the terminal at the top of the README: node scripts/demo.mjs
// Every line is from a real run of `flightbyte listen --replay` on December 22, 2026, with some events left out.
import { writeFileSync } from 'node:fs';

const WIDTH = 860;
const LEFT = 28;
const CHAR = 8.45;
const LINE = 25;
const TOP = 78;
const COLORS = { text: '#e9e8e4', dim: '#8b8a85', bold: '#ffffff', accent: '#ef6a1a', green: '#7fc98f', yellow: '#e3b75c' };

/** One webhook line: time, flight, change, and its values from a fixed column. */
const event = (at, change, values = '', color = 'text') => [
  [0, 'dim', at],
  [10, 'bold', 'AA2793'],
  [18, color, change],
  ...(values ? [[47, 'text', values]] : []),
];
const lines = [
  [[0, 'accent', '$'], [2, 'bold', 'npx flightbyte-cli listen --replay']],
  [[0, 'dim', 'Replaying a real recorded flight: 17 webhooks in about 68 seconds. It uses none of your plan.']],
  event('18:28:14', 'departure.gate.changed', 'A7 -> A34'),
  event('18:28:26', 'departure.terminal.changed', 'A -> D'),
  event('18:28:38', 'arrival.baggage.changed', 'T4C1 -> T4C3'),
  event('18:28:46', 'delay.increased', '11 -> 31', 'yellow'),
  event('18:28:50', 'flight.departed', 'scheduled -> departed', 'green'),
  event('18:28:58', 'delay.decreased', '19 -> 9'),
  event('18:29:02', 'flight.arrived', 'en_route -> landed', 'green'),
  event('18:29:06', 'arrival.actual.changed', 'none -> 12:19 (gate)'),
];

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const height = TOP + (lines.length - 1) * LINE + 32;
const rows = lines.map((segments, i) => {
  const y = TOP + i * LINE;
  const spans = segments.map(([column, color, text]) => `<tspan x="${(LEFT + column * CHAR).toFixed(1)}" class="${color}">${escape(text)}</tspan>`).join('');
  // Without animation, or once it has played, every line is there.
  return `  <text y="${y}" style="animation-delay:${(i === 0 ? 0 : 0.5 + i * 0.45).toFixed(2)}s">${spans}</text>`;
});

writeFileSync(
  new URL('../assets/demo.svg', import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" role="img" aria-label="flightbyte listen --replay printing a flight's webhooks as they arrive: gate, terminal, baggage belt and delay changes, departure and landing">
  <style>
    text { font: 14px ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace; animation: in .25s ease-out backwards }
${Object.entries(COLORS).map(([name, color]) => `    .${name} { fill: ${color}${name === 'bold' ? '; font-weight: 600' : ''} }`).join('\n')}
    @keyframes in { from { opacity: 0 } }
    @media (prefers-reduced-motion: reduce) { text { animation: none } }
  </style>
  <rect x=".5" y=".5" width="${WIDTH - 1}" height="${height - 1}" rx="12" fill="#141413" stroke="#33322f"/>
  <circle cx="28" cy="25" r="5.5" fill="#3b3a37"/><circle cx="46" cy="25" r="5.5" fill="#3b3a37"/><circle cx="64" cy="25" r="5.5" fill="#3b3a37"/>
  <path d="M0 46.5h${WIDTH}" stroke="#2a2927"/>
${rows.join('\n')}
</svg>
`,
);
