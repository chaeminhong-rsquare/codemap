import { describe, it, expect } from 'vitest';
import { lsCommand } from '../commands/ls.js';
import type { Client, CodeSymbol, HealthResponse, SymbolsResponse } from '../client.js';

const SAMPLE: CodeSymbol[] = [
  { id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 1, endLine: 5 },
  { id: 'b', repo: 'r', name: 'greet', kind: 'method', file: 'src/u.ts', line: 7, endLine: 9 },
  { id: 'c', repo: 'r', name: 'makeUser', kind: 'function', file: 'src/u.ts', line: 11, endLine: 14 },
];

function clientWith(repos: string[], symbols: Record<string, CodeSymbol[]>): Client {
  return {
    health: async (): Promise<HealthResponse> => ({ status: 'ok', workspace: 'demo', uptimeMs: 0, repos }),
    tree: async () => { throw new Error('not used'); },
    symbols: async (repo): Promise<SymbolsResponse> => ({ repo, symbols: symbols[repo] ?? [] }),
    focus: async () => { throw new Error('not used'); },
  };
}

describe('lsCommand', () => {
  it('lists all symbols in tab-separated columns when single repo', async () => {
    const c = clientWith(['r'], { r: SAMPLE });
    const result = await lsCommand(c, []);
    expect(result.code).toBe(0);
    const lines = result.stdout.trim().split('\n');
    expect(lines.length).toBe(3);
    expect(lines[0]).toBe('class\tUser\tr/src/u.ts:1');
    expect(lines[1]).toBe('method\tgreet\tr/src/u.ts:7');
    expect(lines[2]).toBe('function\tmakeUser\tr/src/u.ts:11');
  });

  it('filters by --kind', async () => {
    const c = clientWith(['r'], { r: SAMPLE });
    const result = await lsCommand(c, ['--kind', 'function']);
    expect(result.stdout.trim().split('\n')).toEqual(['function\tmakeUser\tr/src/u.ts:11']);
  });

  it('errors when multiple repos and --repo not given', async () => {
    const c = clientWith(['r1', 'r2'], { r1: SAMPLE, r2: [] });
    const result = await lsCommand(c, []);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--repo');
  });

  it('respects --repo when given', async () => {
    const c = clientWith(['r1', 'r2'], { r1: SAMPLE, r2: [] });
    const result = await lsCommand(c, ['--repo', 'r2']);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('rejects unknown --kind value', async () => {
    const c = clientWith(['r'], { r: SAMPLE });
    const result = await lsCommand(c, ['--kind', 'wat']);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--kind');
  });
});
