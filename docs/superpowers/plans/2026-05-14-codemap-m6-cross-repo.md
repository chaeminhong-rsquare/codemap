# codemap M6: Kotlin Indexing + Cross-Repo Linker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A workspace with both a Kotlin BE repo and a TypeScript FE repo shows cross-repo edges (`fetch('/api/X')` ↔ `@GetMapping("/api/X")`) in the viewer's detail panel.

**Architecture:** Add Kotlin tree-sitter indexing (was deferred since M1), wire it into the existing dispatcher and watcher paths. New pure module `cross-repo.ts` regex-scans collected source files for FE fetch calls + Kotlin Mapping annotations, returning `CrossRepoEdge[]` matched by exact path equality. `GraphStore` gains `setEdges/getEdges`. New endpoint `GET /api/cross-repo` returns the edges. Viewer's `Detail.tsx` shows edges relevant to the currently-selected symbol's file.

**Tech Stack:** `tree-sitter-kotlin` for grammar. No new server/viewer deps. Path matching is exact-equality regex — no AST climbing for class-level `@RequestMapping` base paths (documented limitation).

**Spec:** `docs/superpowers/specs/2026-05-12-codemap-design.md`
**Builds on:** M1 (server) + M2 (watcher) + M3 (viewer) + M4 (CLI) + M5 (MCP).

**Out of scope (later plans):**
- Class-level `@RequestMapping` base path resolution (only exact literal paths matched in v1).
- Template literal / dynamic fetch URLs — only static string literals.
- `axios.get/post/...` — only the `fetch` builtin for v1; axios deferred.
- Path glob/regex matching for path parameters — exact equality only.
- The diff-display backlog (already saved as separate memory).

---

## File Structure

```
codemap/
├── packages/
│   ├── core/src/
│   │   ├── types.ts                              [modify — add CrossRepoEdge]
│   │   ├── graph-store.ts                        [modify — setEdges/getEdges]
│   │   └── __tests__/graph-store.test.ts         [modify — 1 test for edges]
│   ├── server/
│   │   ├── package.json                          [modify — add tree-sitter-kotlin]
│   │   └── src/
│   │       ├── indexer/
│   │       │   ├── kotlin.ts                     [new — indexKotlin]
│   │       │   ├── index.ts                      [modify — dispatch kotlin]
│   │       │   └── incremental.ts                [modify — dispatch kotlin]
│   │       ├── cross-repo.ts                     [new — findCrossRepoEdges]
│   │       ├── api.ts                            [modify — /api/cross-repo route]
│   │       ├── main.ts                           [modify — compute edges]
│   │       └── __tests__/
│   │           ├── indexer.kotlin.test.ts        [new]
│   │           ├── cross-repo.test.ts            [new]
│   │           └── api.test.ts                   [modify — 2 tests for /api/cross-repo]
│   └── viewer/src/
│       ├── api.ts                                [modify — CrossRepoEdge type + api.crossRepo]
│       ├── components/CrossRepoEdges.tsx         [new — list component]
│       ├── components/Detail.tsx                 [modify — include edges section]
│       └── App.tsx                               [modify — fetch & pass edges]
└── fixtures/
    ├── mini-kotlin/                              [new]
    │   └── src/main/kotlin/com/demo/UsersController.kt
    └── mini-be-fe-pair/                          [new]
        ├── be/src/main/kotlin/com/demo/PetsController.kt
        └── fe/src/users.ts
```

Why a `cross-repo.ts` separate from `indexer/`: the linker is a *post-index* pass over already-collected source content, not a per-file index pass. Keeping it separate clarifies the data flow.

Why `CrossRepoEdges` is its own component: `Detail.tsx` already crowds metadata and the future diff section. Splitting prevents a large file and lets the edges list be styled/tested independently.

---

### Task 1: Kotlin indexer + fixture (TDD)

**Files:**
- Modify: `packages/server/package.json` — add `tree-sitter-kotlin`
- Create: `fixtures/mini-kotlin/src/main/kotlin/com/demo/UsersController.kt`
- Create: `packages/server/src/indexer/kotlin.ts`
- Create: `packages/server/src/__tests__/indexer.kotlin.test.ts`

- [ ] **Step 1: Add the dependency**

Edit `packages/server/package.json` dependencies — add `"tree-sitter-kotlin": "^0.3.0"`.

Run:
```bash
pnpm install
```

If 0.3.x isn't published, fall back to the latest 0.x and report the version. If the package fails to build native bindings on macOS, ensure Xcode CLT is installed and retry.

- [ ] **Step 2: Create the fixture**

Create `fixtures/mini-kotlin/src/main/kotlin/com/demo/UsersController.kt`:
```kotlin
package com.demo

import org.springframework.web.bind.annotation.*

@RestController
class UsersController {
    @GetMapping("/api/users")
    fun list(): List<String> {
        return listOf("alice", "bob")
    }

    @PostMapping("/api/users")
    fun create(name: String): String {
        return "created $name"
    }
}

fun greet(name: String): String = "hello $name"
```

- [ ] **Step 3: Write the failing test**

Create `packages/server/src/__tests__/indexer.kotlin.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { indexKotlin } from '../indexer/kotlin.js';

const FIXTURE = resolve(__dirname, '../../../../fixtures/mini-kotlin/src/main/kotlin/com/demo/UsersController.kt');

describe('indexKotlin', () => {
  it('extracts class, methods, and top-level function from the fixture', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexKotlin('manage', 'src/main/kotlin/com/demo/UsersController.kt', source);
    const names = symbols.map((s) => `${s.kind}:${s.name}`).sort();
    expect(names).toContain('class:UsersController');
    expect(names).toContain('method:list');
    expect(names).toContain('method:create');
    expect(names).toContain('function:greet');
  });

  it('returns empty array for empty source', () => {
    expect(indexKotlin('r', 'src/empty.kt', '')).toEqual([]);
  });

  it('encodes id with repo/path/kind/name/line', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexKotlin('manage', 'src/Foo.kt', source);
    const cls = symbols.find((s) => s.kind === 'class');
    expect(cls).toBeDefined();
    expect(cls!.id).toMatch(/^manage#src\/Foo\.kt#class#UsersController@\d+$/);
    expect(cls!.line).toBeGreaterThan(0);
    expect(cls!.endLine).toBeGreaterThanOrEqual(cls!.line);
  });
});
```

- [ ] **Step 4: Run to confirm failure**

```bash
pnpm test
```
Expected: 3 new failures (`Failed to resolve import '../indexer/kotlin.js'`).

- [ ] **Step 5: Implement `kotlin.ts`**

Create `packages/server/src/indexer/kotlin.ts`:
```ts
import Parser from 'tree-sitter';
import Kotlin from 'tree-sitter-kotlin';
import type { CodeSymbol, RepoId, SymbolKind } from '@codemap/core';

const parser = new Parser();
parser.setLanguage(Kotlin);

// tree-sitter-kotlin emits the following node types we care about:
//   class_declaration         -> class
//   function_declaration      -> function (top-level) OR method (inside class_body)
//   object_declaration        -> class (object singletons; treat as class for v1)
const PARSE_BUFFER_BYTES = 32 * 1024 * 1024;

function symId(repo: RepoId, file: string, kind: SymbolKind, name: string, line: number): string {
  return `${repo}#${file}#${kind}#${name}@${line}`;
}

function isInsideClassBody(node: Parser.SyntaxNode): boolean {
  let p: Parser.SyntaxNode | null = node.parent;
  while (p) {
    if (p.type === 'class_body') return true;
    p = p.parent;
  }
  return false;
}

export function indexKotlin(repo: RepoId, file: string, source: string): CodeSymbol[] {
  if (source.length === 0) return [];
  let tree: Parser.Tree;
  try {
    tree = parser.parse(source, undefined, { bufferSize: PARSE_BUFFER_BYTES });
  } catch {
    return [];
  }
  const out: CodeSymbol[] = [];

  function visit(node: Parser.SyntaxNode): void {
    let kind: SymbolKind | undefined;
    if (node.type === 'class_declaration' || node.type === 'object_declaration') kind = 'class';
    else if (node.type === 'function_declaration') {
      kind = isInsideClassBody(node) ? 'method' : 'function';
    }
    if (kind) {
      const nameNode = node.childForFieldName('name') ?? node.namedChildren.find((c) => c.type === 'simple_identifier' || c.type === 'identifier');
      if (nameNode) {
        const name = nameNode.text;
        const line = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        out.push({ id: symId(repo, file, kind, name, line), repo, file, name, kind, line, endLine });
      }
    }
    for (let i = 0; i < node.namedChildCount; i++) {
      const child = node.namedChild(i);
      if (child) visit(child);
    }
  }
  visit(tree.rootNode);
  return out;
}
```

Note: tree-sitter-kotlin's name-field semantics vary between grammar versions. The fallback (`.namedChildren.find(...)` for `simple_identifier` / `identifier`) handles the older form. If neither works, inspect a parsed node with `node.toString()` in the test and adjust.

- [ ] **Step 6: Run to confirm pass**

```bash
pnpm test
```
Expected: **72 passed** (69 prior + 3 new).

- [ ] **Step 7: Commit**

```bash
git add packages/server/src/indexer/kotlin.ts packages/server/src/__tests__/indexer.kotlin.test.ts \
  fixtures/mini-kotlin packages/server/package.json pnpm-lock.yaml
git commit -m "feat(server): tree-sitter Kotlin indexer"
```

---

### Task 2: Wire Kotlin into bootstrap + incremental dispatch

**Files:**
- Modify: `packages/server/src/indexer/index.ts`
- Modify: `packages/server/src/indexer/incremental.ts`
- Modify: `packages/server/src/__tests__/indexer.incremental.test.ts`

Both files currently early-return an empty patch when `repo.lang !== 'ts'`. We replace that with a dispatch table.

- [ ] **Step 1: Update `indexer/index.ts`**

Replace the whole file with:
```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { walkRepo } from './walk.js';
import { indexTypeScript } from './typescript.js';
import { indexKotlin } from './kotlin.js';

const LANG_INDEXER: Record<'ts' | 'kotlin', (repo: string, file: string, source: string) => CodeSymbol[]> = {
  ts: indexTypeScript,
  kotlin: indexKotlin,
};

export async function indexRepoBootstrap(repo: RepoConfig): Promise<GraphPatch> {
  const indexer = LANG_INDEXER[repo.lang];
  const paths = await walkRepo(repo.path, repo.lang, { include: repo.include, exclude: repo.exclude });

  const files: FileNode[] = [];
  const symbols: CodeSymbol[] = [];

  for (const rel of paths) {
    const abs = join(repo.path, rel);
    let source: string;
    try {
      source = await readFile(abs, 'utf8');
    } catch {
      continue;
    }
    const fileSymbols = indexer(repo.name, rel, source);
    files.push({ repo: repo.name, path: rel, symbols: fileSymbols.map((s) => s.id) });
    symbols.push(...fileSymbols);
  }

  return {
    repo: repo.name,
    addedOrUpdated: { files, symbols },
    removed: { files: [], symbols: [] },
  };
}
```

- [ ] **Step 2: Update `incremental.ts`**

Open `packages/server/src/indexer/incremental.ts`. Replace its body so the dispatch matches `indexer/index.ts`:

```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { indexTypeScript } from './typescript.js';
import { indexKotlin } from './kotlin.js';

const LANG_INDEXER: Record<'ts' | 'kotlin', (repo: string, file: string, source: string) => CodeSymbol[]> = {
  ts: indexTypeScript,
  kotlin: indexKotlin,
};

export async function incrementalIndex(
  repo: RepoConfig,
  store: GraphStore,
  changed: readonly string[],
  removed: readonly string[],
): Promise<GraphPatch> {
  const indexer = LANG_INDEXER[repo.lang];

  const addedFiles: FileNode[] = [];
  const addedSymbols: CodeSymbol[] = [];
  const removedSymbolIds: string[] = [];

  for (const rel of changed) {
    const abs = join(repo.path, rel);
    let source: string;
    try {
      source = await readFile(abs, 'utf8');
    } catch {
      const oldIds = store.getSymbolIdsForFile(repo.name, rel);
      if (oldIds.length > 0) removedSymbolIds.push(...oldIds);
      continue;
    }
    const newSymbols = indexer(repo.name, rel, source);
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

- [ ] **Step 3: Update the existing "skips kotlin" test**

In `packages/server/src/__tests__/indexer.incremental.test.ts`, find the `it('skips kotlin repos (M1 deferral)', ...)` test and replace it with:
```ts
  it('handles kotlin repos via indexKotlin', async () => {
    // Use the mini-kotlin fixture: a single Kotlin file with UsersController class.
    const repo: RepoConfig = {
      name: 'be',
      path: new URL('../../../../fixtures/mini-kotlin', import.meta.url).pathname,
      lang: 'kotlin',
    };
    const store = new GraphStore();
    const bootstrap = await indexRepoBootstrap(repo);
    store.applyPatch(bootstrap);

    // No file changed/removed -> patch is empty addedOrUpdated/removed.
    const patch = await incrementalIndex(repo, store, [], []);
    expect(patch.addedOrUpdated.files).toEqual([]);
    expect(patch.removed.files).toEqual([]);
    // Bootstrap should have indexed the controller class.
    expect(bootstrap.addedOrUpdated.symbols.some((s) => s.name === 'UsersController')).toBe(true);
  });
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
pnpm typecheck
```
Expected: **72 passed** (unchanged count — same test slot, different content), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/indexer/index.ts packages/server/src/indexer/incremental.ts \
  packages/server/src/__tests__/indexer.incremental.test.ts
git commit -m "feat(server): dispatch Kotlin in bootstrap + incremental indexer"
```

---

### Task 3: `CrossRepoEdge` type + `GraphStore.setEdges/getEdges` (TDD)

**Files:**
- Modify: `packages/core/src/types.ts`
- Modify: `packages/core/src/graph-store.ts`
- Modify: `packages/core/src/__tests__/graph-store.test.ts`

- [ ] **Step 1: Add the type**

In `packages/core/src/types.ts`, append:
```ts
export interface CrossRepoEdge {
  fe: { repo: string; file: string; line: number; path: string };
  be: { repo: string; file: string; line: number; path: string; method: string };
}
```

- [ ] **Step 2: Write the failing test**

Append to `packages/core/src/__tests__/graph-store.test.ts` (inside the existing describe):
```ts
  it('stores and returns cross-repo edges via setEdges/getEdges', () => {
    const store = new GraphStore();
    expect(store.getEdges()).toEqual([]);
    const edges = [
      {
        fe: { repo: 'fe', file: 'src/u.ts', line: 1, path: '/api/users' },
        be: { repo: 'be', file: 'src/U.kt', line: 4, path: '/api/users', method: 'GET' },
      },
    ];
    store.setEdges(edges);
    expect(store.getEdges()).toHaveLength(1);
    expect(store.getEdges()[0]?.be.method).toBe('GET');
    store.setEdges([]);
    expect(store.getEdges()).toEqual([]);
  });
```

- [ ] **Step 3: Run to confirm failure**

```bash
pnpm test
```
Expected: 1 new failure (`setEdges is not a function`).

- [ ] **Step 4: Implement**

In `packages/core/src/graph-store.ts`:

1. Add `CrossRepoEdge` to the existing types import:
```ts
import type { GraphPatch, FileNode, CodeSymbol, SymbolId, RepoId, CrossRepoEdge } from './types.js';
```

2. Add a private field inside the class (after the existing maps):
```ts
  private edges: CrossRepoEdge[] = [];
```

3. Add the two methods at the bottom of the class (after `findByName`):
```ts
  setEdges(edges: CrossRepoEdge[]): void {
    this.edges = edges.slice();
  }

  getEdges(): CrossRepoEdge[] {
    return this.edges.slice();
  }
```

- [ ] **Step 5: Run to confirm pass**

```bash
pnpm test
```
Expected: **73 passed** (72 + 1).

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/types.ts packages/core/src/graph-store.ts packages/core/src/__tests__/graph-store.test.ts
git commit -m "feat(core): CrossRepoEdge type + GraphStore edges accessors"
```

---

### Task 4: `cross-repo.ts` — pure linker module (TDD)

**Files:**
- Create: `packages/server/src/cross-repo.ts`
- Create: `packages/server/src/__tests__/cross-repo.test.ts`

The linker takes raw source content (no fs), returns edges. Pure → easy to unit-test with inline fixtures.

- [ ] **Step 1: Write the failing test**

Create `packages/server/src/__tests__/cross-repo.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { findCrossRepoEdges, type RawFile } from '../cross-repo.js';

const FE_FILE: RawFile = {
  repo: 'manage-fe',
  file: 'src/users.ts',
  lang: 'ts',
  source: `
import { http } from './http';
export async function loadUsers() {
  const res = await fetch('/api/users');
  return res.json();
}
export async function loadPets() {
  const res = await fetch("/api/pets");
  return res.json();
}
`,
};

const BE_FILE: RawFile = {
  repo: 'manage',
  file: 'src/main/kotlin/com/demo/UsersController.kt',
  lang: 'kotlin',
  source: `
package com.demo
import org.springframework.web.bind.annotation.*

@RestController
class UsersController {
    @GetMapping("/api/users")
    fun list(): List<String> = emptyList()

    @PostMapping("/api/pets")
    fun createPet(name: String): String = name
}
`,
};

describe('findCrossRepoEdges', () => {
  it('matches a single fetch call to its Kotlin endpoint', () => {
    const edges = findCrossRepoEdges([FE_FILE, BE_FILE]);
    const apiUsers = edges.find((e) => e.fe.path === '/api/users');
    expect(apiUsers).toBeDefined();
    expect(apiUsers!.fe.repo).toBe('manage-fe');
    expect(apiUsers!.be.repo).toBe('manage');
    expect(apiUsers!.be.method).toBe('GET');
    expect(apiUsers!.be.path).toBe('/api/users');
  });

  it('matches multiple paths across the same file pair', () => {
    const edges = findCrossRepoEdges([FE_FILE, BE_FILE]);
    expect(edges).toHaveLength(2);
    const paths = edges.map((e) => e.fe.path).sort();
    expect(paths).toEqual(['/api/pets', '/api/users']);
    const petsEdge = edges.find((e) => e.fe.path === '/api/pets')!;
    expect(petsEdge.be.method).toBe('POST');
  });

  it('returns empty when no FE call matches any BE endpoint', () => {
    const fe: RawFile = { ...FE_FILE, source: `fetch('/api/orders')` };
    const be: RawFile = { ...BE_FILE, source: `@GetMapping("/api/buildings") fun b() {}` };
    expect(findCrossRepoEdges([fe, be])).toEqual([]);
  });

  it('ignores template literals and dynamic URLs (v1 limitation)', () => {
    const fe: RawFile = {
      repo: 'fe', file: 'src/u.ts', lang: 'ts',
      source: 'const id = 1; fetch(`/api/users/' + '${id}' + '`);',
    };
    const be: RawFile = {
      repo: 'be', file: 'src/U.kt', lang: 'kotlin',
      source: '@GetMapping("/api/users/{id}") fun f() {}',
    };
    expect(findCrossRepoEdges([fe, be])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 4 new failures.

- [ ] **Step 3: Implement `cross-repo.ts`**

Create `packages/server/src/cross-repo.ts`:
```ts
import type { CrossRepoEdge } from '@codemap/core';

export interface RawFile {
  repo: string;
  file: string;
  lang: 'ts' | 'kotlin';
  source: string;
}

interface FeCall {
  repo: string;
  file: string;
  line: number;
  path: string;
}

interface BeEndpoint {
  repo: string;
  file: string;
  line: number;
  path: string;
  method: string;
}

// Only match `fetch('LITERAL')` or `fetch("LITERAL")` — skip template literals + variables.
const FETCH_RE = /\bfetch\s*\(\s*(['"])([^'"`\n]+)\1/g;
const MAPPING_RE = /@(Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*(['"])([^'"`\n]+)\2/g;
const ANNOTATION_TO_METHOD: Record<string, string> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Delete: 'DELETE',
  Patch: 'PATCH',
  Request: 'ANY',
};

function lineOf(source: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function collectFeCalls(file: RawFile): FeCall[] {
  if (file.lang !== 'ts') return [];
  const out: FeCall[] = [];
  FETCH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FETCH_RE.exec(file.source)) !== null) {
    out.push({ repo: file.repo, file: file.file, line: lineOf(file.source, m.index), path: m[2]! });
  }
  return out;
}

function collectBeEndpoints(file: RawFile): BeEndpoint[] {
  if (file.lang !== 'kotlin') return [];
  const out: BeEndpoint[] = [];
  MAPPING_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MAPPING_RE.exec(file.source)) !== null) {
    const annotation = m[1]!;
    const path = m[3]!;
    out.push({
      repo: file.repo, file: file.file,
      line: lineOf(file.source, m.index),
      path,
      method: ANNOTATION_TO_METHOD[annotation] ?? 'ANY',
    });
  }
  return out;
}

export function findCrossRepoEdges(files: readonly RawFile[]): CrossRepoEdge[] {
  const feCalls: FeCall[] = [];
  const beEndpoints: BeEndpoint[] = [];
  for (const f of files) {
    feCalls.push(...collectFeCalls(f));
    beEndpoints.push(...collectBeEndpoints(f));
  }
  const byPath = new Map<string, BeEndpoint[]>();
  for (const e of beEndpoints) {
    const list = byPath.get(e.path);
    if (list) list.push(e);
    else byPath.set(e.path, [e]);
  }
  const edges: CrossRepoEdge[] = [];
  for (const call of feCalls) {
    const matches = byPath.get(call.path);
    if (!matches) continue;
    for (const be of matches) {
      edges.push({
        fe: { repo: call.repo, file: call.file, line: call.line, path: call.path },
        be: { repo: be.repo, file: be.file, line: be.line, path: be.path, method: be.method },
      });
    }
  }
  return edges;
}
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **77 passed** (73 + 4).

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/cross-repo.ts packages/server/src/__tests__/cross-repo.test.ts
git commit -m "feat(server): cross-repo linker (fetch <-> @*Mapping)"
```

---

### Task 5: Compute edges in `main.ts` (bootstrap + after each watcher batch)

**Files:**
- Modify: `packages/server/src/main.ts`

The linker reads from already-loaded source. main.ts currently reads files during `indexRepoBootstrap` and then never holds source. We re-read source for the linker pass at bootstrap and after each batch — small repos, no perf concern in v1.

- [ ] **Step 1: Open `packages/server/src/main.ts`**

Add imports:
```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { walkRepo } from './indexer/walk.js';
import { findCrossRepoEdges, type RawFile } from './cross-repo.js';
```

Add a helper near the top of the file (above `main`):
```ts
async function loadRawFiles(config: Awaited<ReturnType<typeof loadConfig>>): Promise<RawFile[]> {
  const out: RawFile[] = [];
  for (const repo of config.repos) {
    const paths = await walkRepo(repo.path, repo.lang, { include: repo.include, exclude: repo.exclude });
    for (const rel of paths) {
      try {
        const source = await readFile(join(repo.path, rel), 'utf8');
        out.push({ repo: repo.name, file: rel, lang: repo.lang, source });
      } catch {
        // skip unreadable files
      }
    }
  }
  return out;
}
```

Inside `main()`, AFTER the bootstrap loop that populates the store and BEFORE the watcher is created, add the linker pass:
```ts
  // Cross-repo linker — fold in BE↔FE edges.
  const rawFiles = await loadRawFiles(config);
  const edges = findCrossRepoEdges(rawFiles);
  store.setEdges(edges);
  log.info({ edges: edges.length }, 'cross-repo linker');
```

Inside the watcher's `onBatch` (after `store.applyPatch(patch)` and `broadcaster.broadcast(...)` calls), recompute:
```ts
        // Recompute cross-repo edges on every batch (cheap for v1 workspaces).
        const refreshed = findCrossRepoEdges(await loadRawFiles(config));
        store.setEdges(refreshed);
        log.info({ edges: refreshed.length }, 'cross-repo refresh');
```

(Position the refresh after the broadcast so the WS patch goes out first; v1 doesn't broadcast edge deltas — viewer re-fetches `/api/cross-repo` on demand.)

- [ ] **Step 2: Run tests + typecheck**

```bash
pnpm test
pnpm typecheck
```
Expected: **77 passed**, typecheck clean.

- [ ] **Step 3: Commit**

```bash
git add packages/server/src/main.ts
git commit -m "feat(server): compute cross-repo edges at bootstrap + per batch"
```

---

### Task 6: `GET /api/cross-repo` endpoint (TDD)

**Files:**
- Modify: `packages/server/src/api.ts`
- Modify: `packages/server/src/__tests__/api.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/src/__tests__/api.test.ts` (inside the existing describe, AFTER the source tests):
```ts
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
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 2 new failures (route returns 404).

- [ ] **Step 3: Add the route in `api.ts`**

In `packages/server/src/api.ts`, add the handler immediately AFTER the existing `/api/source` route and BEFORE the `/viewer` redirect:
```ts
  app.get('/api/cross-repo', (c) => {
    const repo = c.req.query('repo');
    const all = deps.store.getEdges();
    const edges = repo
      ? all.filter((e) => e.fe.repo === repo || e.be.repo === repo)
      : all;
    return c.json({ edges });
  });
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **79 passed** (77 + 2).

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/api.ts packages/server/src/__tests__/api.test.ts
git commit -m "feat(server): GET /api/cross-repo with optional repo filter"
```

---

### Task 7: Viewer — cross-repo edges in Detail panel

**Files:**
- Modify: `packages/viewer/src/api.ts` — add CrossRepoEdge type + api.crossRepo
- Create: `packages/viewer/src/components/CrossRepoEdges.tsx`
- Modify: `packages/viewer/src/components/Detail.tsx` — render edges section
- Modify: `packages/viewer/src/App.tsx` — fetch & pass edges
- Modify: `packages/viewer/src/styles.css` — minimal edge styles

- [ ] **Step 1: Extend `api.ts`**

In `packages/viewer/src/api.ts`, append after the existing types:
```ts
export interface CrossRepoEdge {
  fe: { repo: string; file: string; line: number; path: string };
  be: { repo: string; file: string; line: number; path: string; method: string };
}

export interface CrossRepoResponse {
  edges: CrossRepoEdge[];
}
```

And add a method to the `api` object:
```ts
export const api = {
  tree: (repo: string) => getJson<TreeResponse>(`/api/tree?repo=${encodeURIComponent(repo)}`),
  symbols: (repo: string) => getJson<SymbolsResponse>(`/api/symbols?repo=${encodeURIComponent(repo)}`),
  crossRepo: (repo: string) => getJson<CrossRepoResponse>(`/api/cross-repo?repo=${encodeURIComponent(repo)}`),
};
```

- [ ] **Step 2: Create `CrossRepoEdges.tsx`**

Create `packages/viewer/src/components/CrossRepoEdges.tsx`:
```tsx
import type { CodeSymbol, CrossRepoEdge } from '../api.js';

interface Props {
  symbol: CodeSymbol;
  edges: CrossRepoEdge[];
}

export function CrossRepoEdges(props: Props) {
  // Show edges where either side touches the selected symbol's file.
  const relevant = props.edges.filter(
    (e) => (e.fe.repo === props.symbol.repo && e.fe.file === props.symbol.file)
        || (e.be.repo === props.symbol.repo && e.be.file === props.symbol.file),
  );
  if (relevant.length === 0) return null;

  return (
    <section className="cross-repo" aria-label="cross-repo edges">
      <h3>Cross-repo edges</h3>
      <ul>
        {relevant.map((e, i) => {
          const fromSelected = e.fe.repo === props.symbol.repo && e.fe.file === props.symbol.file;
          const left = fromSelected ? e.fe : e.be;
          const right = fromSelected ? e.be : e.fe;
          const arrow = fromSelected ? '→' : '←';
          const methodBadge = e.be.method;
          return (
            <li key={`${i}-${e.fe.file}-${e.be.file}`}>
              <code>{left.repo}/{left.file}:{left.line}</code>
              <span className="muted"> {arrow} </span>
              <span className={`badge badge-method`}>{methodBadge}</span>{' '}
              <code>{right.repo}/{right.file}:{right.line}</code>
              <span className="muted"> · {e.fe.path}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
```

- [ ] **Step 3: Update `Detail.tsx`**

Replace `packages/viewer/src/components/Detail.tsx` with:
```tsx
import type { CodeSymbol, CrossRepoEdge } from '../api.js';
import { CrossRepoEdges } from './CrossRepoEdges.js';

interface DetailProps {
  symbol: CodeSymbol | null;
  edges: CrossRepoEdge[];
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
    </div>
  );
}
```

- [ ] **Step 4: Update `App.tsx`**

In `packages/viewer/src/App.tsx`, four changes:

1. Add `CrossRepoEdge` to the type import:
```tsx
import type { CodeSymbol, FileNode, GraphPatch, CrossRepoEdge } from './api.js';
```

2. Add a new state slot beside `symbols`:
```tsx
  const [edges, setEdges] = useState<CrossRepoEdge[]>([]);
```

3. Inside the existing initial `useEffect` (where `Promise.all([api.tree, api.symbols])` runs), include the cross-repo fetch and the new state setter:
```tsx
    Promise.all([api.tree(repo), api.symbols(repo), api.crossRepo(repo)])
      .then(([t, s, x]) => {
        if (cancelled) return;
        setFiles(t.files);
        const m = new Map<string, CodeSymbol>();
        for (const sym of s.symbols) m.set(sym.id, sym);
        setSymbols(m);
        setEdges(x.edges);
      })
```

4. Change `<Detail symbol={selected} />` to `<Detail symbol={selected} edges={edges} />`.

- [ ] **Step 5: Update `styles.css`**

Append to `packages/viewer/src/styles.css`:
```css
.cross-repo { margin-top: 24px; }
.cross-repo h3 { margin: 0 0 8px; font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.cross-repo ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.cross-repo li { font-size: 13px; line-height: 1.5; word-break: break-all; }
.badge-method { background: #475569; }
```

- [ ] **Step 6: Build viewer + run tests**

```bash
pnpm --filter @codemap/viewer build
pnpm test
pnpm typecheck
```
Expected: build succeeds (new asset hash), **79 passed**, typecheck clean.

- [ ] **Step 7: Commit**

```bash
git add packages/viewer/src packages/viewer/dist
git commit -m "feat(viewer): cross-repo edges section in Detail panel"
```

---

### Task 8: BE+FE demo workspace + README + final smoke

**Files:**
- Create: `fixtures/mini-be-fe-pair/be/src/main/kotlin/com/demo/PetsController.kt`
- Create: `fixtures/mini-be-fe-pair/fe/src/users.ts`
- Modify: `README.md`

- [ ] **Step 1: Create the BE fixture**

Create `fixtures/mini-be-fe-pair/be/src/main/kotlin/com/demo/PetsController.kt`:
```kotlin
package com.demo

import org.springframework.web.bind.annotation.*

@RestController
class PetsController {
    @GetMapping("/api/pets")
    fun list(): List<String> = listOf("rex", "buddy")

    @PostMapping("/api/pets")
    fun create(name: String): String = "added $name"
}
```

- [ ] **Step 2: Create the FE fixture**

Create `fixtures/mini-be-fe-pair/fe/src/users.ts`:
```ts
export async function loadPets(): Promise<string[]> {
  const res = await fetch('/api/pets');
  return res.json();
}

export async function addPet(name: string): Promise<string> {
  const res = await fetch('/api/pets', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  return res.text();
}
```

- [ ] **Step 3: Replace `README.md`**

Outer 4-backtick fence is for this prompt only; write only the inner markdown.

`````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M6 (Cross-repo)** 단계입니다.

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

브라우저: `http://127.0.0.1:7878/viewer/?repo=fe` (또는 `?repo=be`). FE 파일의 `fetch('/api/pets')` 호출은 BE의 `@GetMapping("/api/pets")`와 연결되어 우측 디테일 패널에 "Cross-repo edges" 섹션으로 표시됩니다.

추가 엔드포인트:
- `http://127.0.0.1:7878/api/cross-repo` — 전체 엣지 JSON
- `http://127.0.0.1:7878/api/cross-repo?repo=fe` — fe 레포가 한쪽에 포함된 엣지만

## CLI / MCP / 기타 엔드포인트

CLI (`status`, `ls`, `goto`)와 Claude Code MCP 등록 (`view_symbol`, `goto_definition`) 사용 방법은 M5 README와 동일. 설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`.

## 다음 단계

- 뷰어 디테일 패널에 파일 변경 diff hunk 표시
- M7 배포 (단일 바이너리)

`````

- [ ] **Step 4: Commit fixtures + README**

```bash
git add fixtures/mini-be-fe-pair README.md
git commit -m "docs: M6 BE-FE demo workspace + README"
```

- [ ] **Step 5: End-to-end smoke**

```bash
pkill -f "tsx src/main.ts" 2>/dev/null; sleep 1
mkdir -p .codemap
cat > .codemap/m6-smoke.json <<EOF
{
  "workspace": "m6-smoke",
  "port": 7878,
  "repos": [
    { "name": "be", "path": "$(pwd)/fixtures/mini-be-fe-pair/be", "lang": "kotlin" },
    { "name": "fe", "path": "$(pwd)/fixtures/mini-be-fe-pair/fe", "lang": "ts" }
  ]
}
EOF
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/m6-smoke.json" &
SERVER_PID=$!
sleep 3

# 1) health
curl -fs http://127.0.0.1:7878/healthz | grep -q '"workspace":"m6-smoke"' || { echo FAIL_HEALTH; kill $SERVER_PID; exit 1; }

# 2) tree returns kotlin file for repo=be
curl -fs 'http://127.0.0.1:7878/api/tree?repo=be' | grep -q 'PetsController.kt' || { echo FAIL_BE_TREE; kill $SERVER_PID; exit 1; }

# 3) cross-repo returns BOTH endpoint pairs (GET + POST on /api/pets)
EDGES=$(curl -fs 'http://127.0.0.1:7878/api/cross-repo')
echo "$EDGES" | grep -q '"method":"GET"' || { echo FAIL_GET; kill $SERVER_PID; exit 1; }
echo "$EDGES" | grep -q '"method":"POST"' || { echo FAIL_POST; kill $SERVER_PID; exit 1; }

# 4) viewer html still serves
curl -fs http://127.0.0.1:7878/viewer/ | grep -q '<div id="root"></div>' || { echo FAIL_VIEWER; kill $SERVER_PID; exit 1; }

kill $SERVER_PID
wait 2>/dev/null
echo "smoke OK"
```

Expected: `smoke OK`.

- [ ] **Step 6: Final regression**

```bash
pnpm test
pnpm typecheck
```
Expected: **79 passed**, typecheck clean.

## Important

- Kill the server before reporting.
- If `tree-sitter-kotlin` build fails on macOS, install Xcode CLT and retry; do NOT downgrade the dep without reporting.
- The smoke uses `$(pwd)` to embed absolute paths into the config — run from the repo root.

## Before You Begin

Questions?

## Your Job

Create fixtures + README, run smoke + regression, commit.

## Self-Review

- README documents M6 BE↔FE example + cross-repo endpoint.
- Smoke verifies kotlin indexing, /api/cross-repo edges (GET + POST), viewer HTML, healthz.
- 79 tests pass.

## Report Format

- **Status:** DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT
- smoke output
- pnpm test (79?)
- pnpm typecheck (clean?)
- `git log --oneline -3`
- `git status --short`

---

## Done When

- 79 tests passing (was 69 at M5 end; added: 3 kotlin indexer + 1 graph-store edges + 4 cross-repo + 2 api).
- `pnpm typecheck` clean.
- BE+FE demo workspace produces edges visible at `/api/cross-repo` and in the viewer's Detail panel.
- README has both the single-repo and BE+FE walkthroughs.
- All commits on `feat/m1-server-skeleton`.
