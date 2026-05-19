import { describe, it, expect } from 'vitest';
import { runCli } from '../cli.js';
import type { Client } from '../client.js';

function makeClient(overrides: Partial<Client> = {}): Client {
  return {
    health: async () => ({ status: 'ok', workspace: 'demo', uptimeMs: 1000, repos: ['r'] }),
    tree: async () => ({ repo: 'r', files: [] }),
    symbols: async () => ({ repo: 'r', symbols: [] }),
    focus: async (q) => ({ query: q, candidates: [] }),
    ...overrides,
  };
}

describe('runCli', () => {
  it('dispatches `status` to statusCommand', async () => {
    const r = await runCli(['status'], makeClient());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('workspace=demo');
  });

  it('dispatches `ls` to lsCommand', async () => {
    const r = await runCli(['ls'], makeClient());
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('');
  });

  it('dispatches `goto` to gotoCommand', async () => {
    const r = await runCli(['goto', 'X'], makeClient());
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('no symbol matched: X');
  });

  it('returns help when first arg is --help', async () => {
    const r = await runCli(['--help'], makeClient());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('codemap status');
    expect(r.stdout).toContain('codemap ls');
    expect(r.stdout).toContain('codemap goto');
  });

  it('errors on unknown command', async () => {
    const r = await runCli(['weird'], makeClient());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('unknown command: weird');
  });

  it('accepts --port before the subcommand', async () => {
    const r = await runCli(['--port', '9999', 'status'], makeClient());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('workspace=demo');
  });
});
