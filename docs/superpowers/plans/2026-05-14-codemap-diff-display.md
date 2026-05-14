# codemap: Diff Display in Detail Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Claude Code (or anyone) edits a file in a watched repo, the viewer's right detail panel shows a git-style line diff (green added / red removed lines) underneath the symbol metadata.

**Architecture:** A new `SourceCache` keeps a per-file `Map<repo#path, source>` in memory. Bootstrap loads every file once; the watcher's `onBatch` re-reads only the changed files, asks `jsdiff` for `structuredPatch` hunks against the cached old source, updates the cache, and broadcasts the diffs along with the existing patch. Viewer receives `{ type: 'patch', patch, diffs }` and renders the diffs for the currently-selected symbol's file. As a side benefit, the cross-repo linker's per-batch refresh now reads from the cache instead of re-walking the filesystem — fixing the M6 follow-up.

**Tech Stack:** `diff` npm package (jsdiff `structuredPatch`) on the server; plain React + CSS on the viewer. No new core dependencies; viewer reuses existing styling tokens.

**Spec / origin:** User request 2026-05-14 (빨간 박스 밑에 CC 수정 diff). Memory: `codemap-diff-display-backlog` + `codemap-m6-followups`.
**Builds on:** M1 (server) + M2 (watcher + WS) + M3 (viewer) + M5 (source endpoint) + M6 (cross-repo).

**Out of scope (later plans):**
- WS broadcast of `{ type: 'edges', edges }` (M6 follow-up #1) — kept for a separate small plan.
- Diff for file additions / deletions (only modified files emit hunks in v1; added/removed files just update the tree as before).
- Word-level / inline highlighting (line-level only).
- Persisting diffs beyond the latest one per file (each batch overwrites the prior diff for that file).
- Default-glob refactor for monorepos (separate `codemap-default-glob-monorepo` memory).

---

## File Structure

```
codemap/
├── packages/
│   ├── core/src/
│   │   ├── types.ts                              [modify — add DiffHunk + FileDiff]
│   │   └── __tests__/                            [no changes — types-only]
│   ├── server/
│   │   ├── package.json                          [modify — add `diff` + `@types/diff`]
│   │   └── src/
│   │       ├── source-cache.ts                   [new — Map<repo#path, source>]
│   │       ├── diff-compute.ts                   [new — computeFileDiff()]
│   │       ├── main.ts                           [modify — own SourceCache; emit diffs]
│   │       └── __tests__/
│   │           ├── source-cache.test.ts          [new]
│   │           └── diff-compute.test.ts          [new]
│   └── viewer/src/
│       ├── api.ts                                [modify — DiffHunk + FileDiff types]
│       ├── ws-client.ts                          [modify — PatchMessage gains diffs?]
│       ├── components/DiffHunks.tsx              [new — renders hunks for one file]
│       ├── components/Detail.tsx                 [modify — pass + render diffs]
│       ├── App.tsx                               [modify — track diffs from WS]
│       └── styles.css                            [modify — .diff/.diff-add/.diff-remove]
```

Why `SourceCache` is its own module: it serves two consumers (diff computation and cross-repo linker) and benefits from being unit-testable independently of either. It also documents the in-memory source-of-truth assumption.

Why `diff-compute.ts` is its own module: pure transformation, no I/O — easy to test with two strings → expected hunks. Keeps `main.ts` thin.

---

### Task 1: SourceCache (TDD)

**Files:**
- Create: `packages/server/src/source-cache.ts`
- Create: `packages/server/src/__tests__/source-cache.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/server/src/__tests__/source-cache.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { SourceCache } from '../source-cache.js';

describe('SourceCache', () => {
  it('stores and retrieves source by repo+file', () => {
    const c = new SourceCache();
    c.set('manage-fe', 'src/a.ts', 'export const a = 1;');
    expect(c.get('manage-fe', 'src/a.ts')).toBe('export const a = 1;');
    expect(c.get('manage-fe', 'src/b.ts')).toBeUndefined();
    expect(c.get('other', 'src/a.ts')).toBeUndefined();
  });

  it('deletes entries and survives missing keys', () => {
    const c = new SourceCache();
    c.set('r', 'x.ts', 'one');
    c.delete('r', 'x.ts');
    expect(c.get('r', 'x.ts')).toBeUndefined();
    expect(() => c.delete('r', 'nope.ts')).not.toThrow();
  });

  it('rawFilesForRepo returns every cached entry for a repo as RawFile', () => {
    const c = new SourceCache();
    c.set('be', 'src/A.kt', 'class A {}');
    c.set('be', 'src/B.kt', 'class B {}');
    c.set('fe', 'src/u.ts', 'export const x = 1;');
    const beFiles = c.rawFilesForRepo('be', 'kotlin').sort((a, b) => a.file.localeCompare(b.file));
    expect(beFiles).toEqual([
      { repo: 'be', file: 'src/A.kt', lang: 'kotlin', source: 'class A {}' },
      { repo: 'be', file: 'src/B.kt', lang: 'kotlin', source: 'class B {}' },
    ]);
    expect(c.rawFilesForRepo('missing', 'ts')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures (`Failed to resolve import '../source-cache.js'`).

- [ ] **Step 3: Implement `source-cache.ts`**

Create `packages/server/src/source-cache.ts`:
```ts
import type { RawFile } from './cross-repo.js';

export class SourceCache {
  // Key: `${repo}#${file}` → source string.
  private byKey = new Map<string, string>();

  set(repo: string, file: string, source: string): void {
    this.byKey.set(`${repo}#${file}`, source);
  }

  get(repo: string, file: string): string | undefined {
    return this.byKey.get(`${repo}#${file}`);
  }

  delete(repo: string, file: string): void {
    this.byKey.delete(`${repo}#${file}`);
  }

  rawFilesForRepo(repo: string, lang: 'ts' | 'kotlin'): RawFile[] {
    const prefix = `${repo}#`;
    const out: RawFile[] = [];
    for (const [key, source] of this.byKey) {
      if (!key.startsWith(prefix)) continue;
      const file = key.slice(prefix.length);
      out.push({ repo, file, lang, source });
    }
    return out;
  }
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **82 passed** (79 prior + 3 new).

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/source-cache.ts packages/server/src/__tests__/source-cache.test.ts
git commit -m "feat(server): SourceCache (in-memory per-file source store)"
```

---

### Task 2: `diff` library + `DiffHunk` / `FileDiff` types + `computeFileDiff` (TDD)

**Files:**
- Modify: `packages/server/package.json` — add `diff` + `@types/diff`
- Modify: `packages/core/src/types.ts` — add types
- Create: `packages/server/src/diff-compute.ts`
- Create: `packages/server/src/__tests__/diff-compute.test.ts`

- [ ] **Step 1: Add deps**

Edit `packages/server/package.json`:
- dependencies: add `"diff": "^5.2.0"`
- devDependencies: add `"@types/diff": "^5.2.0"`

Run:
```bash
pnpm install
```

- [ ] **Step 2: Add types to core**

In `packages/core/src/types.ts`, append:
```ts
export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];  // each line prefixed with ' '/'+'/'-'
}

export interface FileDiff {
  repo: string;
  file: string;
  hunks: DiffHunk[];
}
```

- [ ] **Step 3: Write the failing test**

Create `packages/server/src/__tests__/diff-compute.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { computeFileDiff } from '../diff-compute.js';

describe('computeFileDiff', () => {
  it('produces a hunk for a single-line replacement', () => {
    const oldSrc = 'export const a = 1;\nexport const b = 2;\n';
    const newSrc = 'export const a = 1;\nexport const b = 99;\n';
    const fd = computeFileDiff('r', 'src/u.ts', oldSrc, newSrc);
    expect(fd.repo).toBe('r');
    expect(fd.file).toBe('src/u.ts');
    expect(fd.hunks.length).toBeGreaterThan(0);
    const lines = fd.hunks.flatMap((h) => h.lines);
    expect(lines.some((l) => l.startsWith('-') && l.includes('b = 2'))).toBe(true);
    expect(lines.some((l) => l.startsWith('+') && l.includes('b = 99'))).toBe(true);
  });

  it('returns no hunks when sources are identical', () => {
    const fd = computeFileDiff('r', 'src/u.ts', 'same\n', 'same\n');
    expect(fd.hunks).toEqual([]);
  });

  it('treats undefined old source as a full-file addition', () => {
    const fd = computeFileDiff('r', 'src/u.ts', undefined, 'one\ntwo\n');
    expect(fd.hunks.length).toBe(1);
    const lines = fd.hunks[0]!.lines;
    expect(lines.some((l) => l === '+one')).toBe(true);
    expect(lines.some((l) => l === '+two')).toBe(true);
    expect(fd.hunks[0]!.oldStart).toBe(0);
    expect(fd.hunks[0]!.oldLines).toBe(0);
  });
});
```

- [ ] **Step 4: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures (`Failed to resolve import '../diff-compute.js'`).

- [ ] **Step 5: Implement `diff-compute.ts`**

Create `packages/server/src/diff-compute.ts`:
```ts
import { structuredPatch } from 'diff';
import type { DiffHunk, FileDiff } from '@codemap/core';

export function computeFileDiff(
  repo: string,
  file: string,
  oldSource: string | undefined,
  newSource: string,
): FileDiff {
  const oldText = oldSource ?? '';
  if (oldText === newSource) {
    return { repo, file, hunks: [] };
  }
  // structuredPatch returns { hunks: [{ oldStart, oldLines, newStart, newLines, lines }] }.
  const patch = structuredPatch(file, file, oldText, newSource, '', '', { context: 3 });
  const hunks: DiffHunk[] = patch.hunks.map((h) => ({
    oldStart: h.oldStart,
    oldLines: h.oldLines,
    newStart: h.newStart,
    newLines: h.newLines,
    lines: h.lines,
  }));
  return { repo, file, hunks };
}
```

- [ ] **Step 6: Run to confirm pass**

```bash
pnpm test
```
Expected: **85 passed** (82 + 3).

- [ ] **Step 7: Commit**

```bash
git add packages/server/package.json pnpm-lock.yaml packages/core/src/types.ts \
  packages/server/src/diff-compute.ts packages/server/src/__tests__/diff-compute.test.ts
git commit -m "feat(server): computeFileDiff via jsdiff structuredPatch"
```

---

### Task 3: Wire SourceCache + diffs into `main.ts`

**Files:**
- Modify: `packages/server/src/main.ts`

The cache bootstraps from `loadRawFiles`. On each watcher batch, the changed-file loop reads new content from disk, asks the cache for the old version, computes a `FileDiff`, updates the cache, and accumulates the diffs. The cross-repo refresh is rewritten to use the cache (`rawFilesForRepo` per repo) instead of `loadRawFiles` — fixing the M6 perf follow-up. The broadcast becomes `{ type: 'patch', patch, diffs }`.

- [ ] **Step 1: Read the current `main.ts`**

Run `cat packages/server/src/main.ts` and identify three regions:
- Imports.
- The bootstrap block that populates the store from `indexRepoBootstrap`.
- The watcher `onBatch` callback.

- [ ] **Step 2: Add imports**

Add at the top (alongside existing imports):
```ts
import { SourceCache } from './source-cache.js';
import { computeFileDiff } from './diff-compute.js';
import type { FileDiff } from '@codemap/core';
```

- [ ] **Step 3: Initialize the cache during bootstrap**

After the existing `loadRawFiles(config)` call that runs the cross-repo linker, populate the cache from those same raw files. Replace:
```ts
  const crossRepoEnabled = config.crossRepo?.enabled !== false;
  if (crossRepoEnabled) {
    const rawFiles = await loadRawFiles(config);
    const edges = findCrossRepoEdges(rawFiles);
    store.setEdges(edges);
    log.info({ edges: edges.length }, 'cross-repo linker');
  } else {
    log.info('cross-repo disabled via config');
  }
```
with:
```ts
  // Always populate the SourceCache at bootstrap — diff display + cross-repo linker share it.
  const sourceCache = new SourceCache();
  const bootstrapRawFiles = await loadRawFiles(config);
  for (const f of bootstrapRawFiles) sourceCache.set(f.repo, f.file, f.source);
  log.info({ files: bootstrapRawFiles.length }, 'source cache populated');

  const crossRepoEnabled = config.crossRepo?.enabled !== false;
  if (crossRepoEnabled) {
    const edges = findCrossRepoEdges(bootstrapRawFiles);
    store.setEdges(edges);
    log.info({ edges: edges.length }, 'cross-repo linker');
  } else {
    log.info('cross-repo disabled via config');
  }
```

- [ ] **Step 4: Compute diffs + update cache inside `onBatch`**

Find the `onBatch` callback. Inside the `try` block, AFTER the existing `await incrementalIndex(repo, store, batch.changed, batch.removed)` call but BEFORE `store.applyPatch(patch)`, we need to compute diffs.

Replace the whole onBatch contents with:
```ts
    onBatch: async (batch) => {
      const repo = config.repos.find((r) => r.name === batch.repo);
      if (!repo) return;
      try {
        // Compute file diffs by comparing new disk content against cache (old).
        const diffs: FileDiff[] = [];
        for (const rel of batch.changed) {
          let newSource: string;
          try {
            newSource = await readFile(join(repo.path, rel), 'utf8');
          } catch {
            continue;
          }
          const oldSource = sourceCache.get(repo.name, rel);
          const fd = computeFileDiff(repo.name, rel, oldSource, newSource);
          if (fd.hunks.length > 0) diffs.push(fd);
          sourceCache.set(repo.name, rel, newSource);
        }
        for (const rel of batch.removed) {
          sourceCache.delete(repo.name, rel);
        }

        const patch = await incrementalIndex(repo, store, batch.changed, batch.removed);
        store.applyPatch(patch);
        broadcaster.broadcast({ type: 'patch', patch, diffs });
        log.info({
          repo: batch.repo,
          changed: batch.changed.length,
          removed: batch.removed.length,
          addedSymbols: patch.addedOrUpdated.symbols.length,
          removedSymbols: patch.removed.symbols.length,
          diffs: diffs.length,
        }, 'incremental patch');

        // Recompute cross-repo edges from the cache (cheap — no fs re-walk).
        if (crossRepoEnabled) {
          const repoFiles = config.repos.flatMap((r) => sourceCache.rawFilesForRepo(r.name, r.lang));
          const refreshed = findCrossRepoEdges(repoFiles);
          store.setEdges(refreshed);
          log.info({ edges: refreshed.length }, 'cross-repo refresh');
        }
      } catch (err) {
        log.error({ err, repo: batch.repo }, 'incremental index failed');
      }
    },
```

Two effects: each batch now broadcasts diffs in the patch message, and the cross-repo refresh reuses the cache instead of re-walking the filesystem.

- [ ] **Step 5: Run tests + typecheck**

```bash
pnpm test
pnpm typecheck
```
Expected: **85 passed**, typecheck clean. No new server tests in this task — coverage is via the existing patch flow plus the dedicated source-cache + diff-compute unit tests.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/main.ts
git commit -m "feat(server): wire SourceCache; broadcast diffs in patch; cache-backed edge refresh"
```

---

### Task 4: Viewer types + WS client updates

**Files:**
- Modify: `packages/viewer/src/api.ts`
- Modify: `packages/viewer/src/ws-client.ts`

- [ ] **Step 1: Extend `api.ts`**

In `packages/viewer/src/api.ts`, append after the existing `CrossRepoResponse` interface:
```ts
export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface FileDiff {
  repo: string;
  file: string;
  hunks: DiffHunk[];
}
```

- [ ] **Step 2: Update `ws-client.ts`**

Replace the entire `packages/viewer/src/ws-client.ts` with:
```ts
import { useEffect, useRef } from 'react';
import type { CodeSymbol, FileDiff, GraphPatch } from './api.js';

export interface PatchMessage {
  type: 'patch';
  patch: GraphPatch;
  diffs?: FileDiff[];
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
  onPatch: (patch: GraphPatch, diffs: FileDiff[]) => void;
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
          if (parsed.type === 'patch') ref.current.onPatch(parsed.patch, parsed.diffs ?? []);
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
      ws.onerror = () => { /* close handler runs */ };
    }

    connect();

    return () => {
      closed = true;
      if (ws) ws.close();
    };
  }, []);
}
```

The `onPatch` handler signature now takes `(patch, diffs)`. App.tsx will adapt in Task 6.

- [ ] **Step 3: Commit**

```bash
git add packages/viewer/src/api.ts packages/viewer/src/ws-client.ts
git commit -m "feat(viewer): WS protocol carries FileDiff[] with patch messages"
```

---

### Task 5: `DiffHunks` component

**Files:**
- Create: `packages/viewer/src/components/DiffHunks.tsx`
- Modify: `packages/viewer/src/styles.css`

- [ ] **Step 1: Create `DiffHunks.tsx`**

Create `packages/viewer/src/components/DiffHunks.tsx`:
```tsx
import type { CodeSymbol, FileDiff } from '../api.js';

interface Props {
  symbol: CodeSymbol;
  diffs: FileDiff[];
}

export function DiffHunks(props: Props) {
  // Show only diffs whose file matches the currently-selected symbol's file.
  const relevant = props.diffs.filter(
    (d) => d.repo === props.symbol.repo && d.file === props.symbol.file,
  );
  if (relevant.length === 0) return null;

  return (
    <section className="diff" aria-label="recent file diff">
      <h3>Latest changes</h3>
      {relevant.map((d, di) => (
        <div className="diff-file" key={`${di}-${d.file}`}>
          {d.hunks.map((h, hi) => (
            <pre className="diff-hunk" key={`${hi}-${h.newStart}`}>
              <div className="diff-hunk-header" aria-hidden="true">
                @@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@
              </div>
              {h.lines.map((line, li) => {
                const cls = line.startsWith('+')
                  ? 'diff-add'
                  : line.startsWith('-')
                  ? 'diff-remove'
                  : 'diff-ctx';
                return (
                  <div className={`diff-line ${cls}`} key={li}>{line}</div>
                );
              })}
            </pre>
          ))}
        </div>
      ))}
    </section>
  );
}
```

- [ ] **Step 2: Append styles**

Append to `packages/viewer/src/styles.css`:
```css
.diff { margin-top: 24px; }
.diff h3 { margin: 0 0 8px; font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.diff-file { display: flex; flex-direction: column; gap: 8px; }
.diff-hunk { margin: 0; padding: 6px 0; background: #f9fafb; border: 1px solid var(--border); border-radius: 4px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.5; }
.diff-hunk-header { color: #6b7280; padding: 0 8px 4px; border-bottom: 1px dashed var(--border); margin-bottom: 4px; }
.diff-line { padding: 0 8px; white-space: pre; }
.diff-add { background: #ecfdf5; color: #047857; }
.diff-remove { background: #fef2f2; color: #b91c1c; }
.diff-ctx { color: var(--muted); }
```

- [ ] **Step 3: Commit**

```bash
git add packages/viewer/src/components/DiffHunks.tsx packages/viewer/src/styles.css
git commit -m "feat(viewer): DiffHunks component + styles"
```

---

### Task 6: Wire diffs into `Detail` + `App.tsx`

**Files:**
- Modify: `packages/viewer/src/components/Detail.tsx`
- Modify: `packages/viewer/src/App.tsx`

- [ ] **Step 1: Update `Detail.tsx`**

Replace `packages/viewer/src/components/Detail.tsx` with:
```tsx
import type { CodeSymbol, CrossRepoEdge, FileDiff } from '../api.js';
import { CrossRepoEdges } from './CrossRepoEdges.js';
import { DiffHunks } from './DiffHunks.js';

interface DetailProps {
  symbol: CodeSymbol | null;
  edges: CrossRepoEdge[];
  diffs: FileDiff[];
}

export function Detail(props: DetailProps) {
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
      <CrossRepoEdges symbol={s} edges={props.edges} />
      <DiffHunks symbol={s} diffs={props.diffs} />
    </div>
  );
}
```

- [ ] **Step 2: Update `App.tsx`**

Open `packages/viewer/src/App.tsx`. Three edits:

1. Add `FileDiff` to the type import line that already imports CodeSymbol/FileNode/GraphPatch/CrossRepoEdge:
```tsx
import type { CodeSymbol, FileNode, GraphPatch, CrossRepoEdge, FileDiff } from './api.js';
```

2. Add a new state slot beside `edges`:
```tsx
  const [diffs, setDiffs] = useState<FileDiff[]>([]);
```

3. Change the existing `useLivePatches({ onPatch, onFocus: ... })` call. The new `onPatch` signature is `(patch, diffs) => void` — merge incoming diffs into state, replacing prior diffs for the same files. Find the current `onPatch` callback (defined with `useCallback`) and replace it with:
```tsx
  const onPatch = useCallback((patch: GraphPatch, incomingDiffs: FileDiff[]) => {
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
    if (incomingDiffs.length > 0) {
      setDiffs((prev) => {
        const byKey = new Map<string, FileDiff>();
        for (const d of prev) byKey.set(`${d.repo}#${d.file}`, d);
        for (const d of incomingDiffs) byKey.set(`${d.repo}#${d.file}`, d);
        return [...byKey.values()];
      });
    }
  }, [repo]);
```

4. Pass `diffs` into `<Detail>`. Change the existing `<Detail symbol={selected} edges={edges} />` to:
```tsx
        <section className="pane pane-detail">
          <Detail symbol={selected} edges={edges} diffs={diffs} />
        </section>
```

- [ ] **Step 3: Build viewer + run tests**

```bash
pnpm --filter @codemap/viewer build
pnpm test
pnpm typecheck
```
Expected: build succeeds with new asset hash, **85 passed**, typecheck clean.

- [ ] **Step 4: Commit (including rebuilt dist)**

```bash
git add packages/viewer/src packages/viewer/dist
git commit -m "feat(viewer): show file diff hunks in Detail panel"
```

---

### Task 7: README + final end-to-end smoke

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace `README.md`**

Write the file with the content below. Outer 4-backtick fence is only for this prompt — write only the inner markdown.

`````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **diff display** 단계까지 완료.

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

## 서버 실행 + 뷰어 열기 (단일 레포 데모)

```bash
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json"
```

브라우저: `http://127.0.0.1:7878/viewer/?repo=mini`

심볼 클릭 → 우측 디테일 패널에 메타데이터 + (선택 심볼 파일에 cross-repo 엣지 있으면) Cross-repo edges + (해당 파일에 최근 수정 있으면) Latest changes (git-style diff hunks).

## 서버 실행 + 뷰어 열기 (BE↔FE 데모)

```bash
mkdir -p .codemap
cat > .codemap/pair.json <<EOF
{
  "workspace": "be-fe-pair",
  "port": 7878,
  "repos": [
    { "name": "be", "path": "$(pwd)/fixtures/mini-be-fe-pair/be", "lang": "kotlin" },
    { "name": "fe", "path": "$(pwd)/fixtures/mini-be-fe-pair/fe", "lang": "ts" }
  ]
}
EOF
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/pair.json"
```

브라우저: `http://127.0.0.1:7878/viewer/?repo=fe`

## Diff display 동작 (간단 데모)

1. 위 단일 레포 데모를 띄움 + 브라우저 `?repo=mini` 열고 트리에서 `User` 클래스 선택.
2. 다른 터미널에서 `echo '// trigger change' >> fixtures/mini-ts/src/user.ts` 실행.
3. 1초 안에 우측 패널 하단에 "Latest changes" 섹션이 등장하고 추가된 라인이 초록색으로 보임.
4. 정리: `sed -i '' -e '/^\/\/ trigger change$/d' fixtures/mini-ts/src/user.ts`

## 엔드포인트

- `http://127.0.0.1:7878/viewer/?repo=NAME` — 뷰어
- `http://127.0.0.1:7878/healthz` — 상태
- `http://127.0.0.1:7878/api/tree?repo=NAME` — 파일/심볼 ID
- `http://127.0.0.1:7878/api/symbols?repo=NAME` — 심볼 상세
- `http://127.0.0.1:7878/api/source?id=ID` — 정의 슬라이스
- `POST http://127.0.0.1:7878/api/focus` `{"query":"..."}` — 검색 + focus broadcast
- `http://127.0.0.1:7878/api/cross-repo[?repo=NAME]` — BE↔FE 엣지
- `ws://127.0.0.1:7878/ws` — `{ type:'patch', patch, diffs }` / `{ type:'focus', candidates }` 스트림

## CLI / MCP

CLI(`status`/`ls`/`goto`), Claude Code MCP(`view_symbol`/`goto_definition`) 사용법은 이전 단계 README와 동일.

## 다음 단계

- M7 배포 (단일 바이너리로 `codemap` / `codemap-mcp` 노출)

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
`````

- [ ] **Step 2: Commit README**

```bash
git add README.md
git commit -m "docs: README updated for diff display"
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

# Open a WS client, trigger a file change, capture the patch message.
WS_OUT=$(NODE_PATH=packages/server/node_modules node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:7878/ws');
ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === 'patch') {
    process.stdout.write(d.toString().slice(0, 600));
    process.exit(0);
  }
});
setTimeout(() => process.exit(1), 8000);
" &
WS_PID=$!
sleep 1
echo '// smoke-trigger' >> fixtures/mini-ts/src/user.ts
sleep 3
sed -i '' -e '/^\/\/ smoke-trigger$/d' fixtures/mini-ts/src/user.ts || true
wait $WS_PID
)

echo "$WS_OUT" | grep -q '"type":"patch"' || { echo FAIL_NO_PATCH; kill $SERVER_PID; exit 1; }
echo "$WS_OUT" | grep -q '"diffs"' || { echo FAIL_NO_DIFFS_FIELD; kill $SERVER_PID; exit 1; }
echo "$WS_OUT" | grep -q '"hunks"' || { echo FAIL_NO_HUNKS; kill $SERVER_PID; exit 1; }

# Also confirm viewer html still renders.
curl -fs http://127.0.0.1:7878/viewer/ | grep -q '<div id="root"></div>' || { echo FAIL_VIEWER; kill $SERVER_PID; exit 1; }

kill $SERVER_PID
wait 2>/dev/null
echo "smoke OK"
```

Expected: `smoke OK`.

If `FAIL_NO_DIFFS_FIELD` appears, the server isn't broadcasting the diffs key — re-check Task 3's onBatch change. If `FAIL_NO_HUNKS` appears but the diffs field exists, the diff computation didn't fire — verify the SourceCache was populated at bootstrap.

- [ ] **Step 4: Final regression**

```bash
pnpm test
pnpm typecheck
```
Expected: **85 passed**, typecheck clean.

## Important

- Kill the server before reporting.
- Smoke writes ephemeral edits to a fixture and reverts them — if the script aborts mid-run leaving `// smoke-trigger` in the fixture, manually remove the line and re-commit clean.

## Before You Begin

Questions?

## Your Job

Update README, commit, run smoke + regression, report.

## Self-Review

- README documents diff display walkthrough.
- Smoke verifies: WS `patch` message contains `"diffs"` key with at least one hunk.
- 85 tests pass.
- typecheck clean.

## Report Format

- **Status:** DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT
- smoke output
- pnpm test (85?)
- pnpm typecheck (clean?)
- `git log --oneline -3`
- `git status --short`

---

## Done When

- 85 tests passing (was 79 at M6 end; added: 3 SourceCache + 3 diff-compute).
- `pnpm typecheck` clean.
- WS smoke confirms `{ type: 'patch', patch, diffs: [{file, hunks}] }` arrives on file change.
- Viewer's Detail panel shows "Latest changes" section with green/red lines for the selected symbol's file when a change happens.
- Cross-repo recompute now reads from the SourceCache (no per-batch fs re-walk).
- All commits on `feat/m1-server-skeleton`.
