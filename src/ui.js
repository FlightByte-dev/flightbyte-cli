import { createInterface } from 'node:readline/promises';
import { styleText } from 'node:util';

/** An error whose message is all the person needs to see. */
export class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

const plain = !process.stdout.isTTY || process.env.NO_COLOR;
const paint = (style) => (text) => (plain ? String(text) : styleText(style, String(text)));
export const bold = paint('bold');
export const dim = paint('dim');
export const green = paint('green');
export const red = paint('red');
export const yellow = paint('yellow');

/** How to run this command again, the way it was started. */
export const self = () => (process.env.npm_command === 'exec' ? 'npx flightbyte-cli' : 'flightbyte');

export const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

export async function confirm(question, yesByDefault = false) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await prompt.question(`${question} ${yesByDefault ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
    return answer === '' ? yesByDefault : answer === 'y' || answer === 'yes';
  } finally {
    prompt.close();
  }
}
