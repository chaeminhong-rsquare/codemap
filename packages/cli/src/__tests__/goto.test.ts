import { describe, it, expect } from 'vitest';
import { gotoCommand } from '../commands/goto.js';
import type { Client, CodeSymbol } from '../client.js';

function clientWithFocus(matches: CodeSymbol[]): Client {
  return {
    health: async () => { throw new Error('not used'); },
    tree: async () => { throw new Error('not used'); },
    symbols: async () => { throw new Error('not used'); },
    focus: async (query) => ({ query, candidates: matches }),
  };
}

describe('gotoCommand', () => {
  it('prints single match as repo/file:line', async () => {
    const c = clientWithFocus([
      { id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 12, endLine: 20 },
    ]);
    const r = await gotoCommand(c, ['User']);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe('r/src/u.ts:12');
  });

  it('lists multiple matches one per line with kind+name', async () => {
    const c = clientWithFocus([
      { id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 12, endLine: 20 },
      { id: 'b', repo: 'r', name: 'UserInput', kind: 'interface', file: 'src/u.ts', line: 30, endLine: 32 },
    ]);
    const r = await gotoCommand(c, ['User']);
    expect(r.code).toBe(0);
    const lines = r.stdout.trim().split('\n');
    expect(lines).toEqual([
      'r/src/u.ts:12\tclass\tUser',
      'r/src/u.ts:30\tinterface\tUserInput',
    ]);
  });

  it('emits json with --json flag', async () => {
    const sym: CodeSymbol = { id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 12, endLine: 20 };
    const c = clientWithFocus([sym]);
    const r = await gotoCommand(c, ['User', '--json']);
    expect(JSON.parse(r.stdout)).toEqual({ query: 'User', candidates: [sym] });
  });

  it('exits 1 with stderr when zero matches', async () => {
    const c = clientWithFocus([]);
    const r = await gotoCommand(c, ['zzzzz']);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('no symbol matched');
  });

  it('exits 2 when no query is given', async () => {
    const c = clientWithFocus([]);
    const r = await gotoCommand(c, []);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('usage');
  });
});
