import { describe, it, expect } from 'vitest';
import { GraphStore } from '@codemap/core';
import type { GraphPatch } from '@codemap/core';
import { buildApp } from '../api.js';

function seededStore(): GraphStore {
  const store = new GraphStore();
  const patch: GraphPatch = {
    repo: 'manage',
    addedOrUpdated: {
      files: [{ repo: 'manage', path: 'src/user.ts', symbols: ['s1'] }],
      symbols: [{
        id: 's1', repo: 'manage', name: 'User', kind: 'class',
        file: 'src/user.ts', line: 1, endLine: 10,
      }],
    },
    removed: { files: [], symbols: [] },
  };
  store.applyPatch(patch);
  return store;
}

describe('HTTP API', () => {
  it('GET /healthz returns ok', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo' });
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const body = await res.json() as { status: string; workspace: string };
    expect(body.status).toBe('ok');
    expect(body.workspace).toBe('demo');
  });

  it('GET /api/tree?repo=manage returns seeded file list', async () => {
    const app = buildApp({ store: seededStore(), workspace: 'demo' });
    const res = await app.request('/api/tree?repo=manage');
    expect(res.status).toBe(200);
    const body = await res.json() as { repo: string; files: Array<{ path: string }> };
    expect(body.repo).toBe('manage');
    expect(body.files).toHaveLength(1);
    expect(body.files[0].path).toBe('src/user.ts');
  });

  it('GET /api/tree without repo returns 400', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo' });
    const res = await app.request('/api/tree');
    expect(res.status).toBe(400);
  });

  it('GET /api/symbols?repo=manage returns seeded symbols', async () => {
    const app = buildApp({ store: seededStore(), workspace: 'demo' });
    const res = await app.request('/api/symbols?repo=manage');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { repo: string; symbols: Array<{ id: string; name: string }> };
    expect(body.repo).toBe('manage');
    expect(body.symbols).toHaveLength(1);
    expect(body.symbols[0]?.name).toBe('User');
  });

  it('GET /api/symbols without repo returns 400', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo' });
    const res = await app.request('/api/symbols');
    expect(res.status).toBe(400);
  });
});
