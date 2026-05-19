# codemap M3: Web Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Browse to `http://127.0.0.1:7878/viewer` and see a left tree (repos → files → symbols) + right detail panel for the selected symbol, served from the existing M1 daemon.

**Architecture:** New `@codemap/viewer` package (Vite + React + TypeScript). Build output (`dist/`) is statically served by the M1 server at `/viewer`. Dev mode uses Vite's dev server with a proxy to the daemon's `/api`. Adds one new server endpoint (`GET /api/symbols?repo=NAME`) so the viewer can resolve symbol IDs to details without N+1 fetches.

**Tech Stack:** React 18, Vite 5, TypeScript 5, plus `@hono/node-server`'s static file middleware (`serveStatic` from `@hono/node-server/serve-static`) on the server side. No state library (React useState/useReducer is enough at this scale).

**Spec:** `docs/superpowers/specs/2026-05-12-codemap-design.md`
**Builds on:** `docs/superpowers/plans/2026-05-12-codemap-m1-server-skeleton.md` (M0+M1).

**Out of scope (later plans):** Watcher / WS live updates (M2), CLI focus events (M4), MCP tool drives viewer (M5), CrossRepoLinker visualization (M6), deep-link URL state, virtualized large trees, dark mode toggle.

---

## File Structure

```
codemap/
├── packages/
│   ├── server/
│   │   └── src/
│   │       ├── api.ts                         [modify — add /api/symbols, /viewer mount]
│   │       └── __tests__/api.test.ts          [modify — add 2 tests for /api/symbols]
│   └── viewer/                                [new package]
│       ├── package.json                       [new]
│       ├── tsconfig.json                      [new]
│       ├── tsconfig.node.json                 [new — Vite config tsc target]
│       ├── vite.config.ts                     [new — proxy + base]
│       ├── index.html                         [new]
│       └── src/
│           ├── main.tsx                       [new — React root mount]
│           ├── App.tsx                        [new — layout wiring tree + detail]
│           ├── api.ts                         [new — fetch wrappers + types]
│           ├── components/
│           │   ├── Tree.tsx                   [new — repo/file/symbol tree]
│           │   └── Detail.tsx                 [new — selected-symbol detail card]
│           └── styles.css                     [new — minimal layout/theme]
└── packages/core/src/
    └── graph-store.ts                         [modify — add getSymbolsByRepo helper]
```

Why a helper on GraphStore: today `getTree(repo)` returns `FileNode[]` whose `symbols` field is `SymbolId[]`. We need the **resolved Symbols for a repo** — looking those up by walking the tree and calling `getSymbol(id)` is one line, but the API handler's intent reads better with a single method (`store.getSymbolsByRepo(repo)`).

---

### Task 1: GraphStore.getSymbolsByRepo (TDD)

**Files:**
- Modify: `packages/core/src/graph-store.ts`
- Modify: `packages/core/src/__tests__/graph-store.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/core/src/__tests__/graph-store.test.ts` (inside the existing `describe('GraphStore', ...)` block, after the last `it(...)`):
```ts
  it('returns all symbols for a repo via getSymbolsByRepo', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    store.applyPatch({
      repo: 'manage',
      addedOrUpdated: {
        files: [{ repo: 'manage', path: 'src/order.ts', symbols: ['s2'] }],
        symbols: [{
          id: 's2', repo: 'manage', name: 'Order', kind: 'class',
          file: 'src/order.ts', line: 1, endLine: 5,
        }],
      },
      removed: { files: [], symbols: [] },
    });
    const symbols = store.getSymbolsByRepo('manage');
    const ids = symbols.map((s) => s.id).sort();
    expect(ids).toEqual(['s1', 's2']);
    expect(store.getSymbolsByRepo('unknown')).toEqual([]);
  });
```

- [ ] **Step 2: Run tests to confirm it fails**

```bash
pnpm test
```
Expected: `getSymbolsByRepo is not a function` (or similar). Failing case is the new one only.

- [ ] **Step 3: Implement the method**

In `packages/core/src/graph-store.ts`, add the method below `getAllRepos()` (still inside `class GraphStore`):
```ts
  getSymbolsByRepo(repo: RepoId): CodeSymbol[] {
    const keys = this.byRepo.get(repo);
    if (!keys) return [];
    const out: CodeSymbol[] = [];
    for (const key of keys) {
      const file = this.files.get(key);
      if (!file) continue;
      for (const symId of file.symbols) {
        const sym = this.symbols.get(symId);
        if (sym) out.push(sym);
      }
    }
    return out;
  }
```

- [ ] **Step 4: Run tests to confirm pass**

```bash
pnpm test
```
Expected: 16 passed (15 prior + 1 new).

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/graph-store.ts packages/core/src/__tests__/graph-store.test.ts
git commit -m "feat(core): GraphStore.getSymbolsByRepo"
```

---

### Task 2: API endpoint `GET /api/symbols?repo=NAME` (TDD)

**Files:**
- Modify: `packages/server/src/api.ts`
- Modify: `packages/server/src/__tests__/api.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/src/__tests__/api.test.ts` (inside the existing `describe('HTTP API', ...)` block):
```ts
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
```

- [ ] **Step 2: Run tests to confirm failure**

```bash
pnpm test
```
Expected: 2 new failures (route returns 404 — Hono default for unknown routes).

- [ ] **Step 3: Add the route in `api.ts`**

In `packages/server/src/api.ts`, add the new handler immediately after the existing `/api/tree` handler (still inside `buildApp`):
```ts
  app.get('/api/symbols', (c) => {
    const repo = c.req.query('repo');
    if (!repo) return c.json({ error: 'missing query param: repo' }, 400);
    const symbols = deps.store.getSymbolsByRepo(repo);
    return c.json({ repo, symbols });
  });
```

- [ ] **Step 4: Run tests to confirm pass**

```bash
pnpm test
```
Expected: 18 passed (16 prior + 2 new).

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/api.ts packages/server/src/__tests__/api.test.ts
git commit -m "feat(server): GET /api/symbols?repo=NAME"
```

---

### Task 3: Scaffold `@codemap/viewer` package

**Files:**
- Create: `packages/viewer/package.json`
- Create: `packages/viewer/tsconfig.json`
- Create: `packages/viewer/tsconfig.node.json`
- Create: `packages/viewer/vite.config.ts`
- Create: `packages/viewer/index.html`
- Modify: `packages/tsconfig.json` (add the new package to solution-level references)

- [ ] **Step 1: Create `packages/viewer/package.json`**

```json
{
  "name": "@codemap/viewer",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc -b && vite build",
    "dev": "vite",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^18.3.0",
    "react-dom": "^18.3.0"
  },
  "devDependencies": {
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.0",
    "typescript": "^5.5.0",
    "vite": "^5.4.0"
  }
}
```

- [ ] **Step 2: Create `packages/viewer/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "outDir": "dist",
    "rootDir": "src",
    "noEmit": false,
    "allowImportingTsExtensions": false,
    "isolatedModules": true
  },
  "include": ["src/**/*"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

Note: viewer must NOT inherit `module: NodeNext` from the base because Vite uses bundler resolution. We override both `module` and `moduleResolution`. We keep `composite: true` from the base for project references.

- [ ] **Step 3: Create `packages/viewer/tsconfig.node.json`**

This is the Vite-config-only tsconfig (a Vite convention).
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "allowSyntheticDefaultImports": true,
    "noEmit": false,
    "outDir": "dist-node",
    "rootDir": "."
  },
  "include": ["vite.config.ts"]
}
```

- [ ] **Step 4: Create `packages/viewer/vite.config.ts`**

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
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
```

The `base: '/viewer/'` makes production asset URLs prefixed correctly when served from the daemon's `/viewer` route. In dev (`pnpm --filter @codemap/viewer dev`) you open `http://localhost:5173/viewer/` instead.

- [ ] **Step 5: Create `packages/viewer/index.html`**

```html
<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>codemap viewer</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 6: Update solution references**

Modify `packages/tsconfig.json`:
```json
{
  "files": [],
  "references": [
    { "path": "core" },
    { "path": "server" },
    { "path": "viewer" }
  ]
}
```

- [ ] **Step 7: Install**

```bash
pnpm install
```
Expected: workspace recognizes `@codemap/viewer`, deps install cleanly.

- [ ] **Step 8: Commit (interim — no source yet)**

```bash
git add packages/viewer packages/tsconfig.json pnpm-lock.yaml
git commit -m "chore(viewer): scaffold @codemap/viewer with Vite + React"
```

---

### Task 4: API client + types

**Files:**
- Create: `packages/viewer/src/api.ts`

- [ ] **Step 1: Create the API client**

Create `packages/viewer/src/api.ts` with the exact content below. We re-declare types locally (rather than importing from `@codemap/core`) because viewer uses Bundler module resolution while core uses NodeNext — duplicating ~15 lines is cheaper than reconciling the two configs. We do NOT include a `health` method in M3; the viewer assumes the daemon is up and lets `fetch` errors bubble through `App.tsx`'s error state.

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

export interface TreeResponse {
  repo: string;
  files: FileNode[];
}

export interface SymbolsResponse {
  repo: string;
  symbols: CodeSymbol[];
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  tree: (repo: string) => getJson<TreeResponse>(`/api/tree?repo=${encodeURIComponent(repo)}`),
  symbols: (repo: string) => getJson<SymbolsResponse>(`/api/symbols?repo=${encodeURIComponent(repo)}`),
};
```

- [ ] **Step 2: Commit**

```bash
git add packages/viewer/src/api.ts
git commit -m "feat(viewer): API client + response types"
```

---

### Task 5: Tree, Detail, App components

**Files:**
- Create: `packages/viewer/src/components/Tree.tsx`
- Create: `packages/viewer/src/components/Detail.tsx`
- Create: `packages/viewer/src/App.tsx`
- Create: `packages/viewer/src/main.tsx`
- Create: `packages/viewer/src/styles.css`

- [ ] **Step 1: Create `Tree.tsx`**

```tsx
import { useState } from 'react';
import type { CodeSymbol, FileNode } from '../api.js';

interface TreeProps {
  repo: string;
  files: FileNode[];
  symbolsById: Map<string, CodeSymbol>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function Tree(props: TreeProps): JSX.Element {
  return (
    <div className="tree" aria-label={`tree for ${props.repo}`}>
      <div className="tree-repo">{props.repo}</div>
      <ul className="tree-files">
        {props.files.map((f) => (
          <FileRow
            key={`${props.repo}#${f.path}`}
            file={f}
            symbolsById={props.symbolsById}
            selectedId={props.selectedId}
            onSelect={props.onSelect}
          />
        ))}
      </ul>
    </div>
  );
}

interface FileRowProps {
  file: FileNode;
  symbolsById: Map<string, CodeSymbol>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function FileRow(props: FileRowProps): JSX.Element {
  const [open, setOpen] = useState(true);
  return (
    <li className="tree-file">
      <button className="tree-file-row" onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {props.file.path}
      </button>
      {open && (
        <ul className="tree-symbols">
          {props.file.symbols.map((id) => {
            const sym = props.symbolsById.get(id);
            if (!sym) return null;
            const active = props.selectedId === id;
            return (
              <li key={id}>
                <button
                  className={`tree-symbol${active ? ' active' : ''}`}
                  onClick={() => props.onSelect(id)}
                >
                  <span className={`badge badge-${sym.kind}`}>{sym.kind}</span> {sym.name}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
```

- [ ] **Step 2: Create `Detail.tsx`**

```tsx
import type { CodeSymbol } from '../api.js';

interface DetailProps {
  symbol: CodeSymbol | null;
}

export function Detail(props: DetailProps): JSX.Element {
  if (!props.symbol) {
    return (
      <div className="detail detail-empty" role="status">
        선택된 심볼이 없습니다. 좌측 트리에서 항목을 클릭하세요.
      </div>
    );
  }
  const s = props.symbol;
  return (
    <div className="detail">
      <h2>{s.name}</h2>
      <dl>
        <dt>kind</dt>
        <dd><span className={`badge badge-${s.kind}`}>{s.kind}</span></dd>
        <dt>repo</dt>
        <dd>{s.repo}</dd>
        <dt>file</dt>
        <dd><code>{s.file}</code></dd>
        <dt>lines</dt>
        <dd>{s.line}–{s.endLine}</dd>
        <dt>id</dt>
        <dd><code className="symbol-id">{s.id}</code></dd>
      </dl>
    </div>
  );
}
```

- [ ] **Step 3: Create `App.tsx`**

```tsx
import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import type { CodeSymbol, FileNode } from './api.js';
import { Tree } from './components/Tree.js';
import { Detail } from './components/Detail.js';

const DEFAULT_REPO = new URLSearchParams(window.location.search).get('repo') ?? 'mini';

export function App(): JSX.Element {
  const [repo] = useState<string>(DEFAULT_REPO);
  const [files, setFiles] = useState<FileNode[] | null>(null);
  const [symbols, setSymbols] = useState<CodeSymbol[] | null>(null);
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
        setSymbols(s.symbols);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const symbolsById = useMemo(() => {
    const m = new Map<string, CodeSymbol>();
    for (const s of symbols ?? []) m.set(s.id, s);
    return m;
  }, [symbols]);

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

- [ ] **Step 4: Create `main.tsx`**

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App.js';

const root = document.getElementById('root');
if (!root) throw new Error('root element missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

- [ ] **Step 5: Create `styles.css`**

```css
:root {
  --bg: #fafafa;
  --panel: #ffffff;
  --border: #e5e7eb;
  --text: #1f2937;
  --muted: #6b7280;
  --accent: #2563eb;
  --active: #dbeafe;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Apple SD Gothic Neo", sans-serif;
  font-size: 14px;
  color: var(--text);
  background: var(--bg);
}
* { box-sizing: border-box; }
body, html, #root { margin: 0; padding: 0; height: 100%; }

.layout { display: flex; flex-direction: column; height: 100vh; }
.header {
  border-bottom: 1px solid var(--border); padding: 8px 16px; background: var(--panel);
}
.muted { color: var(--muted); }
.error { color: #b91c1c; padding: 8px; }

.main { flex: 1; display: grid; grid-template-columns: minmax(240px, 320px) 1fr; min-height: 0; }
.pane { overflow: auto; background: var(--panel); }
.pane-tree { border-right: 1px solid var(--border); padding: 8px; }
.pane-detail { padding: 16px; }

.tree-repo { font-weight: 600; padding: 4px 0 8px; }
.tree-files, .tree-symbols { list-style: none; padding: 0; margin: 0; }
.tree-symbols { padding-left: 16px; }
.tree-file-row, .tree-symbol {
  width: 100%; text-align: left; background: transparent; border: 0;
  padding: 4px 6px; border-radius: 4px; cursor: pointer; color: inherit; font: inherit;
}
.tree-file-row:hover, .tree-symbol:hover { background: #f3f4f6; }
.tree-symbol.active { background: var(--active); color: var(--accent); }

.badge {
  display: inline-block; padding: 0 6px; border-radius: 999px;
  font-size: 11px; line-height: 18px; margin-right: 6px; color: white;
}
.badge-class     { background: #2563eb; }
.badge-function  { background: #16a34a; }
.badge-method    { background: #9333ea; }
.badge-interface { background: #ea580c; }
.badge-enum      { background: #db2777; }

.detail h2 { margin: 0 0 12px; }
.detail dl { display: grid; grid-template-columns: 80px 1fr; row-gap: 4px; column-gap: 8px; margin: 0; }
.detail dt { color: var(--muted); }
.detail dd { margin: 0; }
.symbol-id { font-size: 12px; color: var(--muted); word-break: break-all; }
.detail-empty { color: var(--muted); }
```

- [ ] **Step 6: Build the viewer**

```bash
pnpm --filter @codemap/viewer build
```
Expected: `packages/viewer/dist/` appears with `index.html` + assets under `dist/assets/`. The asset URLs in `index.html` should start with `/viewer/`.

If the build errors on TS, fix the minimal annotation (don't disable strict). Most likely error: `JSX.Element` namespace — add `import type {} from 'react/jsx-runtime'` or import `ReactElement` and use that.

- [ ] **Step 7: Commit**

```bash
git add packages/viewer/src packages/viewer/dist
git commit -m "feat(viewer): tree + detail panel + app shell"
```

Note: we commit `dist/` so the server can serve it without a separate build step in fresh checkouts. (This is unusual, but for a local dev tool that may be installed via `git clone + pnpm install` we accept it. Revisit in M7 when packaging.)

---

### Task 6: Server mounts `/viewer` static + dev proxy fix

**Files:**
- Modify: `packages/server/src/api.ts`
- Modify: `packages/server/package.json` (new dependency)

- [ ] **Step 1: Add dependency**

Edit `packages/server/package.json` dependencies — `@hono/node-server` is already there. Add nothing new; we use `serveStatic` from `@hono/node-server/serve-static`.

If `@hono/node-server` version doesn't export `serveStatic`, instead add `"hono": "^4.5.0"` (already there) and use Hono's `serveStatic` via dynamic file reads (fallback). Confirm first that `import { serveStatic } from '@hono/node-server/serve-static'` resolves.

- [ ] **Step 2: Mount the viewer route**

In `packages/server/src/api.ts`, at the top add:
```ts
import { serveStatic } from '@hono/node-server/serve-static';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
```

Inside `buildApp`, AFTER the existing handlers, BEFORE `return app`, add:
```ts
  // Serve the built viewer at /viewer.
  // From packages/server/dist/api.js, viewer dist sits at ../../viewer/dist.
  // From packages/server/src/api.ts (tsx/dev), the same relative path applies.
  const here = dirname(fileURLToPath(import.meta.url));
  const viewerRoot = resolve(here, '..', '..', 'viewer', 'dist');
  app.use(
    '/viewer/*',
    serveStatic({ root: viewerRoot, rewriteRequestPath: (p) => p.replace(/^\/viewer/, '') }),
  );
  app.get('/viewer', (c) => c.redirect('/viewer/'));
```

If `serveStatic` requires `root` to be a relative-to-cwd path (some Hono adapters do), pass an absolute path with `root: viewerRoot` — `@hono/node-server`'s static middleware accepts both forms in recent versions.

- [ ] **Step 3: Manually verify build serves**

```bash
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json" &
SERVER_PID=$!
sleep 2
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:7878/viewer/
curl -s http://127.0.0.1:7878/viewer/ | grep -q '<div id="root"></div>' && echo "INDEX OK" || echo "INDEX FAIL"
kill $SERVER_PID
```
Expected: `200` then `INDEX OK`.

The `.codemap/demo.json` file already exists from M1's manual smoke. If it doesn't (fresh checkout), recreate it:
```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
```

- [ ] **Step 4: Run tests (no new tests yet, just regression)**

```bash
pnpm test
```
Expected: 18 passed.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/api.ts
git commit -m "feat(server): serve viewer static at /viewer"
```

---

### Task 7: Smoke test in browser + README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Run the server and view in browser**

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json"
```

In a browser open `http://127.0.0.1:7878/viewer/` (or `http://127.0.0.1:7878/viewer` — the redirect handles it).

Expected screen:
- Header strip: `codemap · repo: mini`
- Left pane: `mini` (repo name) → `▾ src/user.ts` (file) → 5 symbol rows with colored kind badges (class User, method constructor, method greet, function makeUser, interface UserInface).
- Right pane: empty state message until a symbol is clicked. Click `User` → right pane shows kind/repo/file/lines/id.

If the page is blank or shows raw text, hit `Cmd+Shift+R` (force-reload). If asset URLs 404, the `base: '/viewer/'` setting in Vite config didn't propagate — rebuild viewer.

Kill the server with `Ctrl+C` when done.

- [ ] **Step 2: Update `README.md`**

Replace the entire file content with:

````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M3 (Web Viewer)** 단계입니다.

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
- `http://127.0.0.1:7878/viewer/` — 트리 + 디테일 패널
- `http://127.0.0.1:7878/healthz` — JSON 상태
- `http://127.0.0.1:7878/api/tree?repo=mini` — 파일/심볼 JSON

## 뷰어 개발 모드 (Vite dev server)

서버를 띄운 채로 다른 터미널에서:
```bash
pnpm --filter @codemap/viewer dev
```

브라우저: `http://localhost:5173/viewer/`. Vite가 `/api/*`를 `127.0.0.1:7878`로 프록시합니다.

## 다음 단계

- M2 Watcher + 증분 인덱스
- M4 CLI (`codemap` 바이너리)
- M5 MCP server
- M6 Cross-repo linker
- M7 배포/문서

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
````

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: README updated for M3 web viewer"
```

---

## Final Verification

- [ ] **Step 1: Full test suite**

```bash
pnpm test
```
Expected: 18 passed.

- [ ] **Step 2: Typecheck across all packages**

```bash
pnpm typecheck
```
Expected: clean.

- [ ] **Step 3: Viewer build is fresh**

```bash
pnpm --filter @codemap/viewer build
```
Expected: `packages/viewer/dist/index.html` regenerated; assets present under `dist/assets/`.

- [ ] **Step 4: One-shot smoke loop (server + /viewer + /api)**

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json" &
SERVER_PID=$!
sleep 2
curl -fs http://127.0.0.1:7878/healthz | grep -q '"status":"ok"' || { echo FAIL_HEALTH; kill $SERVER_PID; exit 1; }
curl -fs 'http://127.0.0.1:7878/api/tree?repo=mini' | grep -q '"path":"src/user.ts"' || { echo FAIL_TREE; kill $SERVER_PID; exit 1; }
curl -fs 'http://127.0.0.1:7878/api/symbols?repo=mini' | grep -q '"name":"User"' || { echo FAIL_SYMBOLS; kill $SERVER_PID; exit 1; }
curl -fs http://127.0.0.1:7878/viewer/ | grep -q '<div id="root"></div>' || { echo FAIL_VIEWER; kill $SERVER_PID; exit 1; }
kill $SERVER_PID
echo "smoke OK"
```
Expected: `smoke OK`.

- [ ] **Step 5: Commit any trailing cleanup**

If steps 1–4 trigger any dirty state:
```bash
git status --short
git commit -am "chore: M3 final cleanup"
```

---

## Done When

- 4 endpoints respond cleanly (`/healthz`, `/api/tree`, `/api/symbols`, `/viewer/`).
- Browser at `http://127.0.0.1:7878/viewer/` shows 1 repo, 1 file, 5 symbols; clicking a symbol fills the right panel.
- `pnpm test` 18 passed; `pnpm typecheck` clean; smoke loop prints `smoke OK`.
- All commits on `feat/m1-server-skeleton` (we keep using this branch — rename or new branch optional).
