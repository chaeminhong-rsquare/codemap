import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

  it('POST /api/focus returns matching candidates and broadcasts', async () => {
    const broadcasts: unknown[] = [];
    const app = buildApp({
      store: seededStore(),
      workspace: 'demo',
      broadcast: (msg) => { broadcasts.push(msg); },
    });
    const res = await app.request('/api/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'user' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { query: string; candidates: Array<{ name: string }> };
    expect(body.query).toBe('user');
    expect(body.candidates[0]?.name).toBe('User');
    expect(broadcasts).toHaveLength(1);
    const msg = broadcasts[0] as { type: string; candidates: unknown[] };
    expect(msg.type).toBe('focus');
    expect(msg.candidates).toHaveLength(1);
  });

  it('POST /api/focus rejects missing query with 400', async () => {
    const app = buildApp({ store: seededStore(), workspace: 'demo', broadcast: () => {} });
    const res = await app.request('/api/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/focus does not broadcast when no candidates match', async () => {
    const broadcasts: unknown[] = [];
    const app = buildApp({
      store: seededStore(),
      workspace: 'demo',
      broadcast: (msg) => { broadcasts.push(msg); },
    });
    const res = await app.request('/api/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'zzzzz' }),
    });
    expect(res.status).toBe(200);
    expect(broadcasts).toEqual([]);
  });

  it('GET /api/source?id=ID returns the symbol source slice', async () => {
    const store = seededStore();
    const app = buildApp({
      store,
      workspace: 'demo',
      getRepoPath: (name) => (name === 'manage' ? new URL('../../../../fixtures/mini-ts', import.meta.url).pathname : undefined),
    });
    // The seeded symbol 's1' is for repo='manage' path='src/user.ts'. We override
    // its line range to point at the fixture's class.
    store.applyPatch({
      repo: 'manage',
      addedOrUpdated: {
        files: [{ repo: 'manage', path: 'src/user.ts', symbols: ['s1'] }],
        symbols: [{
          id: 's1', repo: 'manage', name: 'User', kind: 'class',
          file: 'src/user.ts', line: 1, endLine: 7,
        }],
      },
      removed: { files: [], symbols: [] },
    });
    const res = await app.request('/api/source?id=s1');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; file: string; line: number; endLine: number; source: string };
    expect(body.id).toBe('s1');
    expect(body.file).toBe('src/user.ts');
    expect(body.line).toBe(1);
    expect(body.endLine).toBe(7);
    expect(body.source).toContain('export class User');
    expect(body.source).toContain('greet()');
  });

  it('GET /api/source rejects missing id with 400', async () => {
    const app = buildApp({ store: seededStore(), workspace: 'demo', getRepoPath: () => undefined });
    const res = await app.request('/api/source');
    expect(res.status).toBe(400);
  });

  it('GET /api/source returns 404 when symbol unknown', async () => {
    const app = buildApp({ store: seededStore(), workspace: 'demo', getRepoPath: () => '/tmp/x' });
    const res = await app.request('/api/source?id=does-not-exist');
    expect(res.status).toBe(404);
  });

  it('GET /api/source returns 503 when getRepoPath is unavailable for the symbol', async () => {
    // The seeded symbol 's1' belongs to repo 'manage', but getRepoPath returns
    // undefined for it — exercising the "feature off / repo path missing" branch.
    const app = buildApp({ store: seededStore(), workspace: 'demo', getRepoPath: () => undefined });
    const res = await app.request('/api/source?id=s1');
    expect(res.status).toBe(503);
  });

  it('GET /api/cross-repo returns the seeded edges', async () => {
    const store = new GraphStore();
    store.setEdges([
      { fe: { repo: 'fe', file: 'a.ts', line: 1, path: '/x' }, be: { repo: 'be', file: 'A.kt', line: 2, path: '/x', method: 'GET' } },
    ]);
    const app = buildApp({ store, workspace: 'demo' });
    const res = await app.request('/api/cross-repo');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { edges: Array<{ fe: { path: string }; be: { method: string } }> };
    expect(body.edges).toHaveLength(1);
    expect(body.edges[0]?.fe.path).toBe('/x');
    expect(body.edges[0]?.be.method).toBe('GET');
  });

  it('GET /api/tree?path=/abs/x triggers ad-hoc attach and returns tree', async () => {
    const store = new GraphStore();
    const attachCalls: string[] = [];
    const app = buildApp({
      store,
      workspace: 'demo',
      attachRepoByPath: async (p) => {
        attachCalls.push(p);
        const name = 'rep-' + attachCalls.length;
        store.applyPatch({
          repo: name,
          addedOrUpdated: {
            files: [{ repo: name, path: 'src/x.ts', symbols: [] }],
            symbols: [],
          },
          removed: { files: [], symbols: [] },
        });
        return { name, path: p, lang: 'ts' };
      },
    });
    const res = await app.request('/api/tree?path=/abs/proj');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { repo: string; files: Array<{ path: string }> };
    expect(body.repo).toBe('rep-1');
    expect(body.files[0]?.path).toBe('src/x.ts');
    expect(attachCalls).toEqual(['/abs/proj']);
  });

  it('GET /api/tree without repo or path returns 400', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo' });
    const res = await app.request('/api/tree');
    expect(res.status).toBe(400);
  });

  it('GET /api/cross-repo?path=A&path=B attaches both and filters edges', async () => {
    const store = new GraphStore();
    store.setEdges([
      { fe: { repo: 'web', file: 'a.ts', line: 1, path: '/a' }, be: { repo: 'svc', file: 'A.kt', line: 1, path: '/a', method: 'GET' } },
      { fe: { repo: 'other', file: 'b.ts', line: 1, path: '/b' }, be: { repo: 'else', file: 'B.kt', line: 1, path: '/b', method: 'POST' } },
    ]);
    const app = buildApp({
      store,
      workspace: 'demo',
      attachRepoByPath: async (p) => {
        const name = p.endsWith('/web') ? 'web' : 'svc';
        return { name, path: p, lang: 'ts' };
      },
    });
    const res = await app.request('/api/cross-repo?path=/abs/web&path=/abs/svc');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { edges: Array<{ fe: { repo: string }; be: { repo: string } }> };
    expect(body.edges).toHaveLength(1);
    expect(body.edges[0]?.fe.repo).toBe('web');
  });

  it('GET /api/cross-repo?repo=NAME filters to edges touching that repo', async () => {
    const store = new GraphStore();
    store.setEdges([
      { fe: { repo: 'fe1', file: 'a.ts', line: 1, path: '/a' }, be: { repo: 'be',  file: 'A.kt', line: 1, path: '/a', method: 'GET' } },
      { fe: { repo: 'fe2', file: 'b.ts', line: 1, path: '/b' }, be: { repo: 'be',  file: 'B.kt', line: 1, path: '/b', method: 'POST' } },
    ]);
    const app = buildApp({ store, workspace: 'demo' });
    const res = await app.request('/api/cross-repo?repo=fe1');
    const body = (await res.json()) as { edges: Array<{ fe: { repo: string } }> };
    expect(body.edges).toHaveLength(1);
    expect(body.edges[0]?.fe.repo).toBe('fe1');
  });

  const fixtureRoot = new URL('../../../../fixtures/mini-ts', import.meta.url).pathname;

  it('GET /api/file returns whole-file source', async () => {
    const app = buildApp({
      store: new GraphStore(),
      workspace: 'demo',
      getRepoPath: (name) => (name === 'mini' ? fixtureRoot : undefined),
    });
    const res = await app.request('/api/file?repo=mini&file=src/user.ts');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { repo: string; file: string; source: string };
    expect(body.repo).toBe('mini');
    expect(body.file).toBe('src/user.ts');
    expect(body.source).toContain('export class User');
  });

  it('GET /api/file rejects missing file param with 400', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo', getRepoPath: () => fixtureRoot });
    const res = await app.request('/api/file?repo=mini');
    expect(res.status).toBe(400);
  });

  it('GET /api/file rejects path escaping repo root with 400', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo', getRepoPath: () => fixtureRoot });
    const res = await app.request('/api/file?repo=mini&file=../../../../etc/passwd');
    expect(res.status).toBe(400);
  });

  it('GET /api/file-diff diffs git HEAD against the working tree', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codemap-gitdiff-'));
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    git('add', '.');
    git('commit', '-qm', 'init');
    // Modify the working tree after the commit.
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 2;\n');

    const app = buildApp({
      store: new GraphStore(),
      workspace: 'demo',
      getRepoPath: (name) => (name === 'r' ? root : undefined),
    });
    const res = await app.request('/api/file-diff?repo=r&file=src/a.ts');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hunks: unknown[]; hasBaseline: boolean };
    expect(body.hasBaseline).toBe(true);
    expect(body.hunks.length).toBeGreaterThan(0);
  });

  it('GET /api/file-diff → hasBaseline:false for a non-git directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codemap-nogit-'));
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    const app = buildApp({
      store: new GraphStore(),
      workspace: 'demo',
      getRepoPath: (name) => (name === 'r' ? root : undefined),
    });
    const res = await app.request('/api/file-diff?repo=r&file=src/a.ts');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hunks: unknown[]; hasBaseline: boolean };
    expect(body.hasBaseline).toBe(false);
    expect(body.hunks).toEqual([]);
  });
});
