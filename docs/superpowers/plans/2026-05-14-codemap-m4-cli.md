# codemap M4: CLI (`codemap` Binary) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a terminal, `codemap status` reports daemon health, `codemap ls` lists symbols (fzf-pipeable), and `codemap goto X` prints matching `repo/file:line` lines AND pushes a focus event over WS so an open viewer auto-jumps to the symbol.

**Architecture:** New `@codemap/cli` workspace package (TS, no transpile-time deps beyond Node 20's native fetch). Talks to the existing daemon over `http://127.0.0.1:7878` (port override via `--port` or `CODEMAP_PORT`). One subcommand per file; pure handlers `(client, args) => CommandResult` so they're unit-testable with a mocked client. The CLI does NOT auto-spawn the daemon — if it's down, print "no daemon" and exit. A new server endpoint `POST /api/focus` performs the symbol search and broadcasts `{ type: 'focus', candidates }` over WS so the viewer can react.

**Tech Stack:** Node 20 native `fetch`, no extra deps for the CLI package. Reuses Hono on the server side and the existing `ws` broadcaster. Viewer's `useLivePatches` hook gains an `onFocus` callback.

**Spec:** `docs/superpowers/specs/2026-05-12-codemap-design.md`
**Builds on:** M1 (server) + M2 (watcher + WS) + M3 (viewer).

**Out of scope (later plans):** `codemap refs` (needs reference data we don't index yet — punted to M5/MCP), `codemap serve` subcommand (today users run the server package's main.ts directly; binary wrapping is M7's job), auto-spawn daemon on CLI invocation, fuzzy ranking (we do plain substring match).

---

## File Structure

```
codemap/
├── packages/
│   ├── core/src/
│   │   ├── graph-store.ts                       [modify — add findByName]
│   │   └── __tests__/graph-store.test.ts        [modify — add 1 test]
│   ├── server/src/
│   │   ├── api.ts                               [modify — POST /api/focus + Broadcaster injection]
│   │   ├── main.ts                              [modify — pass broadcaster into buildApp]
│   │   └── __tests__/api.test.ts                [modify — add 3 focus tests]
│   ├── viewer/src/
│   │   ├── api.ts                               [modify — add FocusMessage type]
│   │   ├── ws-client.ts                         [modify — extend hook with onFocus]
│   │   └── App.tsx                              [modify — accept focus → setSelectedId]
│   └── cli/                                     [new]
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── cli.ts                           # entry + arg parsing + dispatch
│           ├── client.ts                        # fetch wrappers
│           ├── commands/
│           │   ├── status.ts
│           │   ├── ls.ts
│           │   └── goto.ts
│           └── __tests__/
│               ├── client.test.ts
│               ├── status.test.ts
│               ├── ls.test.ts
│               └── goto.test.ts
└── packages/tsconfig.json                        [modify — add cli to references]
```

Why one file per subcommand: each subcommand has its own args, output format, and exit codes — colocating reduces accidental coupling and keeps each file small.

Why a separate `client.ts`: the subcommand handlers are pure (don't import `fetch` directly). Tests inject a mock client. Makes unit tests deterministic without spinning a real server.

---

### Task 1: Scaffold `@codemap/cli`

**Files:**
- Create: `packages/cli/package.json`
- Create: `packages/cli/tsconfig.json`
- Modify: `packages/tsconfig.json`

- [ ] **Step 1: Create `packages/cli/package.json`**

```json
{
  "name": "@codemap/cli",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/cli.ts",
  "bin": {
    "codemap": "./src/cli.ts"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "dev": "tsx src/cli.ts"
  },
  "dependencies": {},
  "devDependencies": {
    "tsx": "^4.19.0",
    "@types/node": "^20.14.0"
  }
}
```

The `bin` points at `src/cli.ts` (run with tsx). M7 will compile to dist and update the bin to `./dist/cli.js`. For now `pnpm --filter @codemap/cli exec tsx src/cli.ts ...` is how we invoke it.

- [ ] **Step 2: Create `packages/cli/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 3: Add cli to solution references**

Edit `packages/tsconfig.json` to:
```json
{
  "files": [],
  "references": [
    { "path": "core" },
    { "path": "server" },
    { "path": "viewer" },
    { "path": "cli" }
  ]
}
```

- [ ] **Step 4: Install**

```bash
pnpm install
```

Expected: workspace recognizes `@codemap/cli`, no errors. Note: `pnpm typecheck` will fail until at least one `.ts` file exists in `src/` — that comes in the next task. Don't run typecheck yet.

- [ ] **Step 5: Commit**

```bash
git add packages/cli packages/tsconfig.json pnpm-lock.yaml
git commit -m "chore(cli): scaffold @codemap/cli workspace package"
```

---

### Task 2: HTTP client (`client.ts`)

**Files:**
- Create: `packages/cli/src/client.ts`
- Create: `packages/cli/src/__tests__/client.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/cli/src/__tests__/client.test.ts`:
```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createClient } from '../client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init))));
}

describe('createClient', () => {
  it('GETs /healthz and parses ok response', async () => {
    mockFetch((url) => {
      expect(url).toBe('http://127.0.0.1:7878/healthz');
      return new Response(JSON.stringify({ status: 'ok', workspace: 'demo', uptimeMs: 1, repos: ['r'] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    const c = createClient({ baseUrl: 'http://127.0.0.1:7878' });
    const h = await c.health();
    expect(h.status).toBe('ok');
    expect(h.repos).toEqual(['r']);
  });

  it('GETs /api/symbols?repo=NAME', async () => {
    mockFetch((url) => {
      expect(url).toBe('http://127.0.0.1:7878/api/symbols?repo=manage');
      return new Response(JSON.stringify({ repo: 'manage', symbols: [] }), { status: 200 });
    });
    const c = createClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.symbols('manage');
    expect(r.repo).toBe('manage');
  });

  it('POSTs /api/focus with json body', async () => {
    let captured: { url: string; init?: RequestInit } | null = null;
    mockFetch((url, init) => {
      captured = { url, init };
      return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    });
    const c = createClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.focus('User');
    expect(r.candidates).toEqual([]);
    expect(captured!.url).toBe('http://127.0.0.1:7878/api/focus');
    expect(captured!.init?.method).toBe('POST');
    expect(JSON.parse(String(captured!.init?.body))).toEqual({ query: 'User' });
    expect(String(captured!.init?.headers && (captured!.init.headers as Record<string,string>)['content-type'])).toContain('json');
  });

  it('throws ClientError when daemon is unreachable', async () => {
    mockFetch(() => { throw new TypeError('fetch failed'); });
    const c = createClient({ baseUrl: 'http://127.0.0.1:9999' });
    await expect(c.health()).rejects.toThrow(/codemap daemon/);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 4 new failures (`Failed to resolve import '../client.js'`).

- [ ] **Step 3: Implement `client.ts`**

Create `packages/cli/src/client.ts`:
```ts
export interface CodeSymbol {
  id: string;
  repo: string;
  name: string;
  kind: 'class' | 'function' | 'method' | 'interface' | 'enum';
  file: string;
  line: number;
  endLine: number;
}

export interface FileNode {
  repo: string;
  path: string;
  symbols: string[];
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  workspace: string;
  uptimeMs: number;
  repos: string[];
}

export interface TreeResponse {
  repo: string;
  files: FileNode[];
}

export interface SymbolsResponse {
  repo: string;
  symbols: CodeSymbol[];
}

export interface FocusResponse {
  query: string;
  candidates: CodeSymbol[];
}

export class ClientError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'ClientError';
  }
}

export interface Client {
  health(): Promise<HealthResponse>;
  tree(repo: string): Promise<TreeResponse>;
  symbols(repo: string): Promise<SymbolsResponse>;
  focus(query: string): Promise<FocusResponse>;
}

export interface ClientOptions {
  baseUrl: string;
}

async function getJson<T>(baseUrl: string, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`);
  } catch (err) {
    throw new ClientError(`could not reach codemap daemon at ${baseUrl} (${(err as Error).message ?? err})`, err);
  }
  if (!res.ok) {
    throw new ClientError(`${baseUrl}${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function postJson<T>(baseUrl: string, path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new ClientError(`could not reach codemap daemon at ${baseUrl} (${(err as Error).message ?? err})`, err);
  }
  if (!res.ok) {
    throw new ClientError(`${baseUrl}${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export function createClient(opts: ClientOptions): Client {
  return {
    health: () => getJson(opts.baseUrl, '/healthz'),
    tree: (repo) => getJson(opts.baseUrl, `/api/tree?repo=${encodeURIComponent(repo)}`),
    symbols: (repo) => getJson(opts.baseUrl, `/api/symbols?repo=${encodeURIComponent(repo)}`),
    focus: (query) => postJson(opts.baseUrl, '/api/focus', { query }),
  };
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: 31 passed (27 prior + 4 new).

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/client.ts packages/cli/src/__tests__/client.test.ts
git commit -m "feat(cli): HTTP client + ClientError"
```

---

### Task 3: `status` command

**Files:**
- Create: `packages/cli/src/commands/status.ts`
- Create: `packages/cli/src/__tests__/status.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/cli/src/__tests__/status.test.ts`:
```ts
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
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures (`Failed to resolve import '../commands/status.js'`).

- [ ] **Step 3: Implement `status.ts`**

Create `packages/cli/src/commands/status.ts`:
```ts
import type { Client } from '../client.js';
import { ClientError } from '../client.js';

export interface CommandResult {
  stdout: string;
  stderr?: string;
  code: number;
}

export async function statusCommand(client: Client, args: readonly string[]): Promise<CommandResult> {
  const json = args.includes('--json');
  try {
    const health = await client.health();
    if (json) {
      return { stdout: JSON.stringify(health), code: 0 };
    }
    const uptimeSec = Math.floor(health.uptimeMs / 1000);
    const line = `${health.status} · workspace=${health.workspace} · repos=${health.repos.length} · uptime=${uptimeSec}s`;
    return { stdout: line, code: 0 };
  } catch (err) {
    const msg = err instanceof ClientError ? err.message : String(err);
    return { stdout: '', stderr: msg, code: 2 };
  }
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: 34 passed (31 + 3).

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/commands/status.ts packages/cli/src/__tests__/status.test.ts
git commit -m "feat(cli): status command"
```

---

### Task 4: `ls` command

**Files:**
- Create: `packages/cli/src/commands/ls.ts`
- Create: `packages/cli/src/__tests__/ls.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/cli/src/__tests__/ls.test.ts`:
```ts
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
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 5 new failures.

- [ ] **Step 3: Implement `ls.ts`**

Create `packages/cli/src/commands/ls.ts`:
```ts
import type { Client, CodeSymbol } from '../client.js';
import type { CommandResult } from './status.js';
import { ClientError } from '../client.js';

const VALID_KINDS = new Set<CodeSymbol['kind']>(['class', 'function', 'method', 'interface', 'enum']);

function getFlag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return args[i + 1];
}

export async function lsCommand(client: Client, args: readonly string[]): Promise<CommandResult> {
  const kind = getFlag(args, '--kind');
  if (kind !== undefined && !VALID_KINDS.has(kind as CodeSymbol['kind'])) {
    return { stdout: '', stderr: `invalid --kind value: ${kind} (expected one of ${[...VALID_KINDS].join(', ')})`, code: 2 };
  }

  try {
    const health = await client.health();
    const repoArg = getFlag(args, '--repo');
    let repos: string[];
    if (repoArg) {
      repos = [repoArg];
    } else if (health.repos.length === 1) {
      repos = health.repos;
    } else if (health.repos.length === 0) {
      return { stdout: '', stderr: 'no repos in workspace', code: 2 };
    } else {
      return { stdout: '', stderr: `workspace has ${health.repos.length} repos — pass --repo NAME`, code: 2 };
    }

    const lines: string[] = [];
    for (const repo of repos) {
      const resp = await client.symbols(repo);
      for (const s of resp.symbols) {
        if (kind && s.kind !== kind) continue;
        lines.push(`${s.kind}\t${s.name}\t${s.repo}/${s.file}:${s.line}`);
      }
    }
    return { stdout: lines.join('\n'), code: 0 };
  } catch (err) {
    const msg = err instanceof ClientError ? err.message : String(err);
    return { stdout: '', stderr: msg, code: 2 };
  }
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: 39 passed (34 + 5).

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/commands/ls.ts packages/cli/src/__tests__/ls.test.ts
git commit -m "feat(cli): ls command with --repo and --kind filters"
```

---

### Task 5: Server `POST /api/focus` endpoint + broadcaster injection

**Files:**
- Modify: `packages/core/src/graph-store.ts` — add `findByName`
- Modify: `packages/core/src/__tests__/graph-store.test.ts` — add 1 test
- Modify: `packages/server/src/api.ts` — accept broadcaster, add route
- Modify: `packages/server/src/main.ts` — pass broadcaster into buildApp
- Modify: `packages/server/src/__tests__/api.test.ts` — add 3 focus tests

- [ ] **Step 1: Test + implement `GraphStore.findByName`**

Append to `packages/core/src/__tests__/graph-store.test.ts` (inside existing describe):
```ts
  it('findByName matches case-insensitive substring across repos', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    store.applyPatch({
      repo: 'mvn',
      addedOrUpdated: {
        files: [{ repo: 'mvn', path: 'src/order.ts', symbols: ['s2'] }],
        symbols: [{ id: 's2', repo: 'mvn', name: 'OrderUser', kind: 'class', file: 'src/order.ts', line: 1, endLine: 2 }],
      },
      removed: { files: [], symbols: [] },
    });
    const found = store.findByName('user', 10);
    expect(found.map((s) => s.name).sort()).toEqual(['OrderUser', 'User']);
    expect(store.findByName('nope', 10)).toEqual([]);
    // limit caps results
    const limited = store.findByName('user', 1);
    expect(limited.length).toBe(1);
  });
```

Then run `pnpm test` — expect failure (`findByName is not a function`).

In `packages/core/src/graph-store.ts`, add after `getSymbolIdsForFile`:
```ts
  findByName(query: string, limit = 50): CodeSymbol[] {
    if (query.length === 0) return [];
    const needle = query.toLowerCase();
    const out: CodeSymbol[] = [];
    for (const sym of this.symbols.values()) {
      if (sym.name.toLowerCase().includes(needle)) {
        out.push(sym);
        if (out.length >= limit) break;
      }
    }
    return out;
  }
```

Run `pnpm test` — expect 28 passed (27 + 1 — Task 4 added the cli helper count cumulatively; do not assume cli tests carry over here since this task touches core only and api.test will add 3 in a later step).

Actually, count carefully: after Task 4 ended at 39 passed (4 client + 3 status + 5 ls). With this single core test added, total = 40.

Expected: **40 passed**.

- [ ] **Step 2: Add focus tests to api.test.ts**

Append to `packages/server/src/__tests__/api.test.ts` (inside describe):
```ts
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
```

The existing 5 api tests don't pass `broadcast`, so the AppDeps signature must keep `broadcast` optional and the existing routes must work without it.

- [ ] **Step 3: Update `api.ts`**

Open `packages/server/src/api.ts`. Modify `AppDeps` and add the route. The full file should now read:

```ts
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { GraphStore } from '@codemap/core';

export interface AppDeps {
  store: GraphStore;
  workspace: string;
  broadcast?: (message: unknown) => void;
}

export function buildApp(deps: AppDeps) {
  const app = new Hono();
  const startedAt = Date.now();

  app.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      workspace: deps.workspace,
      uptimeMs: Date.now() - startedAt,
      repos: deps.store.getAllRepos(),
    });
  });

  app.get('/api/tree', (c) => {
    const repo = c.req.query('repo');
    if (!repo) return c.json({ error: 'missing query param: repo' }, 400);
    const files = deps.store.getTree(repo);
    return c.json({ repo, files });
  });

  app.get('/api/symbols', (c) => {
    const repo = c.req.query('repo');
    if (!repo) return c.json({ error: 'missing query param: repo' }, 400);
    const symbols = deps.store.getSymbolsByRepo(repo);
    return c.json({ repo, symbols });
  });

  app.post('/api/focus', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid json body' }, 400);
    }
    const query = (body as { query?: unknown }).query;
    if (typeof query !== 'string' || query.length === 0) {
      return c.json({ error: 'missing or empty body field: query' }, 400);
    }
    const candidates = deps.store.findByName(query, 50);
    if (candidates.length > 0 && deps.broadcast) {
      deps.broadcast({ type: 'focus', candidates });
    }
    return c.json({ query, candidates });
  });

  app.get('/viewer', (c) => c.redirect('/viewer/'));
  const here = dirname(fileURLToPath(import.meta.url));
  const viewerRoot = resolve(here, '..', '..', 'viewer', 'dist');
  app.use(
    '/viewer/*',
    serveStatic({ root: viewerRoot, rewriteRequestPath: (p) => p.replace(/^\/viewer/, '') }),
  );

  return app;
}
```

Run `pnpm test` — expect the 3 new focus tests to pass. Total: **43 passed** (40 + 3).

- [ ] **Step 4: Update `main.ts` to pass broadcaster**

In `packages/server/src/main.ts`, change the `buildApp({ store, workspace: config.workspace })` line to:
```ts
  const broadcaster = createBroadcaster();
  const app = buildApp({
    store,
    workspace: config.workspace,
    broadcast: (msg) => broadcaster.broadcast(msg),
  });
```

The existing `const broadcaster = createBroadcaster();` line that came AFTER `buildApp` in M2's wiring must be MOVED to BEFORE buildApp (since buildApp now needs it). After this move, the rest of main.ts continues as before (watcher → patch broadcast → server → broadcaster.attachTo).

Read the current `main.ts` first to confirm the exact placement. The minimum diff is:
1. Move `const broadcaster = createBroadcaster();` to just before `const app = buildApp(...)`.
2. Pass `broadcast` field in `buildApp` deps.

Run `pnpm typecheck` — expect clean.
Run `pnpm test` — expect **43 passed**.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/graph-store.ts packages/core/src/__tests__/graph-store.test.ts \
  packages/server/src/api.ts packages/server/src/__tests__/api.test.ts packages/server/src/main.ts
git commit -m "feat(server): POST /api/focus + Broadcaster injected into buildApp"
```

---

### Task 6: `goto` command (CLI)

**Files:**
- Create: `packages/cli/src/commands/goto.ts`
- Create: `packages/cli/src/__tests__/goto.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/cli/src/__tests__/goto.test.ts`:
```ts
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
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 5 new failures.

- [ ] **Step 3: Implement `goto.ts`**

Create `packages/cli/src/commands/goto.ts`:
```ts
import type { Client } from '../client.js';
import type { CommandResult } from './status.js';
import { ClientError } from '../client.js';

export async function gotoCommand(client: Client, args: readonly string[]): Promise<CommandResult> {
  const json = args.includes('--json');
  const positional = args.filter((a) => !a.startsWith('--'));
  const query = positional[0];
  if (!query) {
    return { stdout: '', stderr: 'usage: codemap goto <symbol>', code: 2 };
  }

  try {
    const resp = await client.focus(query);
    if (json) {
      return { stdout: JSON.stringify(resp), code: 0 };
    }
    if (resp.candidates.length === 0) {
      return { stdout: '', stderr: `no symbol matched: ${query}`, code: 1 };
    }
    if (resp.candidates.length === 1) {
      const s = resp.candidates[0]!;
      return { stdout: `${s.repo}/${s.file}:${s.line}`, code: 0 };
    }
    const lines = resp.candidates.map((s) => `${s.repo}/${s.file}:${s.line}\t${s.kind}\t${s.name}`);
    return { stdout: lines.join('\n'), code: 0 };
  } catch (err) {
    const msg = err instanceof ClientError ? err.message : String(err);
    return { stdout: '', stderr: msg, code: 2 };
  }
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **48 passed** (43 + 5).

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/commands/goto.ts packages/cli/src/__tests__/goto.test.ts
git commit -m "feat(cli): goto command (single/multi/json/no-match)"
```

---

### Task 7: Viewer reacts to focus event

**Files:**
- Modify: `packages/viewer/src/api.ts` — add `FocusMessage` type
- Modify: `packages/viewer/src/ws-client.ts` — extend hook with onFocus
- Modify: `packages/viewer/src/App.tsx` — wire onFocus → setSelectedId

- [ ] **Step 1: Add `FocusMessage` to `packages/viewer/src/api.ts`**

Append after `GraphPatch`:
```ts
export interface FocusMessage {
  type: 'focus';
  candidates: CodeSymbol[];
}
```

- [ ] **Step 2: Update `ws-client.ts`**

Replace the current contents of `packages/viewer/src/ws-client.ts` with:
```ts
import { useEffect, useRef } from 'react';
import type { CodeSymbol, GraphPatch } from './api.js';

export interface PatchMessage {
  type: 'patch';
  patch: GraphPatch;
}

export interface FocusMessage {
  type: 'focus';
  candidates: CodeSymbol[];
}

type LiveMessage = PatchMessage | FocusMessage;

function isLiveMessage(x: unknown): x is LiveMessage {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  if (r.type === 'patch') return typeof r.patch === 'object' && r.patch !== null;
  if (r.type === 'focus') return Array.isArray(r.candidates);
  return false;
}

export interface LiveHandlers {
  onPatch: (patch: GraphPatch) => void;
  onFocus?: (candidates: CodeSymbol[]) => void;
}

export function useLivePatches(handlers: LiveHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let backoffMs = 500;

    function connect(): void {
      if (closed) return;
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      ws = new WebSocket(url);
      ws.onopen = () => { backoffMs = 500; };
      ws.onmessage = (ev) => {
        try {
          const parsed: unknown = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
          if (!isLiveMessage(parsed)) return;
          if (parsed.type === 'patch') ref.current.onPatch(parsed.patch);
          else if (parsed.type === 'focus') ref.current.onFocus?.(parsed.candidates);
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
      ws.onerror = () => { /* close handler will run */ };
    }

    connect();

    return () => {
      closed = true;
      if (ws) ws.close();
    };
  }, []);
}
```

Note: the hook signature changed from `useLivePatches(onPatch)` to `useLivePatches({ onPatch, onFocus? })`. App.tsx must be updated to match.

- [ ] **Step 3: Update `App.tsx` to pass both handlers**

In `packages/viewer/src/App.tsx`, change the `useLivePatches(onPatch)` line to:
```tsx
  useLivePatches({
    onPatch,
    onFocus: (candidates) => {
      const inThisRepo = candidates.filter((s) => s.repo === repo);
      if (inThisRepo.length > 0) setSelectedId(inThisRepo[0]!.id);
    },
  });
```

`setSelectedId` is already in scope. We pick the first matching candidate in the current repo (other repos are ignored for now — multi-repo focus is M6+ territory).

- [ ] **Step 4: Build viewer**

```bash
pnpm --filter @codemap/viewer build
```
Expected: build succeeds with new asset hash.

- [ ] **Step 5: Tests + typecheck**

```bash
pnpm test
pnpm typecheck
```
Expected: 48 passed, typecheck clean.

- [ ] **Step 6: Commit (including rebuilt dist)**

```bash
git add packages/viewer/src packages/viewer/dist
git commit -m "feat(viewer): react to focus event by selecting matching symbol"
```

---

### Task 8: CLI dispatch + arg parsing + bin entry

**Files:**
- Create: `packages/cli/src/cli.ts`
- Create: `packages/cli/src/__tests__/dispatch.test.ts`

- [ ] **Step 1: Write the failing test for dispatch**

Create `packages/cli/src/__tests__/dispatch.test.ts`:
```ts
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
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 5 new failures.

- [ ] **Step 3: Implement `cli.ts`**

Create `packages/cli/src/cli.ts`:
```ts
#!/usr/bin/env node
import { createClient, type Client } from './client.js';
import { statusCommand } from './commands/status.js';
import { lsCommand } from './commands/ls.js';
import { gotoCommand } from './commands/goto.js';
import type { CommandResult } from './commands/status.js';

const HELP = `\
codemap — multi-repo code map CLI

Usage:
  codemap status                 Show daemon health
  codemap ls [--repo NAME] [--kind class|function|method|interface|enum]
  codemap goto <symbol> [--json] Find symbol by name; pushes focus to viewer
  codemap --help                 This message

Options:
  --port N           Override daemon port (default: 7878, env: CODEMAP_PORT)
  --json             Emit raw JSON instead of human output (where supported)
`;

function resolvePort(args: readonly string[]): number {
  const i = args.indexOf('--port');
  if (i >= 0 && args[i + 1]) {
    const n = Number(args[i + 1]);
    if (Number.isFinite(n)) return n;
  }
  const env = process.env.CODEMAP_PORT;
  if (env && Number.isFinite(Number(env))) return Number(env);
  return 7878;
}

function stripGlobalArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') { i++; continue; }
    out.push(args[i]!);
  }
  return out;
}

export async function runCli(argv: readonly string[], client?: Client): Promise<CommandResult> {
  const [first, ...rest] = argv;
  if (!first || first === '--help' || first === '-h') {
    return { stdout: HELP, code: 0 };
  }
  const port = resolvePort(rest);
  const c = client ?? createClient({ baseUrl: `http://127.0.0.1:${port}` });
  const cleaned = stripGlobalArgs(rest);
  switch (first) {
    case 'status': return statusCommand(c, cleaned);
    case 'ls':     return lsCommand(c, cleaned);
    case 'goto':   return gotoCommand(c, cleaned);
    default:
      return { stdout: '', stderr: `unknown command: ${first}\n${HELP}`, code: 2 };
  }
}

// Bin entry. Only runs when this file is the program entry, not when imported in tests.
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runCli(process.argv.slice(2)).then((r) => {
    if (r.stdout) process.stdout.write(r.stdout.endsWith('\n') ? r.stdout : r.stdout + '\n');
    if (r.stderr) process.stderr.write(r.stderr.endsWith('\n') ? r.stderr : r.stderr + '\n');
    process.exit(r.code);
  }).catch((err: unknown) => {
    process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(2);
  });
}
```

- [ ] **Step 4: Run tests + typecheck**

```bash
pnpm test
pnpm typecheck
```
Expected: **53 passed** (48 + 5). typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/cli.ts packages/cli/src/__tests__/dispatch.test.ts
git commit -m "feat(cli): dispatch + arg parsing + --help"
```

---

### Task 9: README update + final smoke

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace `README.md` with the content below**

The outer 4-backtick fence is only for this prompt; write the inner markdown verbatim.

`````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M4 (CLI)** 단계입니다.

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

브라우저:
- `http://127.0.0.1:7878/viewer/?repo=mini` — 트리 + 디테일 패널 (파일 변경 시 자동 갱신)
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 ID JSON
- `http://127.0.0.1:7878/api/symbols?repo=mini` — 심볼 상세 JSON
- `POST http://127.0.0.1:7878/api/focus` `{"query":"..."}` — 매칭 심볼 검색 + WS 포커스 브로드캐스트
- `ws://127.0.0.1:7878/ws` — 변경 이벤트 `{ type: 'patch'|'focus', ... }`

## CLI

서버가 떠 있는 상태에서 다른 터미널:

```bash
# 데몬 상태
pnpm --filter @codemap/cli exec tsx src/cli.ts status

# 심볼 목록 (fzf로 파이프)
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --kind class
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --repo manage-fe --kind function

# 심볼 점프 — 브라우저 뷰어가 켜져 있으면 자동으로 그 심볼로 점프
pnpm --filter @codemap/cli exec tsx src/cli.ts goto User
pnpm --filter @codemap/cli exec tsx src/cli.ts goto getBldList --json
```

명령:
| Command | What it does |
|---------|-------------|
| `codemap status` | Health + workspace + repo count + uptime |
| `codemap ls [--repo X] [--kind K]` | Tab-separated symbol list (fzf-friendly) |
| `codemap goto <name> [--json]` | Find by substring; prints `repo/file:line`. Single match → 1 line. Multiple → `repo/file:line\tkind\tname` per line. Triggers WS focus broadcast (viewer auto-jumps). |

옵션:
- `--port N` 또는 `CODEMAP_PORT=N` — daemon 포트 override (default 7878)
- `--json` — raw JSON 출력 (status/goto)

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
브라우저: `http://localhost:5173/viewer/`. Vite가 `/api/*`와 `/ws`를 `127.0.0.1:7878`로 프록시합니다(`vite.config.ts`).

## 다음 단계

- M5 MCP server (Claude Code 내부에서 view_symbol/list_refs 호출)
- M6 Cross-repo linker (BE↔FE 엣지)
- M7 배포 (단일 바이너리로 `codemap` 명령 노출)

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
`````

- [ ] **Step 2: Commit README**

```bash
git add README.md
git commit -m "docs: README updated for M4 CLI"
```

- [ ] **Step 3: End-to-end smoke**

```bash
pkill -f "tsx src/main.ts" 2>/dev/null; sleep 1
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json" &
SERVER_PID=$!
sleep 2

# 1) status
pnpm --filter @codemap/cli exec tsx src/cli.ts status | tee /tmp/cm-status.txt
grep -q 'workspace=codemap-demo' /tmp/cm-status.txt || { echo FAIL_STATUS; kill $SERVER_PID; exit 1; }

# 2) ls --kind class (mini fixture has 1 class)
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --kind class | tee /tmp/cm-ls.txt
grep -q $'class\tUser\tmini/src/user.ts:1' /tmp/cm-ls.txt || { echo FAIL_LS; kill $SERVER_PID; exit 1; }

# 3) goto User — single match
pnpm --filter @codemap/cli exec tsx src/cli.ts goto User | tee /tmp/cm-goto.txt
grep -q 'mini/src/user.ts:1' /tmp/cm-goto.txt || { echo FAIL_GOTO; kill $SERVER_PID; exit 1; }

# 4) goto with no match
if pnpm --filter @codemap/cli exec tsx src/cli.ts goto zzzzz 2>/tmp/cm-goto-err.txt; then
  echo FAIL_GOTO_ZERO_EXIT; kill $SERVER_PID; exit 1
fi
grep -q 'no symbol matched: zzzzz' /tmp/cm-goto-err.txt || { echo FAIL_GOTO_MSG; kill $SERVER_PID; exit 1; }

# 5) Focus broadcast over WS
WS_OUT=$(NODE_PATH=packages/server/node_modules node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:7878/ws');
ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.type === 'focus') { process.stdout.write(d.toString()); process.exit(0); } });
setTimeout(() => process.exit(1), 5000);
" &
WS_PID=$!
sleep 1
pnpm --filter @codemap/cli exec tsx src/cli.ts goto User >/dev/null
wait $WS_PID
)
echo "$WS_OUT" | grep -q '"type":"focus"' || { echo FAIL_FOCUS_WS; kill $SERVER_PID; exit 1; }

kill $SERVER_PID
wait 2>/dev/null
rm -f /tmp/cm-*.txt
echo "smoke OK"
```

Expected: `smoke OK`.

- [ ] **Step 4: Commit any trailing clean-up**

If `pnpm test`/`pnpm typecheck` rerun reveals drift, commit it. Otherwise nothing to do.

---

## Done When

- 53 tests passing (was 27 at M2 end; added 1 core + 3 server + 4 client + 3 status + 5 ls + 5 goto + 5 dispatch + viewer build).
- `pnpm typecheck` clean.
- Smoke loop prints `smoke OK`.
- CLI exposes `codemap status / ls / goto` end-to-end.
- `codemap goto User` against a running viewer broadcasts a focus event that the viewer applies (sets `selectedId`).
- All commits on `feat/m1-server-skeleton`.
