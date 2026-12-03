import { accessSync, constants, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * TD-1109: the project's full end-to-end run is split into several commands the platform runs at the same time
 * (`fullEndToEndCommands` in docs/deployment.json). Every end-to-end file must be in exactly one of them, otherwise a
 * new file silently drops out of the full run; no command may filter cases.
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const E2E_DIR = 'tests/e2e';
const RUNNER = 'scripts/e2e-run.sh';
const PREFIX = /^bash scripts\/e2e-run\.sh (\d+) /;
const FILTERS = /(^|\s)(-g|--grep|--grep-invert|--last-failed|--only-changed)(=|\s|$)/;

function fullCommands(): string[] {
  const declaration = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'deployment.json'), 'utf8')) as {
    fullEndToEndCommands?: unknown;
  };
  const commands = declaration.fullEndToEndCommands;
  expect(Array.isArray(commands), 'fullEndToEndCommands is an array').toBe(true);
  return commands as string[];
}

function specFiles(): string[] {
  return readdirSync(path.join(ROOT, E2E_DIR))
    .filter((name) => name.endsWith('.spec.ts'))
    .map((name) => `${E2E_DIR}/${name}`)
    .sort();
}

describe('full end-to-end commands (TD-1107～TD-1109)', () => {
  it('cover every tests/e2e/*.spec.ts file exactly once and name no missing file', () => {
    const commands = fullCommands();
    const named = commands.flatMap((command) => command.split(/\s+/).filter((word) => word.endsWith('.spec.ts')));
    const counts = new Map<string, number>();
    for (const file of named) counts.set(file, (counts.get(file) ?? 0) + 1);
    const files = specFiles();
    expect(files.filter((file) => counts.get(file) !== 1), 'files not in exactly one command').toEqual([]);
    expect(named.filter((file) => !files.includes(file)), 'files named but not present').toEqual([]);
  });

  it('each run through scripts/e2e-run.sh with its own display number', () => {
    const commands = fullCommands();
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.length).toBeLessThanOrEqual(10);
    const numbers = commands.map((command) => PREFIX.exec(command)?.[1]);
    expect(numbers.filter((n) => n === undefined), 'commands not starting with bash scripts/e2e-run.sh <n>').toEqual([]);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(() => accessSync(path.join(ROOT, RUNNER), constants.R_OK)).not.toThrow();
  });

  it('do not filter cases', () => {
    expect(fullCommands().filter((command) => FILTERS.test(command))).toEqual([]);
  });
});
