# codemap M5: MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Register `codemap` as an MCP server in Claude Code; CC can call `view_symbol({ query })` to list matching symbols and `goto_definition({ query })` to read the definition source. Both also trigger the existing focus broadcast so any open viewer auto-jumps.

**Architecture:** New `@codemap/mcp` workspace package using `@modelcontextprotocol/sdk`. Stdio transport — Claude Code spawns the process. Tool handlers are pure functions that talk to the daemon over HTTP (default `127.0.0.1:7878`, override via `--port` or env `CODEMAP_PORT`). Server adds `GET /api/source?id=...` returning the file slice for a symbol's `line..endLine`; the goto_definition tool composes focus + source.

**Tech Stack:** `@modelcontextprotocol/sdk` ^1.x, native `fetch`, no extra runtime deps. Inline HTTP types in the mcp package (we already accept this duplication pattern from M3 viewer / M4 cli).

**Spec:** `docs/superpowers/specs/2026-05-12-codemap-design.md`
**Builds on:** M1 (server) + M2 (watcher + WS) + M3 (viewer) + M4 (CLI + /api/focus).

**Out of scope (later plans):** `list_refs` tool (needs reference indexing — listed in spec but punted; tree-sitter pass currently only emits symbols, not references), MCP auth, Claude Desktop config (we only document Claude Code's `.mcp.json` form), auto-spawn the daemon when MCP starts, the diff-display backlog (separate plan after M5).

---

## File Structure

```
codemap/
├── packages/
│   ├── server/src/
│   │   ├── api.ts                                [modify — add /api/source + getRepoPath in AppDeps]
│   │   ├── main.ts                               [modify — pass getRepoPath into buildApp]
│   │   └── __tests__/api.test.ts                 [modify — add 3 source tests]
│   └── mcp/                                      [new]
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── main.ts                           # bin entry — wires stdio transport + tools
│           ├── client.ts                         # daemon HTTP wrapper (focus + source)
│           ├── tools/
│           │   ├── view-symbol.ts
│           │   └── goto-definition.ts
│           └── __tests__/
│               ├── client.test.ts
│               ├── view-symbol.test.ts
│               └── goto-definition.test.ts
└── packages/tsconfig.json                         [modify — add mcp to references]
```

Why split tools per file: each tool's handler has its own JSON schema, output formatting, and error paths. One file per tool keeps the handler ≤ 30 lines and lets a single `_test.ts` exercise it in isolation. The MCP `main.ts` just imports them and registers.

Why a local `client.ts` (not import from `@codemap/cli`): the cli package's `main` is `src/cli.ts` (a bin), so importing it would drag in `process.exit` side effects. Replicating the two methods we need (`focus`, `source`) is ~30 lines and matches the duplication pattern we already accepted across viewer/cli.

---

### Task 1: Scaffold `@codemap/mcp`

**Files:**
- Create: `packages/mcp/package.json`
- Create: `packages/mcp/tsconfig.json`
- Modify: `packages/tsconfig.json`

- [ ] **Step 1: Create `packages/mcp/package.json`**

```json
{
  "name": "@codemap/mcp",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/main.ts",
  "bin": {
    "codemap-mcp": "./src/main.ts"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "dev": "tsx src/main.ts"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.0.0"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "@types/node": "^20.14.0"
  }
}
```

- [ ] **Step 2: Create `packages/mcp/tsconfig.json`**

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

- [ ] **Step 3: Add mcp to solution references**

Edit `packages/tsconfig.json` so the references list becomes:
```json
{
  "files": [],
  "references": [
    { "path": "core" },
    { "path": "server" },
    { "path": "viewer" },
    { "path": "cli" },
    { "path": "mcp" }
  ]
}
```

- [ ] **Step 4: Install**

```bash
pnpm install
```

Expected: workspace picks up the new package, `@modelcontextprotocol/sdk` resolves cleanly. If the SDK 1.x major isn't published yet, fall back to the latest 0.x and report it. Do NOT run `pnpm typecheck` (cli/mcp src/ empty).

- [ ] **Step 5: Commit**

```bash
git add packages/mcp packages/tsconfig.json pnpm-lock.yaml
git commit -m "chore(mcp): scaffold @codemap/mcp workspace package"
```

---

### Task 2: Server `GET /api/source?id=...` endpoint (TDD)

**Files:**
- Modify: `packages/server/src/api.ts` — extend AppDeps with `getRepoPath`, add route
- Modify: `packages/server/src/__tests__/api.test.ts` — add 3 source tests
- Modify: `packages/server/src/main.ts` — pass `getRepoPath` closure into buildApp

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/src/__tests__/api.test.ts` (inside the existing describe, AFTER the focus tests). The test reads a real fixture file from disk:

```ts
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
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures. The first will report something like "getRepoPath is not assignable" until AppDeps is extended; the second/third will return 404 from Hono's unknown-route fallthrough.

- [ ] **Step 3: Update `api.ts`**

In `packages/server/src/api.ts`:

1. Add imports at the top (if not already present):
```ts
import { readFile } from 'node:fs/promises';
import { join, resolve as resolvePath } from 'node:path';
```

2. Extend `AppDeps`:
```ts
export interface AppDeps {
  store: GraphStore;
  workspace: string;
  broadcast?: (message: unknown) => void;
  getRepoPath?: (repo: string) => string | undefined;
}
```

3. Add the `/api/source` handler inside `buildApp`, immediately after the `/api/focus` route (still before the `/viewer` redirect):

```ts
  app.get('/api/source', async (c) => {
    const id = c.req.query('id');
    if (!id) return c.json({ error: 'missing query param: id' }, 400);
    const sym = deps.store.getSymbol(id);
    if (!sym) return c.json({ error: 'symbol not found' }, 404);
    const repoPath = deps.getRepoPath?.(sym.repo);
    if (!repoPath) return c.json({ error: 'repo path unavailable' }, 503);

    // Resolve target file path, then ensure it stays within the repo root.
    const repoRoot = resolvePath(repoPath);
    const target = resolvePath(join(repoRoot, sym.file));
    if (!target.startsWith(repoRoot + '/') && target !== repoRoot) {
      return c.json({ error: 'path escapes repo root' }, 400);
    }

    let raw: string;
    try {
      raw = await readFile(target, 'utf8');
    } catch (err) {
      return c.json({ error: `failed to read source: ${(err as Error).message}` }, 500);
    }
    const lines = raw.split('\n');
    const slice = lines.slice(sym.line - 1, sym.endLine).join('\n');
    return c.json({ id: sym.id, file: sym.file, line: sym.line, endLine: sym.endLine, source: slice });
  });
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **57 passed** (54 prior + 3 new).

- [ ] **Step 5: Update `main.ts` to pass `getRepoPath`**

In `packages/server/src/main.ts`, change the `buildApp({ ... })` call to:
```ts
  const app = buildApp({
    store,
    workspace: config.workspace,
    broadcast: (msg) => broadcaster.broadcast(msg),
    getRepoPath: (name) => config.repos.find((r) => r.name === name)?.path,
  });
```

Run `pnpm typecheck` — expect clean.
Run `pnpm test` — expect **57 passed**.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/api.ts packages/server/src/__tests__/api.test.ts packages/server/src/main.ts
git commit -m "feat(server): GET /api/source for symbol definition slice"
```

---

### Task 3: MCP `client.ts` — daemon HTTP wrapper

**Files:**
- Create: `packages/mcp/src/client.ts`
- Create: `packages/mcp/src/__tests__/client.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/mcp/src/__tests__/client.test.ts`:
```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createDaemonClient } from '../client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init))));
}

describe('createDaemonClient', () => {
  it('POSTs /api/focus with json body and returns candidates', async () => {
    let captured: { url: string; init?: RequestInit } | null = null;
    mockFetch((url, init) => {
      captured = { url, init };
      return new Response(JSON.stringify({ query: 'User', candidates: [{ id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 1, endLine: 5 }] }));
    });
    const c = createDaemonClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.focus('User');
    expect(r.candidates).toHaveLength(1);
    expect(captured!.url).toBe('http://127.0.0.1:7878/api/focus');
    expect(captured!.init?.method).toBe('POST');
    expect(JSON.parse(String(captured!.init?.body))).toEqual({ query: 'User' });
  });

  it('GETs /api/source?id=ID and returns source slice', async () => {
    mockFetch((url) => {
      expect(url).toBe('http://127.0.0.1:7878/api/source?id=abc');
      return new Response(JSON.stringify({ id: 'abc', file: 'src/u.ts', line: 1, endLine: 3, source: 'class X {}' }));
    });
    const c = createDaemonClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.source('abc');
    expect(r.source).toBe('class X {}');
  });

  it('throws DaemonError when daemon unreachable', async () => {
    mockFetch(() => { throw new TypeError('fetch failed'); });
    const c = createDaemonClient({ baseUrl: 'http://127.0.0.1:9999' });
    await expect(c.focus('x')).rejects.toThrow(/codemap daemon/);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures.

- [ ] **Step 3: Implement `client.ts`**

Create `packages/mcp/src/client.ts`:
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

export interface FocusResponse {
  query: string;
  candidates: CodeSymbol[];
}

export interface SourceResponse {
  id: string;
  file: string;
  line: number;
  endLine: number;
  source: string;
}

export class DaemonError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'DaemonError';
  }
}

export interface DaemonClient {
  focus(query: string): Promise<FocusResponse>;
  source(id: string): Promise<SourceResponse>;
}

export interface DaemonClientOptions {
  baseUrl: string;
}

async function call<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, init);
  } catch (err) {
    throw new DaemonError(`could not reach codemap daemon at ${baseUrl} (${(err as Error).message ?? err})`, err);
  }
  if (!res.ok) {
    throw new DaemonError(`${baseUrl}${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export function createDaemonClient(opts: DaemonClientOptions): DaemonClient {
  return {
    focus: (query) => call(opts.baseUrl, '/api/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    }),
    source: (id) => call(opts.baseUrl, `/api/source?id=${encodeURIComponent(id)}`),
  };
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **60 passed** (57 + 3).

- [ ] **Step 5: Commit**

```bash
git add packages/mcp/src/client.ts packages/mcp/src/__tests__/client.test.ts
git commit -m "feat(mcp): daemon HTTP client (focus + source)"
```

---

### Task 4: `view_symbol` tool handler (TDD)

**Files:**
- Create: `packages/mcp/src/tools/view-symbol.ts`
- Create: `packages/mcp/src/__tests__/view-symbol.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/mcp/src/__tests__/view-symbol.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { viewSymbolTool } from '../tools/view-symbol.js';
import type { CodeSymbol, DaemonClient } from '../client.js';

function clientWithFocus(matches: CodeSymbol[]): DaemonClient {
  return {
    focus: async (query) => ({ query, candidates: matches }),
    source: async () => { throw new Error('not used'); },
  };
}

describe('viewSymbolTool', () => {
  it('formats one candidate as a single-line result', async () => {
    const c = clientWithFocus([
      { id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 12, endLine: 20 },
    ]);
    const r = await viewSymbolTool.run(c, { query: 'User' });
    const text = r.content[0]!.text;
    expect(text).toContain('class User');
    expect(text).toContain('r/src/u.ts:12');
  });

  it('formats multiple candidates as a numbered list (max 10)', async () => {
    const many = Array.from({ length: 15 }, (_, i): CodeSymbol => ({
      id: `id${i}`, repo: 'r', name: `User${i}`, kind: 'class', file: 'src/u.ts', line: i + 1, endLine: i + 2,
    }));
    const c = clientWithFocus(many);
    const r = await viewSymbolTool.run(c, { query: 'User' });
    const lines = r.content[0]!.text.split('\n');
    // Header line + 10 numbered lines + footer ("…N more")
    expect(lines.some((l) => l.includes('1.'))).toBe(true);
    expect(lines.some((l) => l.includes('10.'))).toBe(true);
    expect(lines.some((l) => l.includes('11.'))).toBe(false);
    expect(r.content[0]!.text).toContain('5 more');
  });

  it('reports zero matches plainly', async () => {
    const c = clientWithFocus([]);
    const r = await viewSymbolTool.run(c, { query: 'zzzzz' });
    expect(r.content[0]!.text).toContain('no symbol matched');
    expect(r.content[0]!.text).toContain('zzzzz');
  });

  it('exposes a JSON schema with `query: string`', () => {
    expect(viewSymbolTool.name).toBe('view_symbol');
    expect(viewSymbolTool.inputSchema.properties?.query?.type).toBe('string');
    expect(viewSymbolTool.inputSchema.required).toContain('query');
  });
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 4 new failures.

- [ ] **Step 3: Implement `view-symbol.ts`**

Create `packages/mcp/src/tools/view-symbol.ts`:
```ts
import type { DaemonClient, CodeSymbol } from '../client.js';

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
}

export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, { type: 'string'; description?: string }>;
  required: string[];
}

export interface Tool<TArgs> {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
  run(client: DaemonClient, args: TArgs): Promise<ToolResult>;
}

const MAX_RESULTS = 10;

function formatLine(idx: number, s: CodeSymbol): string {
  return `${idx}. ${s.kind} ${s.name} — ${s.repo}/${s.file}:${s.line}`;
}

async function runViewSymbol(client: DaemonClient, args: { query: string }): Promise<ToolResult> {
  const resp = await client.focus(args.query);
  if (resp.candidates.length === 0) {
    return { content: [{ type: 'text', text: `no symbol matched: ${args.query}` }] };
  }
  if (resp.candidates.length === 1) {
    const s = resp.candidates[0]!;
    return { content: [{ type: 'text', text: formatLine(1, s) }] };
  }
  const shown = resp.candidates.slice(0, MAX_RESULTS);
  const lines = shown.map((s, i) => formatLine(i + 1, s));
  const more = resp.candidates.length - shown.length;
  if (more > 0) lines.push(`… ${more} more`);
  return { content: [{ type: 'text', text: lines.join('\n') }] };
}

export const viewSymbolTool: Tool<{ query: string }> = {
  name: 'view_symbol',
  description: 'Find symbols by case-insensitive substring name; triggers the codemap viewer to focus the first match. Returns up to 10 matches formatted as `N. kind name — repo/file:line`.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Symbol name substring (case-insensitive).' },
    },
    required: ['query'],
  },
  run: runViewSymbol,
};
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **64 passed** (60 + 4).

- [ ] **Step 5: Commit**

```bash
git add packages/mcp/src/tools/view-symbol.ts packages/mcp/src/__tests__/view-symbol.test.ts
git commit -m "feat(mcp): view_symbol tool"
```

---

### Task 5: `goto_definition` tool handler (TDD)

**Files:**
- Create: `packages/mcp/src/tools/goto-definition.ts`
- Create: `packages/mcp/src/__tests__/goto-definition.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/mcp/src/__tests__/goto-definition.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { gotoDefinitionTool } from '../tools/goto-definition.js';
import type { CodeSymbol, DaemonClient, SourceResponse } from '../client.js';

function client({
  candidates,
  source,
}: { candidates: CodeSymbol[]; source?: SourceResponse }): DaemonClient {
  return {
    focus: async (query) => ({ query, candidates }),
    source: async () => {
      if (!source) throw new Error('no source provided');
      return source;
    },
  };
}

describe('gotoDefinitionTool', () => {
  it('returns formatted location + source for the top match', async () => {
    const c = client({
      candidates: [{ id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 1, endLine: 5 }],
      source: { id: 'a', file: 'src/u.ts', line: 1, endLine: 5, source: 'export class User {\n  constructor() {}\n}' },
    });
    const r = await gotoDefinitionTool.run(c, { query: 'User' });
    const text = r.content[0]!.text;
    expect(text).toContain('r/src/u.ts:1');
    expect(text).toContain('class User');
    expect(text).toContain('constructor');
  });

  it('reports zero matches plainly', async () => {
    const c = client({ candidates: [] });
    const r = await gotoDefinitionTool.run(c, { query: 'zzzz' });
    expect(r.content[0]!.text).toContain('no symbol matched');
  });

  it('exposes a JSON schema with `query: string`', () => {
    expect(gotoDefinitionTool.name).toBe('goto_definition');
    expect(gotoDefinitionTool.inputSchema.properties?.query?.type).toBe('string');
    expect(gotoDefinitionTool.inputSchema.required).toContain('query');
  });
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures.

- [ ] **Step 3: Implement `goto-definition.ts`**

Create `packages/mcp/src/tools/goto-definition.ts`:
```ts
import type { DaemonClient } from '../client.js';
import type { Tool, ToolResult } from './view-symbol.js';

async function runGotoDefinition(client: DaemonClient, args: { query: string }): Promise<ToolResult> {
  const focus = await client.focus(args.query);
  if (focus.candidates.length === 0) {
    return { content: [{ type: 'text', text: `no symbol matched: ${args.query}` }] };
  }
  const top = focus.candidates[0]!;
  const source = await client.source(top.id);
  const header = `${top.kind} ${top.name} — ${top.repo}/${top.file}:${top.line}–${top.endLine}`;
  return { content: [{ type: 'text', text: `${header}\n\n${source.source}` }] };
}

export const gotoDefinitionTool: Tool<{ query: string }> = {
  name: 'goto_definition',
  description: 'Find the top symbol matching the query and return its source code (the line range of the definition). Also triggers the codemap viewer to focus the symbol.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Symbol name substring (case-insensitive). The top match is read from disk.' },
    },
    required: ['query'],
  },
  run: runGotoDefinition,
};
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **67 passed** (64 + 3).

- [ ] **Step 5: Commit**

```bash
git add packages/mcp/src/tools/goto-definition.ts packages/mcp/src/__tests__/goto-definition.test.ts
git commit -m "feat(mcp): goto_definition tool"
```

---

### Task 6: MCP `main.ts` (stdio transport + tool registration)

**Files:**
- Create: `packages/mcp/src/main.ts`

No tests for `main.ts` — it's a thin wiring file. The tool handlers and client are already covered.

- [ ] **Step 1: Create `main.ts`**

```ts
#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createDaemonClient, DaemonError } from './client.js';
import { viewSymbolTool } from './tools/view-symbol.js';
import { gotoDefinitionTool } from './tools/goto-definition.js';
import type { Tool } from './tools/view-symbol.js';

function resolvePort(argv: readonly string[]): number {
  const i = argv.indexOf('--port');
  if (i >= 0 && argv[i + 1]) {
    const n = Number(argv[i + 1]);
    if (Number.isFinite(n)) return n;
  }
  const env = process.env.CODEMAP_PORT;
  if (env && Number.isFinite(Number(env))) return Number(env);
  return 7878;
}

async function main(): Promise<void> {
  const port = resolvePort(process.argv.slice(2));
  const client = createDaemonClient({ baseUrl: `http://127.0.0.1:${port}` });

  const tools: Array<Tool<{ query: string }>> = [viewSymbolTool, gotoDefinitionTool];
  const toolByName = new Map(tools.map((t) => [t.name, t]));

  const server = new Server({ name: 'codemap', version: '0.0.0' }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = toolByName.get(req.params.name);
    if (!tool) {
      return { content: [{ type: 'text', text: `unknown tool: ${req.params.name}` }], isError: true };
    }
    const args = (req.params.arguments ?? {}) as { query?: unknown };
    if (typeof args.query !== 'string' || args.query.length === 0) {
      return { content: [{ type: 'text', text: `missing or empty argument: query` }], isError: true };
    }
    try {
      return await tool.run(client, { query: args.query });
    } catch (err) {
      const msg = err instanceof DaemonError ? err.message : err instanceof Error ? err.message : String(err);
      return { content: [{ type: 'text', text: `error: ${msg}` }], isError: true };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err: unknown) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
```

- [ ] **Step 2: Typecheck + tests**

```bash
pnpm typecheck
pnpm test
```
Expected: typecheck clean (the SDK type imports resolve), **67 passed** (no new tests in this task).

If the SDK exports paths differ (some 0.x versions use `@modelcontextprotocol/sdk/dist/...`), correct the imports based on `pnpm list @modelcontextprotocol/sdk` and the package's `exports` field. Apply the minimal fix that compiles.

- [ ] **Step 3: Commit**

```bash
git add packages/mcp/src/main.ts
git commit -m "feat(mcp): stdio server wiring view_symbol + goto_definition"
```

---

### Task 7: README + Claude Code MCP config + final smoke

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace `README.md`**

Outer 4-backtick fence is for this prompt only; write only the inner markdown.

`````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M5 (MCP)** 단계입니다.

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
- `http://127.0.0.1:7878/viewer/?repo=mini` — 트리 + 디테일 패널 (파일 변경 시 자동 갱신, MCP/CLI focus 시 자동 점프)
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 ID JSON
- `http://127.0.0.1:7878/api/symbols?repo=mini` — 심볼 상세 JSON
- `POST http://127.0.0.1:7878/api/focus` `{"query":"..."}` — 매칭 심볼 검색 + WS focus broadcast
- `http://127.0.0.1:7878/api/source?id=ID` — 해당 심볼의 정의 라인 범위 소스 슬라이스
- `ws://127.0.0.1:7878/ws` — `{ type: 'patch'|'focus', ... }` 스트림

## CLI

```bash
pnpm --filter @codemap/cli exec tsx src/cli.ts status
pnpm --filter @codemap/cli exec tsx src/cli.ts ls --kind class
pnpm --filter @codemap/cli exec tsx src/cli.ts goto User
```

## MCP (Claude Code)

서버가 떠 있는 상태에서 Claude Code의 `.mcp.json`에 다음을 추가:

```json
{
  "mcpServers": {
    "codemap": {
      "command": "pnpm",
      "args": [
        "--filter", "@codemap/mcp",
        "exec", "tsx", "src/main.ts"
      ],
      "cwd": "/absolute/path/to/codemap"
    }
  }
}
```

(또는 빌드 후 `node packages/mcp/dist/main.js`)

Claude Code를 재시작하면 `codemap` MCP 서버가 다음 도구를 노출합니다:

| Tool | Args | 동작 |
|------|------|------|
| `view_symbol` | `{ query: string }` | 부분 매칭 심볼 N개 (최대 10) 위치 반환 + 뷰어 focus broadcast |
| `goto_definition` | `{ query: string }` | 최상위 매칭 심볼의 정의 소스 코드 반환 + 뷰어 focus broadcast |

`--port N` 또는 `CODEMAP_PORT=N`으로 데몬 포트 override (default 7878).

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

```bash
pnpm --filter @codemap/viewer dev
# http://localhost:5173/viewer/  (Vite가 /api 와 /ws를 7878로 프록시)
```

## 다음 단계

- 뷰어 디테일 패널에 파일 변경 diff hunk 표시
- M6 Cross-repo linker (BE↔FE 엣지)
- M7 배포 (단일 바이너리로 `codemap`/`codemap-mcp` 명령 노출)

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
`````

- [ ] **Step 2: Commit README**

```bash
git add README.md
git commit -m "docs: README updated for M5 MCP"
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

# Verify /api/source endpoint
SYMBOL_ID=$(curl -fs 'http://127.0.0.1:7878/api/symbols?repo=mini' | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  const d=JSON.parse(s); const sym=d.symbols.find(x=>x.kind==='class');
  process.stdout.write(sym.id);
});")
[ -n "$SYMBOL_ID" ] || { echo FAIL_SYMBOL; kill $SERVER_PID; exit 1; }
SRC=$(curl -fs "http://127.0.0.1:7878/api/source?id=$(node -e "process.stdout.write(encodeURIComponent('$SYMBOL_ID'))")")
echo "$SRC" | grep -q '"source"' || { echo FAIL_SOURCE; kill $SERVER_PID; exit 1; }

# Spawn MCP and pipe a list-tools + a tool call request
node -e "
const { spawn } = require('node:child_process');
const proc = spawn('pnpm', ['--filter','@codemap/mcp','exec','tsx','src/main.ts'], { stdio: ['pipe','pipe','inherit'] });
let buf = '';
proc.stdout.on('data', (d) => {
  buf += d.toString();
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id === 1 && msg.result?.tools) {
        const names = msg.result.tools.map(t => t.name).join(',');
        process.stdout.write('tools=' + names + '\n');
        proc.stdin.write(JSON.stringify({
          jsonrpc:'2.0', id:2, method:'tools/call',
          params:{ name:'view_symbol', arguments:{ query:'User' } },
        }) + '\n');
      } else if (msg.id === 2) {
        process.stdout.write('view_symbol=' + JSON.stringify(msg.result).slice(0,200) + '\n');
        proc.kill();
        process.exit(0);
      }
    } catch {}
  }
});
proc.stdin.write(JSON.stringify({
  jsonrpc:'2.0', id:1, method:'initialize',
  params:{ protocolVersion:'2024-11-05', capabilities:{}, clientInfo:{ name:'smoke', version:'0' } },
}) + '\n');
setTimeout(() => { proc.stdin.write(JSON.stringify({ jsonrpc:'2.0', id:1, method:'tools/list' }) + '\n'); }, 800);
setTimeout(() => { proc.kill(); process.exit(1); }, 8000);
" | tee .codemap/cm-mcp.txt

grep -q 'tools=view_symbol,goto_definition' .codemap/cm-mcp.txt || { echo FAIL_TOOLS; kill $SERVER_PID; exit 1; }
grep -q 'view_symbol=' .codemap/cm-mcp.txt || { echo FAIL_VIEW_SYMBOL; kill $SERVER_PID; exit 1; }

kill $SERVER_PID
wait 2>/dev/null
rm -f .codemap/cm-mcp.txt
echo "smoke OK"
```

Expected: `smoke OK`. If `FAIL_TOOLS` or `FAIL_VIEW_SYMBOL` appears, inspect the captured stdout in `.codemap/cm-mcp.txt` (before deletion) to diagnose. The MCP initialize handshake details vary across SDK 0.x → 1.x; if the smoke fails because the SDK requires a different `protocolVersion` string or extra `initialized` notification, adjust the smoke script — not the production code.

- [ ] **Step 4: Final regression**

```bash
pnpm test
pnpm typecheck
```
Expected: **67 passed**, typecheck clean.

## Important

- Kill the server before reporting. The `kill $SERVER_PID` line in the smoke must run.
- The smoke writes a temp file to `.codemap/cm-mcp.txt` (project-local), not `/tmp`.

## Before You Begin

Questions? Particularly about the MCP SDK version or the stdio handshake.

## Your Job

Update README, commit, run smoke, run regression, report.

## Self-Review

- README documents all 6 endpoints + CLI section + MCP section with .mcp.json snippet.
- MCP smoke proves list_tools returns both tool names and view_symbol returns a result.
- 67 tests pass.
- typecheck clean.

## Report Format

- **Status:** DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT
- Smoke output (must show smoke OK or specific FAIL_X)
- pnpm test (67?)
- pnpm typecheck (clean?)
- `git log --oneline -3`
- `git status --short`

---

## Done When

- 67 tests passing (was 54 at M4 end; added: 3 server source + 3 mcp client + 4 view_symbol + 3 goto_definition).
- `pnpm typecheck` clean.
- MCP server starts via `pnpm --filter @codemap/mcp exec tsx src/main.ts`, `tools/list` returns `view_symbol` and `goto_definition`, a `tools/call` for `view_symbol` returns a non-error text payload, and the viewer (if open) auto-jumps thanks to the existing focus broadcast.
- README has Claude Code `.mcp.json` snippet.
- All commits on `feat/m1-server-skeleton`.
