import { describe, it, expect } from 'vitest';
import { statusCommand } from '../commands/status.js';
import type { Client, HealthResponse } from '../client.js';
import { ClientError } from '../client.js';

function clientWith(health: HealthResponse): Client {
  return {
    health: async () => health,
    tree: async () => { throw new Error('not used'); },
    symbols: async () => { throw new Error('not used'); },
    focus: async () => { throw new Error('not used'); },
  };
}

describe('statusCommand', () => {
  it('prints human-readable status when daemon ok', async () => {
    const c = clientWith({ status: 'ok', workspace: 'demo', uptimeMs: 12345, repos: ['mini', 'manage'] });
    const r = await statusCommand(c, []);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('ok');
    expect(r.stdout).toContain('workspace=demo');
    expect(r.stdout).toContain('repos=2');
    expect(r.stdout).toContain('12s');
  });

  it('emits JSON when --json is given', async () => {
    const c = clientWith({ status: 'ok', workspace: 'demo', uptimeMs: 1000, repos: [] });
    const r = await statusCommand(c, ['--json']);
    expect(JSON.parse(r.stdout)).toEqual({ status: 'ok', workspace: 'demo', uptimeMs: 1000, repos: [] });
  });

  it('returns non-zero with ClientError message when daemon is down', async () => {
    const c: Client = {
      health: async () => { throw new ClientError('could not reach codemap daemon at http://127.0.0.1:7878 (fetch failed)'); },
      tree: async () => { throw new Error('not used'); },
      symbols: async () => { throw new Error('not used'); },
      focus: async () => { throw new Error('not used'); },
    };
    const r = await statusCommand(c, []);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('could not reach codemap daemon');
  });
});
