# codemap M2: File Watcher + Incremental Reindex + WS Push Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save a file in a watched repo and within ~1s the viewer's tree updates (no manual reload). All without restarting the daemon.

**Architecture:** chokidar watcher emits per-repo `{ changed, removed }` batches debounced 200ms. The orchestrator (in main.ts) calls a new `incrementalIndex(repo, changed, removed)` which reads only the affected files, computes a `GraphPatch` (diffing new symbols against `store.getSymbolIdsForFile`), applies the patch to the store, and broadcasts `{ type: 'patch', patch }` over a `ws` server attached to the same Node HTTP server at `/ws`. The viewer opens a WebSocket on mount and applies patches to local state via a reducer.

**Tech Stack:** chokidar 3.x (watcher), ws 8.x (WebSocket server + client). Hono / @hono/node-server unchanged. Viewer uses the browser-native `WebSocket` (no extra dep).

**Spec:** `docs/superpowers/specs/2026-05-12-codemap-design.md`
**Builds on:** M1 (server skeleton) + M3 (web viewer).

**Out of scope (later plans):** Multi-workspace, MCP focus broadcast, reconnect-loss recovery (we only do simple exponential backoff), search box, virtualization, signal-handler cleanup.

---

## File Structure

```
codemap/
├── packages/
│   ├── core/src/
│   │   ├── graph-store.ts                         [modify — add getSymbolIdsForFile]
│   │   └── __tests__/graph-store.test.ts          [modify — add 1 test]
│   ├── server/src/
│   │   ├── watcher.ts                             [new — chokidar wrapper]
│   │   ├── indexer/incremental.ts                 [new — incrementalIndex fn]
│   │   ├── ws.ts                                  [new — WS server + broadcast]
│   │   ├── main.ts                                [modify — wire watcher + ws]
│   │   └── __tests__/
│   │       ├── watcher.test.ts                    [new]
│   │       ├── indexer.incremental.test.ts        [new]
│   │       └── ws.test.ts                         [new]
│   └── viewer/src/
│       ├── ws-client.ts                           [new — useLivePatches hook + reducer]
│       ├── App.tsx                                [modify — adopt useLivePatches]
│       └── api.ts                                 [modify — export GraphPatch type]
```

Why split `incremental.ts` from `indexer/index.ts`: the bootstrap path (M1) reads every file in a repo. The incremental path reads only N changed files and must diff against current store state. The two callers have different shapes, so splitting keeps each function small and single-purpose.

Why a separate `ws.ts`: api.ts is for HTTP routes built from Hono. WS lives on the raw http.Server returned by `@hono/node-server.serve()`. Keeping WS out of api.ts preserves the "buildApp is pure Hono" boundary.

---

### Task 1: Watcher class (debounced batches via chokidar)

**Files:**
- Modify: `packages/server/package.json` — add `chokidar` dep.
- Create: `packages/server/src/watcher.ts`
- Create: `packages/server/src/__tests__/watcher.test.ts`

- [ ] **Step 1: Add chokidar**

Edit `packages/server/package.json` dependencies — add `"chokidar": "^3.6.0"`.

Run:
```bash
pnpm install
```

- [ ] **Step 2: Write the failing test**

Create `packages/server/src/__tests__/watcher.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Watcher } from '../watcher.js';

async function setupRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-watch-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');
  return root;
}

async function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Watcher', () => {
  let watcher: Watcher | null = null;

  afterEach(async () => {
    if (watcher) await watcher.close();
    watcher = null;
  });

  it('emits a changed batch after debounce', async () => {
    const root = await setupRepo();
    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 50, onBatch: (b) => events.push(b) });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(200); // settle initial 'add' events

    events.length = 0;
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 2;');
    await wait(200);

    expect(events.length).toBeGreaterThan(0);
    const last = events[events.length - 1]!;
    expect(last.repo).toBe('r');
    expect(last.changed).toContain('src/a.ts');
    expect(last.removed).toEqual([]);
  });

  it('groups rapid writes into one batch', async () => {
    const root = await setupRepo();
    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 80, onBatch: (b) => events.push(b) });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(200);

    events.length = 0;
    await writeFile(join(root, 'src', 'a.ts'), '1');
    await writeFile(join(root, 'src', 'a.ts'), '2');
    await writeFile(join(root, 'src', 'a.ts'), '3');
    await wait(250);

    // All three writes coalesce into one batch.
    expect(events.length).toBe(1);
    expect(events[0]!.changed).toEqual(['src/a.ts']);
  });

  it('reports unlinks as removed', async () => {
    const root = await setupRepo();
    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 50, onBatch: (b) => events.push(b) });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(200);

    events.length = 0;
    await unlink(join(root, 'src', 'a.ts'));
    await wait(200);

    const removedPaths = events.flatMap((e) => e.removed);
    expect(removedPaths).toContain('src/a.ts');
  });
});
```

- [ ] **Step 3: Run tests to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures (`Failed to resolve import '../watcher.js'`).

- [ ] **Step 4: Implement Watcher**

Create `packages/server/src/watcher.ts`:
```ts
import chokidar, { type FSWatcher } from 'chokidar';
import { relative } from 'node:path';

export interface WatchedRepo {
  name: string;
  path: string;
  lang: 'ts' | 'kotlin';
  include?: string[];
  exclude?: string[];
}

export interface WatchBatch {
  repo: string;
  changed: string[];  // relative paths
  removed: string[];  // relative paths
}

export interface WatcherOptions {
  debounceMs?: number;
  onBatch: (batch: WatchBatch) => void;
}

const DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '**/build/**',
  '**/dist/**',
  '**/.git/**',
];

const LANG_GLOB: Record<'ts' | 'kotlin', RegExp> = {
  ts: /\.tsx?$/,
  kotlin: /\.kt$/,
};

export class Watcher {
  private debounceMs: number;
  private onBatch: (b: WatchBatch) => void;
  private watchers = new Map<string, FSWatcher>();
  private rootByRepo = new Map<string, string>();
  private pending = new Map<string, { changed: Set<string>; removed: Set<string>; timer: NodeJS.Timeout | null }>();

  constructor(opts: WatcherOptions) {
    this.debounceMs = opts.debounceMs ?? 200;
    this.onBatch = opts.onBatch;
  }

  async add(repo: WatchedRepo): Promise<void> {
    const ignored = repo.exclude ?? DEFAULT_EXCLUDE;
    const w = chokidar.watch(repo.path, {
      ignored,
      persistent: true,
      // Bootstrap (M1) already indexed every file. Skip 'add' floods on startup;
      // only react to changes after the watcher is ready.
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 25 },
    });

    const langRe = LANG_GLOB[repo.lang];
    const isCode = (abs: string): boolean => langRe.test(abs);

    const enqueue = (abs: string, kind: 'changed' | 'removed'): void => {
      if (!isCode(abs)) return;
      const rel = relative(repo.path, abs);
      if (rel.startsWith('..')) return;
      let entry = this.pending.get(repo.name);
      if (!entry) {
        entry = { changed: new Set(), removed: new Set(), timer: null };
        this.pending.set(repo.name, entry);
      }
      if (kind === 'changed') {
        entry.changed.add(rel);
        entry.removed.delete(rel);
      } else {
        entry.removed.add(rel);
        entry.changed.delete(rel);
      }
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => this.flush(repo.name), this.debounceMs);
    };

    w.on('add', (p: string) => enqueue(p, 'changed'));
    w.on('change', (p: string) => enqueue(p, 'changed'));
    w.on('unlink', (p: string) => enqueue(p, 'removed'));

    await new Promise<void>((resolve, reject) => {
      w.once('ready', () => resolve());
      w.once('error', (err: unknown) => reject(err instanceof Error ? err : new Error(String(err))));
    });

    this.watchers.set(repo.name, w);
    this.rootByRepo.set(repo.name, repo.path);
  }

  private flush(repoName: string): void {
    const entry = this.pending.get(repoName);
    if (!entry) return;
    this.pending.delete(repoName);
    const batch: WatchBatch = {
      repo: repoName,
      changed: [...entry.changed].sort(),
      removed: [...entry.removed].sort(),
    };
    if (batch.changed.length === 0 && batch.removed.length === 0) return;
    this.onBatch(batch);
  }

  async close(): Promise<void> {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.pending.clear();
    for (const w of this.watchers.values()) {
      await w.close();
    }
    this.watchers.clear();
    this.rootByRepo.clear();
  }
}
```

- [ ] **Step 5: Run tests to confirm pass**

```bash
pnpm test
```
Expected: 21 passed (18 prior + 3 new). If timing is flaky, the test uses real timers because chokidar's filesystem event timing is real — accept some test duration (~2s total).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/watcher.ts packages/server/src/__tests__/watcher.test.ts packages/server/package.json pnpm-lock.yaml
git commit -m "feat(server): chokidar Watcher with debounced batches"
```

---

### Task 2: GraphStore.getSymbolIdsForFile + incrementalIndex

**Files:**
- Modify: `packages/core/src/graph-store.ts`
- Modify: `packages/core/src/__tests__/graph-store.test.ts`
- Create: `packages/server/src/indexer/incremental.ts`
- Create: `packages/server/src/__tests__/indexer.incremental.test.ts`

- [ ] **Step 1: Test for the helper**

Append to `packages/core/src/__tests__/graph-store.test.ts` (inside the existing describe block):
```ts
  it('returns symbol ids for a file via getSymbolIdsForFile', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    expect(store.getSymbolIdsForFile('manage', 'src/user.ts')).toEqual(['s1']);
    expect(store.getSymbolIdsForFile('manage', 'nope.ts')).toEqual([]);
    expect(store.getSymbolIdsForFile('unknown', 'whatever.ts')).toEqual([]);
  });
```

- [ ] **Step 2: Run tests to confirm failure**

```bash
pnpm test
```
Expected: 1 new failure (`getSymbolIdsForFile is not a function`).

- [ ] **Step 3: Implement the helper**

In `packages/core/src/graph-store.ts`, add this method below `getSymbolsByRepo()` (still inside `class GraphStore`):
```ts
  getSymbolIdsForFile(repo: RepoId, file: string): SymbolId[] {
    const key = `${repo}#${file}`;
    const f = this.files.get(key);
    return f ? [...f.symbols] : [];
  }
```

- [ ] **Step 4: Confirm pass**

```bash
pnpm test
```
Expected: 22 passed (21 prior + 1 new).

- [ ] **Step 5: Test for incrementalIndex**

Create `packages/server/src/__tests__/indexer.incremental.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import { indexRepoBootstrap } from '../indexer/index.js';
import { incrementalIndex } from '../indexer/incremental.js';
import type { RepoConfig } from '../config.js';

async function setupRepo(): Promise<{ root: string; repo: RepoConfig }> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-inc-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export class Alpha {}');
  await writeFile(join(root, 'src', 'b.ts'), 'export class Beta {}');
  return { root, repo: { name: 'r', path: root, lang: 'ts' } };
}

describe('incrementalIndex', () => {
  it('upserts a changed file and reports replaced symbols as removed', async () => {
    const { root, repo } = await setupRepo();
    const store = new GraphStore();
    store.applyPatch(await indexRepoBootstrap(repo));

    // Rewrite a.ts: replace Alpha with Gamma.
    await writeFile(join(root, 'src', 'a.ts'), 'export class Gamma {}');

    const patch = await incrementalIndex(repo, store, ['src/a.ts'], []);
    expect(patch.repo).toBe('r');
    expect(patch.addedOrUpdated.files.map((f) => f.path)).toEqual(['src/a.ts']);
    const newNames = patch.addedOrUpdated.symbols.map((s) => s.name);
    expect(newNames).toContain('Gamma');
    const removedIds = patch.removed.symbols;
    // The old Alpha symbol id should be removed.
    expect(removedIds.some((id) => id.includes('class#Alpha@'))).toBe(true);
  });

  it('handles deleted files as removed', async () => {
    const { root, repo } = await setupRepo();
    const store = new GraphStore();
    store.applyPatch(await indexRepoBootstrap(repo));

    const patch = await incrementalIndex(repo, store, [], ['src/b.ts']);
    expect(patch.removed.files).toContain('src/b.ts');
    expect(patch.removed.symbols.some((id) => id.includes('class#Beta@'))).toBe(true);
    expect(patch.addedOrUpdated.files).toEqual([]);
    expect(patch.addedOrUpdated.symbols).toEqual([]);

    // root is intentionally retained — not used after this assertion.
    void root;
  });

  it('skips kotlin repos (M1 deferral)', async () => {
    const repo: RepoConfig = { name: 'k', path: '/tmp/ignored', lang: 'kotlin' };
    const store = new GraphStore();
    const patch = await incrementalIndex(repo, store, ['Foo.kt'], []);
    expect(patch.addedOrUpdated.files).toEqual([]);
    expect(patch.removed.files).toEqual([]);
  });
});
```

- [ ] **Step 6: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures (`Failed to resolve import '../indexer/incremental.js'`).

- [ ] **Step 7: Implement incrementalIndex**

Create `packages/server/src/indexer/incremental.ts`:
```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { indexTypeScript } from './typescript.js';

const EMPTY: GraphPatch = {
  repo: '',
  addedOrUpdated: { files: [], symbols: [] },
  removed: { files: [], symbols: [] },
};

export async function incrementalIndex(
  repo: RepoConfig,
  store: GraphStore,
  changed: readonly string[],
  removed: readonly string[],
): Promise<GraphPatch> {
  if (repo.lang !== 'ts') {
    return { ...EMPTY, repo: repo.name };
  }

  const addedFiles: FileNode[] = [];
  const addedSymbols: CodeSymbol[] = [];
  const removedSymbolIds: string[] = [];

  for (const rel of changed) {
    const abs = join(repo.path, rel);
    let source: string;
    try {
      source = await readFile(abs, 'utf8');
    } catch {
      // File became unreadable between event and read — treat as removed.
      const oldIds = store.getSymbolIdsForFile(repo.name, rel);
      if (oldIds.length > 0) removedSymbolIds.push(...oldIds);
      continue;
    }
    const newSymbols = indexTypeScript(repo.name, rel, source);
    const newIds = new Set(newSymbols.map((s) => s.id));
    const oldIds = store.getSymbolIdsForFile(repo.name, rel);
    for (const id of oldIds) {
      if (!newIds.has(id)) removedSymbolIds.push(id);
    }
    addedFiles.push({ repo: repo.name, path: rel, symbols: newSymbols.map((s) => s.id) });
    addedSymbols.push(...newSymbols);
  }

  const removedFiles: string[] = [];
  for (const rel of removed) {
    const oldIds = store.getSymbolIdsForFile(repo.name, rel);
    removedSymbolIds.push(...oldIds);
    removedFiles.push(rel);
  }

  return {
    repo: repo.name,
    addedOrUpdated: { files: addedFiles, symbols: addedSymbols },
    removed: { files: removedFiles, symbols: removedSymbolIds },
  };
}
```

- [ ] **Step 8: Confirm pass**

```bash
pnpm test
```
Expected: 25 passed (22 prior + 3 new).

- [ ] **Step 9: Commit**

```bash
git add packages/core/src/graph-store.ts packages/core/src/__tests__/graph-store.test.ts \
  packages/server/src/indexer/incremental.ts packages/server/src/__tests__/indexer.incremental.test.ts
git commit -m "feat(server): incrementalIndex computing diff GraphPatch"
```

---

### Task 3: WS server + broadcast helper

**Files:**
- Modify: `packages/server/package.json` — add `ws` + `@types/ws`.
- Create: `packages/server/src/ws.ts`
- Create: `packages/server/src/__tests__/ws.test.ts`

- [ ] **Step 1: Add deps**

Edit `packages/server/package.json`:
- dependencies: add `"ws": "^8.18.0"`.
- devDependencies: add `"@types/ws": "^8.5.10"`.

Run `pnpm install`.

- [ ] **Step 2: Write the failing test**

Create `packages/server/src/__tests__/ws.test.ts`:
```ts
import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import WebSocket from 'ws';
import { createBroadcaster } from '../ws.js';

async function startHttp(): Promise<{ server: Server; port: number }> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (typeof addr !== 'object' || addr === null) throw new Error('no address');
  return { server, port: addr.port };
}

describe('createBroadcaster', () => {
  let cleanup: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const fn of cleanup) await fn();
    cleanup = [];
  });

  it('broadcasts a message to a connected client', async () => {
    const { server, port } = await startHttp();
    const bcast = createBroadcaster();
    bcast.attachTo(server, '/ws');
    cleanup.push(() => new Promise<void>((r) => server.close(() => r())));
    cleanup.push(() => bcast.close());

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    const received = new Promise<unknown>((resolve) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
    });

    bcast.broadcast({ type: 'patch', payload: { hello: 'world' } });
    const msg = await received;
    expect(msg).toEqual({ type: 'patch', payload: { hello: 'world' } });
    ws.close();
  });

  it('drops disconnected clients silently', async () => {
    const { server, port } = await startHttp();
    const bcast = createBroadcaster();
    bcast.attachTo(server, '/ws');
    cleanup.push(() => new Promise<void>((r) => server.close(() => r())));
    cleanup.push(() => bcast.close());

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    ws.close();
    await new Promise<void>((resolve) => ws.once('close', () => resolve()));

    // After close, broadcast must not throw.
    expect(() => bcast.broadcast({ type: 'patch', payload: {} })).not.toThrow();
  });
});
```

- [ ] **Step 3: Run to confirm failure**

```bash
pnpm test
```
Expected: 2 new failures (`Failed to resolve import '../ws.js'`).

- [ ] **Step 4: Implement `ws.ts`**

Create `packages/server/src/ws.ts`:
```ts
import { WebSocketServer, type WebSocket } from 'ws';
import type { Server } from 'node:http';

export interface Broadcaster {
  attachTo(server: Server, path: string): void;
  broadcast(message: unknown): void;
  close(): Promise<void>;
}

export function createBroadcaster(): Broadcaster {
  const clients = new Set<WebSocket>();
  let wss: WebSocketServer | null = null;

  function attachTo(server: Server, path: string): void {
    wss = new WebSocketServer({ server, path });
    wss.on('connection', (ws) => {
      clients.add(ws);
      ws.once('close', () => clients.delete(ws));
      ws.on('error', () => clients.delete(ws));
    });
  }

  function broadcast(message: unknown): void {
    const data = JSON.stringify(message);
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(data);
        } catch {
          clients.delete(ws);
        }
      }
    }
  }

  async function close(): Promise<void> {
    for (const ws of clients) {
      try { ws.close(); } catch { /* ignore */ }
    }
    clients.clear();
    if (wss) {
      await new Promise<void>((resolve) => wss!.close(() => resolve()));
      wss = null;
    }
  }

  return { attachTo, broadcast, close };
}
```

- [ ] **Step 5: Confirm pass**

```bash
pnpm test
```
Expected: 27 passed (25 prior + 2 new).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/ws.ts packages/server/src/__tests__/ws.test.ts packages/server/package.json pnpm-lock.yaml
git commit -m "feat(server): WebSocket broadcaster at /ws"
```

---

### Task 4: Wire watcher + incremental + broadcaster in main.ts

**Files:**
- Modify: `packages/server/src/main.ts`

- [ ] **Step 1: Capture the http.Server returned by `serve()`**

The current main.ts calls `serve({ fetch, port, hostname }, callback)`. `@hono/node-server`'s `serve` returns the underlying `http.Server` synchronously. We assign it.

Open `packages/server/src/main.ts`. Replace the contents with:
```ts
#!/usr/bin/env node
import { serve } from '@hono/node-server';
import pino from 'pino';
import { GraphStore } from '@codemap/core';
import { loadConfig } from './config.js';
import { indexRepoBootstrap } from './indexer/index.js';
import { incrementalIndex } from './indexer/incremental.js';
import { buildApp } from './api.js';
import { Watcher } from './watcher.js';
import { createBroadcaster } from './ws.js';

const log = pino({ level: process.env.CODEMAP_LOG_LEVEL ?? 'info' });

function parseArgs(argv: string[]): { workspace: string; port?: number } {
  const out: { workspace?: string; port?: number } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--port') out.port = Number(argv[++i]);
  }
  if (!out.workspace) {
    console.error('usage: codemap-server --workspace <path-to-codemap.config.json> [--port N]');
    process.exit(2);
  }
  return out as { workspace: string; port?: number };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = await loadConfig(args.workspace);
  const port = args.port ?? config.port;

  const store = new GraphStore();
  for (const repo of config.repos) {
    const t0 = Date.now();
    const patch = await indexRepoBootstrap(repo);
    store.applyPatch(patch);
    log.info({
      repo: repo.name,
      files: patch.addedOrUpdated.files.length,
      symbols: patch.addedOrUpdated.symbols.length,
      ms: Date.now() - t0,
    }, 'indexed repo');
  }

  const app = buildApp({ store, workspace: config.workspace });
  const broadcaster = createBroadcaster();

  const watcher = new Watcher({
    debounceMs: 200,
    onBatch: async (batch) => {
      const repo = config.repos.find((r) => r.name === batch.repo);
      if (!repo) return;
      try {
        const patch = await incrementalIndex(repo, store, batch.changed, batch.removed);
        store.applyPatch(patch);
        broadcaster.broadcast({ type: 'patch', patch });
        log.info({
          repo: batch.repo,
          changed: batch.changed.length,
          removed: batch.removed.length,
          addedSymbols: patch.addedOrUpdated.symbols.length,
          removedSymbols: patch.removed.symbols.length,
        }, 'incremental patch');
      } catch (err) {
        log.error({ err, repo: batch.repo }, 'incremental index failed');
      }
    },
  });
  for (const repo of config.repos) {
    await watcher.add({ name: repo.name, path: repo.path, lang: repo.lang, exclude: repo.exclude });
  }

  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    log.info({ port: info.port }, 'ready');
    console.log('ready');
  });
  broadcaster.attachTo(server, '/ws');
}

main().catch((err) => {
  log.error({ err }, 'fatal');
  process.exit(1);
});
```

Key changes from M1's main.ts:
- imports Watcher + createBroadcaster + incrementalIndex
- creates broadcaster after buildApp
- creates Watcher with onBatch that calls incrementalIndex → applyPatch → broadcast
- captures `server` from `serve()` (the http.Server) and calls `broadcaster.attachTo(server, '/ws')`

- [ ] **Step 2: Typecheck + tests**

```bash
pnpm typecheck
pnpm test
```
Expected: typecheck clean, 27 passed.

- [ ] **Step 3: Manual smoke**

```bash
pkill -f "tsx src/main.ts" 2>/dev/null; sleep 1
# Reuse demo workspace from M3
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json" &
SERVER_PID=$!
sleep 2

# Verify WS handshake using websocat OR the bundled `wscat`. If neither is
# installed, use the inline Node one-liner below.
node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:7878/ws');
ws.on('open', () => console.log('WS connected'));
ws.on('message', (d) => { console.log('WS msg:', d.toString().slice(0,120)); process.exit(0); });
setTimeout(() => { console.log('no message in 4s — timing out'); process.exit(0); }, 4000);
" &
WS_PID=$!

# Trigger a change: bump line at the end of the fixture
sleep 1
echo '// trigger' >> fixtures/mini-ts/src/user.ts
sleep 2

# Revert the change so the fixture stays clean
sed -i '' -e '/^\/\/ trigger$/d' fixtures/mini-ts/src/user.ts || true

wait $WS_PID 2>/dev/null
kill $SERVER_PID 2>/dev/null
wait 2>/dev/null
```

Expected stdout: `WS connected` AND `WS msg: {"type":"patch",...}`.

- [ ] **Step 4: Commit**

```bash
git add packages/server/src/main.ts
git commit -m "feat(server): wire watcher → incremental → broadcaster"
```

---

### Task 5: Viewer WS client + patch reducer

**Files:**
- Modify: `packages/viewer/src/api.ts` — add `GraphPatch` type.
- Create: `packages/viewer/src/ws-client.ts`
- Modify: `packages/viewer/src/App.tsx` — adopt live patches.

- [ ] **Step 1: Extend `api.ts` with the patch type**

In `packages/viewer/src/api.ts`, add the `GraphPatch` interface AFTER the existing `SymbolsResponse`:
```ts
export interface GraphPatch {
  repo: string;
  addedOrUpdated: {
    files: FileNode[];
    symbols: CodeSymbol[];
  };
  removed: {
    files: string[];
    symbols: string[];
  };
}
```

(Re-declared locally to mirror the server-side type — see Task 4 note in M3 plan about why we duplicate.)

- [ ] **Step 2: Create `ws-client.ts`**

Create `packages/viewer/src/ws-client.ts`:
```ts
import { useEffect, useRef } from 'react';
import type { GraphPatch } from './api.js';

export interface LiveMessage {
  type: 'patch';
  patch: GraphPatch;
}

function isLiveMessage(x: unknown): x is LiveMessage {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  return r.type === 'patch' && typeof r.patch === 'object' && r.patch !== null;
}

export function useLivePatches(onPatch: (patch: GraphPatch) => void): void {
  const onPatchRef = useRef(onPatch);
  onPatchRef.current = onPatch;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let backoffMs = 500;

    function connect(): void {
      if (closed) return;
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      ws = new WebSocket(url);
      ws.onopen = () => {
        backoffMs = 500;
      };
      ws.onmessage = (ev) => {
        try {
          const parsed: unknown = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
          if (isLiveMessage(parsed)) onPatchRef.current(parsed.patch);
        } catch {
          // ignore malformed message
        }
      };
      ws.onclose = () => {
        if (closed) return;
        const next = Math.min(backoffMs, 10000);
        backoffMs = Math.min(backoffMs * 2, 10000);
        setTimeout(connect, next);
      };
      ws.onerror = () => {
        // close handler will run; nothing to do here.
      };
    }

    connect();

    return () => {
      closed = true;
      if (ws) ws.close();
    };
  }, []);
}
```

- [ ] **Step 3: Update `App.tsx` to apply patches**

Replace `packages/viewer/src/App.tsx` with:
```tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import type { CodeSymbol, FileNode, GraphPatch } from './api.js';
import { Tree } from './components/Tree.js';
import { Detail } from './components/Detail.js';
import { useLivePatches } from './ws-client.js';

const DEFAULT_REPO = new URLSearchParams(window.location.search).get('repo') ?? 'mini';

export function App() {
  const [repo] = useState<string>(DEFAULT_REPO);
  const [files, setFiles] = useState<FileNode[] | null>(null);
  const [symbols, setSymbols] = useState<Map<string, CodeSymbol> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setFiles(null);
    setSymbols(null);
    Promise.all([api.tree(repo), api.symbols(repo)])
      .then(([t, s]) => {
        if (cancelled) return;
        setFiles(t.files);
        const m = new Map<string, CodeSymbol>();
        for (const sym of s.symbols) m.set(sym.id, sym);
        setSymbols(m);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const onPatch = useCallback((patch: GraphPatch) => {
    if (patch.repo !== repo) return;
    setFiles((prev) => {
      if (!prev) return prev;
      const byPath = new Map<string, FileNode>();
      for (const f of prev) byPath.set(f.path, f);
      for (const path of patch.removed.files) byPath.delete(path);
      for (const f of patch.addedOrUpdated.files) byPath.set(f.path, f);
      return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    });
    setSymbols((prev) => {
      if (!prev) return prev;
      const next = new Map(prev);
      for (const id of patch.removed.symbols) next.delete(id);
      for (const sym of patch.addedOrUpdated.symbols) next.set(sym.id, sym);
      return next;
    });
  }, [repo]);

  useLivePatches(onPatch);

  const symbolsById = useMemo(() => symbols ?? new Map<string, CodeSymbol>(), [symbols]);
  const selected = selectedId ? (symbolsById.get(selectedId) ?? null) : null;

  return (
    <div className="layout">
      <header className="header">
        <strong>codemap</strong>
        <span className="muted"> · repo: {repo}</span>
      </header>
      <main className="main">
        <aside className="pane pane-tree">
          {error && <div className="error">{error}</div>}
          {!error && !files && <div className="muted">로딩 중…</div>}
          {!error && files && (
            <Tree
              repo={repo}
              files={files}
              symbolsById={symbolsById}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}
        </aside>
        <section className="pane pane-detail">
          <Detail symbol={selected} />
        </section>
      </main>
    </div>
  );
}
```

Key changes from M3's App.tsx:
- `symbols` state is `Map<string, CodeSymbol>` instead of array (so patch upserts are O(1))
- `useLivePatches(onPatch)` hook installed
- `onPatch` callback filters by repo and applies adds/removes to both files and symbols maps

- [ ] **Step 4: Build viewer**

```bash
pnpm --filter @codemap/viewer build
```
Expected: build succeeds. `packages/viewer/dist/index.html` regenerated; asset filenames likely change (different content hash).

- [ ] **Step 5: Run all tests**

```bash
pnpm test
pnpm typecheck
```
Expected: 27 passed, typecheck clean.

- [ ] **Step 6: Commit (including regenerated dist)**

```bash
git add packages/viewer/src packages/viewer/dist
git commit -m "feat(viewer): live patches via WebSocket"
```

---

### Task 6: README update + final smoke

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace `README.md` content**

Write the file with the content below (outer 4-backtick fence is for this prompt only — write only the inner markdown):

`````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M2 (Live Watcher)** 단계입니다.

## 요구사항

- Node 20+
- pnpm 9+ (`corepack enable` 후 사용 권장)

## 설치 / 빌드

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm --filter @codemap/viewer build
```

## 서버 실행 + 뷰어 열기

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json"
```

브라우저에서:
- `http://127.0.0.1:7878/viewer/?repo=mini` — 트리 + 디테일 패널 (파일 변경 시 자동 갱신)
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 ID JSON
- `http://127.0.0.1:7878/api/symbols?repo=mini` — 심볼 상세 JSON
- `ws://127.0.0.1:7878/ws` — 변경 이벤트 스트림 `{ type: 'patch', patch }`

## 다른 레포 가리키기

```bash
cat > .codemap/<workspace>.json <<EOF
{
  "workspace": "<name>",
  "port": 7878,
  "repos": [
    { "name": "<repo>", "path": "/abs/path/to/repo", "lang": "ts" }
  ]
}
EOF

pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/<workspace>.json"
# 브라우저: http://127.0.0.1:7878/viewer/?repo=<repo>
```

## 뷰어 개발 모드 (Vite dev server)

서버를 띄운 채로 다른 터미널에서:
```bash
pnpm --filter @codemap/viewer dev
```

브라우저: `http://localhost:5173/viewer/`. Vite가 `/api/*`와 `/ws`를 `127.0.0.1:7878`로 프록시합니다(`vite.config.ts` 참고).

## 다음 단계

- M4 CLI (`codemap` 바이너리)
- M5 MCP server
- M6 Cross-repo linker
- M7 배포/문서

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
`````

- [ ] **Step 2: Update Vite proxy for /ws**

Modify `packages/viewer/vite.config.ts` to proxy `/ws` (WebSocket) too:
```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/viewer/',
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:7878',
      '/ws': { target: 'ws://127.0.0.1:7878', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
```

- [ ] **Step 3: Commit README + vite config**

```bash
git add README.md packages/viewer/vite.config.ts
git commit -m "docs: README updated for M2 live watcher + viewer ws proxy"
```

- [ ] **Step 4: Final verification — full test + typecheck + viewer build + smoke loop**

```bash
pkill -f "tsx src/main.ts" 2>/dev/null; sleep 1
pnpm test
pnpm typecheck
pnpm --filter @codemap/viewer build
```
Expected: 27 passed, typecheck clean, viewer build succeeds.

If the rebuilt viewer dist differs from the committed dist (content hash changed), commit it:
```bash
git status --short
git add packages/viewer/dist
git commit -m "chore(viewer): rebuild dist after M2 changes"
```

- [ ] **Step 5: Final smoke (file-change end-to-end)**

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json" &
SERVER_PID=$!
sleep 2

# 1) HTTP endpoints still alive
curl -fs http://127.0.0.1:7878/healthz | grep -q '"status":"ok"' || { echo FAIL_HEALTH; kill $SERVER_PID; exit 1; }
curl -fs 'http://127.0.0.1:7878/api/tree?repo=mini' | grep -q '"path":"src/user.ts"' || { echo FAIL_TREE; kill $SERVER_PID; exit 1; }

# 2) WS receives a patch when fixture is touched
RESULT=$(node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:7878/ws');
let opened = false;
ws.on('open', () => { opened = true; });
ws.on('message', (d) => { console.log(d.toString()); process.exit(0); });
setTimeout(() => { console.log(opened ? 'NO_MESSAGE' : 'NO_OPEN'); process.exit(1); }, 5000);
" &
sleep 1
echo '// trigger' >> fixtures/mini-ts/src/user.ts
sleep 3
sed -i '' -e '/^\/\/ trigger$/d' fixtures/mini-ts/src/user.ts || true
wait
)
echo "$RESULT" | grep -q '"type":"patch"' || { echo FAIL_WS; kill $SERVER_PID; exit 1; }

kill $SERVER_PID
wait 2>/dev/null
echo "smoke OK"
```

Expected: `smoke OK`.

If any FAIL_X line appears, report DONE_WITH_CONCERNS.

---

## Done When

- 27 tests passing across core + server (added: 1 helper, 3 incremental, 3 watcher, 2 ws).
- `pnpm typecheck` clean.
- Live WS smoke: a file write in the fixture produces a `{"type":"patch", ...}` message within 1s.
- Browser at `http://127.0.0.1:7878/viewer/?repo=mini` shows the tree, and editing `fixtures/mini-ts/src/user.ts` in another window causes the tree/detail to update without manual reload.
- All commits on `feat/m1-server-skeleton`.
