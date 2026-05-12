# codemap M0+M1: Repo Bootstrap + Server Skeleton Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Single command `codemap serve --workspace examples/codemap.config.json` starts a daemon that indexes a fixture TS repo and serves `GET /api/tree?repo=<name>` with parsed symbols.

**Architecture:** pnpm workspace monorepo with two packages — `@codemap/core` (types + GraphStore, pure) and `@codemap/server` (config + indexer + Hono HTTP API + main entry). M1 covers TypeScript indexing only via tree-sitter native bindings; Kotlin indexing is deferred to a follow-up plan.

**Tech Stack:** Node 20+, pnpm, TypeScript 5, Vitest, Hono, Zod, pino, tree-sitter (native), tree-sitter-typescript

**Spec:** `docs/superpowers/specs/2026-05-12-codemap-design.md`

**Out of scope (later plans):** Watcher (M2), Viewer (M3), CLI (M4), MCP (M5), CrossRepoLinker (M6), Kotlin indexing, WS broadcasting, on-the-fly reindex API.

---

## File Structure (created or modified in this plan)

```
codemap/
├── .editorconfig                        [new]
├── .gitignore                           [modify — extend]
├── README.md                            [new — minimal]
├── package.json                         [new — root scripts + devDeps]
├── pnpm-workspace.yaml                  [new]
├── tsconfig.base.json                   [new]
├── vitest.config.ts                     [new — root, picks up packages/*]
├── examples/
│   └── codemap.config.json              [new — fixture workspace config]
├── fixtures/
│   └── mini-ts/
│       └── src/user.ts                  [new — sample TS for indexer tests]
└── packages/
    ├── core/
    │   ├── package.json                 [new]
    │   ├── tsconfig.json                [new]
    │   └── src/
    │       ├── index.ts                 [new — re-exports]
    │       ├── types.ts                 [new — Symbol/FileNode/Patch types]
    │       ├── graph-store.ts           [new]
    │       └── __tests__/
    │           └── graph-store.test.ts  [new]
    └── server/
        ├── package.json                 [new]
        ├── tsconfig.json                [new]
        └── src/
            ├── config.ts                [new — Zod schema + loader]
            ├── indexer/
            │   ├── index.ts             [new — dispatch by lang]
            │   ├── walk.ts              [new — file discovery]
            │   └── typescript.ts        [new — tree-sitter TS]
            ├── api.ts                   [new — Hono routes]
            ├── main.ts                  [new — bin entry]
            └── __tests__/
                ├── config.test.ts       [new]
                ├── indexer.typescript.test.ts  [new]
                ├── walk.test.ts         [new]
                └── api.test.ts          [new]
```

Responsibility per file is single-purpose. No file mixes config parsing with HTTP, indexer with API, etc.

---

### Task 1: Repo bootstrap (pnpm workspace + TS + Vitest)

**Files:**
- Create: `pnpm-workspace.yaml`
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `.editorconfig`
- Modify: `.gitignore` (already has node_modules; add coverage)

- [ ] **Step 1: Verify Node + pnpm**

Run:
```bash
node -v
corepack enable
pnpm -v
```
Expected: Node v20.x+, pnpm v9.x+ (corepack ships pnpm). If pnpm not found, run `npm i -g pnpm`.

- [ ] **Step 2: Create `pnpm-workspace.yaml`**

```yaml
packages:
  - 'packages/*'
```

- [ ] **Step 3: Create root `package.json`**

```json
{
  "name": "codemap",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=20"
  },
  "scripts": {
    "build": "pnpm -r --filter='./packages/*' run build",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -b packages"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "@types/node": "^20.14.0"
  },
  "packageManager": "pnpm@9.10.0"
}
```

- [ ] **Step 4: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "composite": true,
    "incremental": true
  }
}
```

- [ ] **Step 5: Create `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/__tests__/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**'],
      exclude: ['**/__tests__/**', '**/*.d.ts'],
    },
  },
});
```

- [ ] **Step 6: Create `.editorconfig`**

```ini
root = true

[*]
indent_style = space
indent_size = 2
end_of_line = lf
charset = utf-8
trim_trailing_whitespace = true
insert_final_newline = true
```

- [ ] **Step 7: Extend `.gitignore`**

Append to existing `.gitignore`:
```
coverage/
*.tsbuildinfo
```

- [ ] **Step 8: Install root deps**

Run:
```bash
pnpm install
```
Expected: lockfile created, no errors. `pnpm-lock.yaml` appears.

- [ ] **Step 9: Commit**

```bash
git add pnpm-workspace.yaml package.json tsconfig.base.json vitest.config.ts .editorconfig .gitignore pnpm-lock.yaml
git commit -m "chore: bootstrap pnpm workspace + TS + Vitest"
```

---

### Task 2: `@codemap/core` package — types

**Files:**
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/types.ts`
- Create: `packages/core/src/index.ts`

- [ ] **Step 1: Create `packages/core/package.json`**

```json
{
  "name": "@codemap/core",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json"
  }
}
```

- [ ] **Step 2: Create `packages/core/tsconfig.json`**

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

- [ ] **Step 3: Create `packages/core/src/types.ts`**

```ts
export type RepoId = string;
export type SymbolId = string;

export type SymbolKind = 'class' | 'function' | 'method' | 'interface' | 'enum';

export interface CodeSymbol {
  id: SymbolId;          // `${repo}#${path}#${kind}#${name}@${line}`
  repo: RepoId;
  name: string;
  kind: SymbolKind;
  file: string;          // path relative to repo root
  line: number;          // 1-indexed start
  endLine: number;       // 1-indexed end
}

export interface FileNode {
  repo: RepoId;
  path: string;          // relative to repo root
  symbols: SymbolId[];
}

export interface GraphPatch {
  repo: RepoId;
  addedOrUpdated: {
    files: FileNode[];
    symbols: CodeSymbol[];
  };
  removed: {
    files: string[];     // relative paths
    symbols: SymbolId[];
  };
}
```

Note: we use `CodeSymbol` (not `Symbol`) to avoid clashing with the JS built-in.

- [ ] **Step 4: Create `packages/core/src/index.ts`**

```ts
export * from './types.js';
export { GraphStore } from './graph-store.js';
```

(GraphStore comes in Task 3.)

---

### Task 3: GraphStore (TDD)

**Files:**
- Create: `packages/core/src/graph-store.ts`
- Create: `packages/core/src/__tests__/graph-store.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/core/src/__tests__/graph-store.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { GraphStore } from '../graph-store.js';
import type { GraphPatch } from '../types.js';

const samplePatch: GraphPatch = {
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

describe('GraphStore', () => {
  it('applies patch and returns symbol by id', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    expect(store.getSymbol('s1')?.name).toBe('User');
    expect(store.getTree('manage')).toHaveLength(1);
    expect(store.getTree('manage')[0]?.path).toBe('src/user.ts');
  });

  it('returns empty tree for unknown repo and undefined for unknown symbol', () => {
    const store = new GraphStore();
    expect(store.getTree('unknown')).toEqual([]);
    expect(store.getSymbol('nope')).toBeUndefined();
    expect(store.getAllRepos()).toEqual([]);
  });

  it('removes files and symbols on subsequent patch', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    store.applyPatch({
      repo: 'manage',
      addedOrUpdated: { files: [], symbols: [] },
      removed: { files: ['src/user.ts'], symbols: ['s1'] },
    });
    expect(store.getSymbol('s1')).toBeUndefined();
    expect(store.getTree('manage')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```
Expected: FAIL with "Failed to resolve import '../graph-store.js'" or similar.

- [ ] **Step 3: Implement GraphStore**

Create `packages/core/src/graph-store.ts`:
```ts
import type { GraphPatch, FileNode, CodeSymbol, SymbolId, RepoId } from './types.js';

export class GraphStore {
  private files = new Map<string, FileNode>();           // key: `${repo}#${path}`
  private symbols = new Map<SymbolId, CodeSymbol>();
  private byRepo = new Map<RepoId, Set<string>>();       // repo → file keys

  applyPatch(patch: GraphPatch): void {
    for (const path of patch.removed.files) {
      const key = `${patch.repo}#${path}`;
      this.files.delete(key);
      this.byRepo.get(patch.repo)?.delete(key);
    }
    for (const id of patch.removed.symbols) {
      this.symbols.delete(id);
    }

    if (!this.byRepo.has(patch.repo)) this.byRepo.set(patch.repo, new Set());
    const repoFiles = this.byRepo.get(patch.repo)!;

    for (const file of patch.addedOrUpdated.files) {
      const key = `${patch.repo}#${file.path}`;
      this.files.set(key, file);
      repoFiles.add(key);
    }
    for (const sym of patch.addedOrUpdated.symbols) {
      this.symbols.set(sym.id, sym);
    }
  }

  getTree(repo: RepoId): FileNode[] {
    const keys = this.byRepo.get(repo);
    if (!keys) return [];
    const out: FileNode[] = [];
    for (const key of keys) {
      const f = this.files.get(key);
      if (f) out.push(f);
    }
    return out;
  }

  getSymbol(id: SymbolId): CodeSymbol | undefined {
    return this.symbols.get(id);
  }

  getAllRepos(): RepoId[] {
    return [...this.byRepo.keys()];
  }
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
pnpm test
```
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): GraphStore with applyPatch/getTree/getSymbol"
```

---

### Task 4: `@codemap/server` skeleton + dependencies

**Files:**
- Create: `packages/server/package.json`
- Create: `packages/server/tsconfig.json`

- [ ] **Step 1: Create `packages/server/package.json`**

```json
{
  "name": "@codemap/server",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/main.ts",
  "bin": {
    "codemap-server": "./src/main.ts"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "dev": "tsx src/main.ts"
  },
  "dependencies": {
    "@codemap/core": "workspace:*",
    "hono": "^4.5.0",
    "@hono/node-server": "^1.12.0",
    "zod": "^3.23.0",
    "pino": "^9.3.0",
    "tree-sitter": "^0.21.1",
    "tree-sitter-typescript": "^0.23.0"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "@types/node": "^20.14.0"
  }
}
```

- [ ] **Step 2: Create `packages/server/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"],
  "references": [{ "path": "../core" }]
}
```

- [ ] **Step 3: Install workspace deps**

```bash
pnpm install
```
Expected: tree-sitter native bindings compile (may take 30-60s). If it fails on Apple Silicon, install Xcode CLT (`xcode-select --install`) and retry.

- [ ] **Step 4: Commit**

```bash
git add packages/server pnpm-lock.yaml
git commit -m "chore(server): scaffold package with hono/zod/tree-sitter deps"
```

---

### Task 5: Config loader (TDD)

**Files:**
- Create: `packages/server/src/config.ts`
- Create: `packages/server/src/__tests__/config.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/server/src/__tests__/config.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.js';

async function writeTmpConfig(obj: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'codemap-cfg-'));
  const path = join(dir, 'codemap.config.json');
  await writeFile(path, JSON.stringify(obj));
  return path;
}

describe('loadConfig', () => {
  it('parses a minimal valid config and applies defaults', async () => {
    const path = await writeTmpConfig({
      workspace: 'demo',
      repos: [{ name: 'r1', path: '/tmp/repo', lang: 'ts' }],
    });
    const cfg = await loadConfig(path);
    expect(cfg.workspace).toBe('demo');
    expect(cfg.port).toBe(7878);
    expect(cfg.repos[0]?.path).toBe('/tmp/repo');
  });

  it('rejects relative repo path', async () => {
    const path = await writeTmpConfig({
      workspace: 'demo',
      repos: [{ name: 'r1', path: 'relative/path', lang: 'ts' }],
    });
    await expect(loadConfig(path)).rejects.toThrow(/absolute or start with/);
  });

  it('rejects invalid lang via Zod', async () => {
    const path = await writeTmpConfig({
      workspace: 'demo',
      repos: [{ name: 'r1', path: '/tmp/repo', lang: 'python' }],
    });
    await expect(loadConfig(path)).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```
Expected: FAIL with "Failed to resolve import '../config.js'".

- [ ] **Step 3: Implement config loader**

Create `packages/server/src/config.ts`:
```ts
import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { resolve, isAbsolute } from 'node:path';
import { homedir } from 'node:os';

const RepoConfigSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  lang: z.enum(['ts', 'kotlin']),
  include: z.array(z.string()).optional(),
  exclude: z.array(z.string()).optional(),
});

const CrossRepoConfigSchema = z.object({
  enabled: z.boolean().default(true),
  pairs: z.array(z.object({ fe: z.string(), be: z.string() })).optional(),
}).optional();

const ConfigSchema = z.object({
  workspace: z.string().min(1),
  port: z.number().int().positive().default(7878),
  repos: z.array(RepoConfigSchema).min(1),
  crossRepo: CrossRepoConfigSchema,
});

export type RepoConfig = z.infer<typeof RepoConfigSchema>;
export type Config = z.infer<typeof ConfigSchema>;

function expandHome(p: string): string {
  if (p.startsWith('~/')) return resolve(homedir(), p.slice(2));
  if (p === '~') return homedir();
  return p;
}

export async function loadConfig(configPath: string): Promise<Config> {
  const raw = await readFile(configPath, 'utf8');
  const parsed = ConfigSchema.parse(JSON.parse(raw));
  for (const r of parsed.repos) {
    r.path = expandHome(r.path);
    if (!isAbsolute(r.path)) {
      throw new Error(`repo "${r.name}": path must be absolute or start with ~/`);
    }
  }
  return parsed;
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
pnpm test
```
Expected: 6 passed (3 GraphStore + 3 config).

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/config.ts packages/server/src/__tests__/config.test.ts
git commit -m "feat(server): config loader with Zod validation"
```

---

### Task 6: File discovery walker (TDD)

**Files:**
- Create: `packages/server/src/indexer/walk.ts`
- Create: `packages/server/src/__tests__/walk.test.ts`

The walker enumerates files in a repo that match `include` globs and skip `exclude` globs. We use `tinyglobby` for minimal deps.

- [ ] **Step 1: Add `tinyglobby` dependency**

Edit `packages/server/package.json` dependencies — add `"tinyglobby": "^0.2.0"`.

Run:
```bash
pnpm install
```

- [ ] **Step 2: Write the failing test**

Create `packages/server/src/__tests__/walk.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walkRepo } from '../indexer/walk.js';

async function setupRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-walk-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'node_modules', 'foo'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');
  await writeFile(join(root, 'src', 'b.tsx'), 'export const b = 2;');
  await writeFile(join(root, 'src', 'c.txt'), 'not code');
  await writeFile(join(root, 'node_modules', 'foo', 'index.ts'), 'export const z = 0;');
  return root;
}

describe('walkRepo', () => {
  it('finds .ts/.tsx files under src and skips node_modules', async () => {
    const root = await setupRepo();
    const files = await walkRepo(root, 'ts');
    const sorted = [...files].sort();
    expect(sorted).toEqual(['src/a.ts', 'src/b.tsx']);
  });

  it('returns empty for repo with no matching files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codemap-walk-empty-'));
    const files = await walkRepo(root, 'ts');
    expect(files).toEqual([]);
  });

  it('respects custom include/exclude', async () => {
    const root = await setupRepo();
    const files = await walkRepo(root, 'ts', {
      include: ['src/a.ts'],
      exclude: [],
    });
    expect(files).toEqual(['src/a.ts']);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

```bash
pnpm test
```
Expected: FAIL with "Failed to resolve import '../indexer/walk.js'".

- [ ] **Step 4: Implement walker**

Create `packages/server/src/indexer/walk.ts`:
```ts
import { glob } from 'tinyglobby';

const DEFAULT_INCLUDE: Record<'ts' | 'kotlin', string[]> = {
  ts: ['src/**/*.ts', 'src/**/*.tsx'],
  kotlin: ['src/**/*.kt'],
};

const DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '**/build/**',
  '**/dist/**',
  '**/.git/**',
];

export interface WalkOptions {
  include?: string[];
  exclude?: string[];
}

export async function walkRepo(
  repoRoot: string,
  lang: 'ts' | 'kotlin',
  opts: WalkOptions = {},
): Promise<string[]> {
  const include = opts.include ?? DEFAULT_INCLUDE[lang];
  const exclude = opts.exclude ?? DEFAULT_EXCLUDE;
  const files = await glob(include, {
    cwd: repoRoot,
    ignore: exclude,
    onlyFiles: true,
    dot: false,
  });
  return files.sort();
}
```

- [ ] **Step 5: Run tests to verify pass**

```bash
pnpm test
```
Expected: 9 passed.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/indexer/walk.ts packages/server/src/__tests__/walk.test.ts packages/server/package.json pnpm-lock.yaml
git commit -m "feat(server): repo file discovery with tinyglobby"
```

---

### Task 7: TypeScript indexer (TDD)

**Files:**
- Create: `packages/server/src/indexer/typescript.ts`
- Create: `packages/server/src/__tests__/indexer.typescript.test.ts`
- Create: `fixtures/mini-ts/src/user.ts`

- [ ] **Step 1: Create the fixture TS file**

Create `fixtures/mini-ts/src/user.ts`:
```ts
export class User {
  constructor(public id: number, public name: string) {}

  greet(): string {
    return `hello ${this.name}`;
  }
}

export function makeUser(id: number, name: string): User {
  return new User(id, name);
}

export interface UserInput {
  id: number;
  name: string;
}
```

- [ ] **Step 2: Write the failing test**

Create `packages/server/src/__tests__/indexer.typescript.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { indexTypeScript } from '../indexer/typescript.js';

const FIXTURE = resolve(__dirname, '../../../../fixtures/mini-ts/src/user.ts');

describe('indexTypeScript', () => {
  it('extracts class, function, and interface from the fixture', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexTypeScript('manage', 'src/user.ts', source);
    const names = symbols.map((s) => `${s.kind}:${s.name}`).sort();
    expect(names).toContain('class:User');
    expect(names).toContain('method:greet');
    expect(names).toContain('function:makeUser');
    expect(names).toContain('interface:UserInput');
  });

  it('returns empty array for empty source', () => {
    const symbols = indexTypeScript('manage', 'src/empty.ts', '');
    expect(symbols).toEqual([]);
  });

  it('encodes id with repo/path/kind/name/line', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexTypeScript('manage', 'src/user.ts', source);
    const userClass = symbols.find((s) => s.kind === 'class' && s.name === 'User');
    expect(userClass).toBeDefined();
    expect(userClass!.id).toMatch(/^manage#src\/user\.ts#class#User@\d+$/);
    expect(userClass!.line).toBeGreaterThan(0);
    expect(userClass!.endLine).toBeGreaterThanOrEqual(userClass!.line);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

```bash
pnpm test
```
Expected: FAIL with "Failed to resolve import '../indexer/typescript.js'".

- [ ] **Step 4: Implement the TypeScript indexer**

Create `packages/server/src/indexer/typescript.ts`:
```ts
import Parser from 'tree-sitter';
import TS from 'tree-sitter-typescript';
import type { CodeSymbol, RepoId, SymbolKind } from '@codemap/core';

const tsParser = new Parser();
tsParser.setLanguage(TS.typescript);

const tsxParser = new Parser();
tsxParser.setLanguage(TS.tsx);

const NODE_KIND: Record<string, SymbolKind> = {
  class_declaration: 'class',
  function_declaration: 'function',
  method_definition: 'method',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
};

function symId(repo: RepoId, file: string, kind: SymbolKind, name: string, line: number): string {
  return `${repo}#${file}#${kind}#${name}@${line}`;
}

export function indexTypeScript(repo: RepoId, file: string, source: string): CodeSymbol[] {
  if (source.length === 0) return [];
  const parser = file.endsWith('.tsx') ? tsxParser : tsParser;
  const tree = parser.parse(source);
  const out: CodeSymbol[] = [];

  function visit(node: Parser.SyntaxNode): void {
    const kind = NODE_KIND[node.type];
    if (kind) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const name = nameNode.text;
        const line = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        out.push({
          id: symId(repo, file, kind, name, line),
          repo, file, name, kind, line, endLine,
        });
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

- [ ] **Step 5: Run tests to verify pass**

```bash
pnpm test
```
Expected: 12 passed.

If tree-sitter complains about `Language` shape, ensure `tree-sitter-typescript` resolves `TS.typescript` (some versions use `TS.default.typescript`). Try `import * as TSModule from 'tree-sitter-typescript'` and inspect at runtime if mismatch.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/indexer/typescript.ts packages/server/src/__tests__/indexer.typescript.test.ts fixtures/mini-ts
git commit -m "feat(server): tree-sitter TypeScript indexer"
```

---

### Task 8: Indexer dispatch (per repo)

**Files:**
- Create: `packages/server/src/indexer/index.ts`

This module wraps walker + per-language indexer and returns a `GraphPatch` for a full repo bootstrap.

- [ ] **Step 1: Implement the indexer dispatcher**

Create `packages/server/src/indexer/index.ts`:
```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { walkRepo } from './walk.js';
import { indexTypeScript } from './typescript.js';

export async function indexRepoBootstrap(repo: RepoConfig): Promise<GraphPatch> {
  if (repo.lang !== 'ts') {
    // M1 supports TS only. Kotlin is added in a later plan.
    return {
      repo: repo.name,
      addedOrUpdated: { files: [], symbols: [] },
      removed: { files: [], symbols: [] },
    };
  }

  const paths = await walkRepo(repo.path, repo.lang, {
    include: repo.include,
    exclude: repo.exclude,
  });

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
    const fileSymbols = indexTypeScript(repo.name, rel, source);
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

- [ ] **Step 2: Run typecheck**

```bash
pnpm typecheck
```
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add packages/server/src/indexer/index.ts
git commit -m "feat(server): indexer dispatch — bootstrap repo to GraphPatch"
```

---

### Task 9: HTTP API (`/healthz`, `/api/tree`) (TDD)

**Files:**
- Create: `packages/server/src/api.ts`
- Create: `packages/server/src/__tests__/api.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/server/src/__tests__/api.test.ts`:
```ts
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
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.workspace).toBe('demo');
  });

  it('GET /api/tree?repo=manage returns seeded file list', async () => {
    const app = buildApp({ store: seededStore(), workspace: 'demo' });
    const res = await app.request('/api/tree?repo=manage');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.repo).toBe('manage');
    expect(body.files).toHaveLength(1);
    expect(body.files[0].path).toBe('src/user.ts');
  });

  it('GET /api/tree without repo returns 400', async () => {
    const app = buildApp({ store: new GraphStore(), workspace: 'demo' });
    const res = await app.request('/api/tree');
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```
Expected: FAIL with "Failed to resolve import '../api.js'".

- [ ] **Step 3: Implement the API**

Create `packages/server/src/api.ts`:
```ts
import { Hono } from 'hono';
import { GraphStore } from '@codemap/core';

export interface AppDeps {
  store: GraphStore;
  workspace: string;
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

  return app;
}
```

- [ ] **Step 4: Run tests to verify pass**

```bash
pnpm test
```
Expected: 15 passed.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/api.ts packages/server/src/__tests__/api.test.ts
git commit -m "feat(server): Hono API with /healthz and /api/tree"
```

---

### Task 10: Server entry (`codemap serve`) + smoke test

**Files:**
- Create: `packages/server/src/main.ts`
- Create: `examples/codemap.config.json`

- [ ] **Step 1: Create fixture workspace config**

Create `examples/codemap.config.json`:
```json
{
  "workspace": "codemap-demo",
  "port": 7878,
  "repos": [
    {
      "name": "mini",
      "path": "FIXTURE_ABS_PATH",
      "lang": "ts"
    }
  ]
}
```

We patch `FIXTURE_ABS_PATH` to the actual fixture path in the smoke run.

- [ ] **Step 2: Implement `main.ts`**

Create `packages/server/src/main.ts`:
```ts
#!/usr/bin/env node
import { serve } from '@hono/node-server';
import pino from 'pino';
import { GraphStore } from '@codemap/core';
import { loadConfig } from './config.js';
import { indexRepoBootstrap } from './indexer/index.js';
import { buildApp } from './api.js';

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
  serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    log.info({ port: info.port }, 'ready');
    console.log('ready');
  });
}

main().catch((err) => {
  log.error({ err }, 'fatal');
  process.exit(1);
});
```

- [ ] **Step 3: Run the server manually against the fixture**

```bash
# Generate a config with the absolute fixture path
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > /tmp/codemap-demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace /tmp/codemap-demo.json &
SERVER_PID=$!
sleep 2
curl -s http://127.0.0.1:7878/healthz
echo
curl -s 'http://127.0.0.1:7878/api/tree?repo=mini'
echo
kill $SERVER_PID
```

Expected:
- `/healthz` returns JSON with `"status":"ok"` and `"repos":["mini"]`.
- `/api/tree?repo=mini` returns JSON containing `"path":"src/user.ts"` and 1+ symbol id.

If `tsx` is not resolved, run `pnpm install` again.

- [ ] **Step 4: Restore `examples/codemap.config.json`**

Leave the file with the `FIXTURE_ABS_PATH` placeholder (so it's not user-specific) and document the substitution in the README.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/main.ts examples/codemap.config.json
git commit -m "feat(server): main entry — load config, bootstrap index, serve API"
```

---

### Task 11: README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace `README.md` with M1-level docs**

Create `README.md` with the exact content below. The outer fence is 4 backticks so that the inner triple-backtick code blocks render correctly — when you create the file, paste only what is inside the outer 4-backtick fence (not the fence itself).

````markdown
# codemap

멀티 레포 코드 지도 (CLI + 웹 뷰어 + MCP). 현재는 **M1 (server skeleton)** 단계입니다.

## 요구사항

- Node 20+
- pnpm 9+ (`corepack enable` 후 사용 권장)

## 설치 / 빌드

```bash
pnpm install
pnpm typecheck
pnpm test
```

## 서버 실행 (fixture 워크스페이스)

```bash
# fixture의 절대경로로 config 생성
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > /tmp/codemap-demo.json

# 서버 실행
pnpm --filter @codemap/server exec tsx src/main.ts --workspace /tmp/codemap-demo.json
```

다른 터미널에서:

```bash
curl http://127.0.0.1:7878/healthz
curl 'http://127.0.0.1:7878/api/tree?repo=mini'
```

## 다음 단계

다음 plan들이 추가될 예정:

- M2 Watcher + 증분 인덱스
- M3 Web Viewer
- M4 CLI
- M5 MCP server
- M6 Cross-repo linker
- M7 배포/문서

설계: `docs/superpowers/specs/2026-05-12-codemap-design.md`
````

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: README for M1 server skeleton usage"
```

---

## Final Verification

- [ ] **Step 1: Run full test suite**

```bash
pnpm test
```
Expected: 15 tests passing across `core` and `server`.

- [ ] **Step 2: Typecheck**

```bash
pnpm typecheck
```
Expected: no errors.

- [ ] **Step 3: One-shot smoke**

```bash
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > /tmp/codemap-demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace /tmp/codemap-demo.json &
SERVER_PID=$!
sleep 2
curl -fs http://127.0.0.1:7878/healthz | grep '"status":"ok"' || { echo FAIL; kill $SERVER_PID; exit 1; }
curl -fs 'http://127.0.0.1:7878/api/tree?repo=mini' | grep '"path":"src/user.ts"' || { echo FAIL; kill $SERVER_PID; exit 1; }
kill $SERVER_PID
echo "smoke OK"
```
Expected: `smoke OK`.

- [ ] **Step 4: Final commit if anything trailing**

If steps 1–3 surface any cleanup, commit it as:
```bash
git commit -am "chore: final cleanup for M1"
```

---

## Done When

- `pnpm test` green (15+ cases across 4 test files).
- `pnpm typecheck` green.
- Smoke loop above prints `smoke OK`.
- All commits on `main` with conventional commit prefixes.
