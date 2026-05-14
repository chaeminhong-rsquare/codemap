# codemap: Watcher Tracks All Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every file change in a watched repo — TS, Kotlin, README, JSON, anything — reaches the viewer as a diff, while symbol indexing stays language-scoped (no garbage symbols from non-code files).

**Architecture:** Drop the language-extension filter from `Watcher` so it emits all non-excluded file events. In `main.ts` onBatch, split the work: diff computation runs over every changed file (cache update + WS broadcast), while `incrementalIndex` is fed only the lang-matching subset. `SourceCache.rawFilesForRepo` gains an extension filter so the cross-repo linker doesn't accidentally scan markdown as TypeScript.

**Tech Stack:** Existing — chokidar, jsdiff, no new deps.

**Spec / origin:** User request 2026-05-14 ("얘가 수정하는걸 따라가야되는데 … 모든 파일도 그렇고"). Memory: `codemap-watcher-all-files`.
**Builds on:** All prior milestones (M1–M6 + diff display).

**Out of scope (later plans):**
- Default exclude pattern hardening (`*.log`, `**/coverage/**`, etc.) — separate quality plan.
- Binary file detection (we'll attempt to read everything as utf8; if read fails the file is silently skipped, but a giant `.zip` could waste cycles).
- Per-file-size limit (a 50MB log file change would do a huge diff).

---

## File Structure

```
codemap/
├── packages/
│   ├── server/
│   │   └── src/
│   │       ├── watcher.ts                                  [modify — drop lang filter]
│   │       ├── source-cache.ts                             [modify — extension filter in rawFilesForRepo]
│   │       ├── main.ts                                     [modify — split lang vs all batch]
│   │       └── __tests__/
│   │           ├── watcher.test.ts                         [modify — add markdown-fires test]
│   │           └── source-cache.test.ts                    [modify — add extension-filter test]
│   └── viewer/                                             [no changes]
└── README.md                                               [modify — note coverage]
```

The watcher's responsibility narrows: emit events for any file under the repo path (minus excludes). Language classification moves to consumers — indexer and linker filter by file extension internally.

---

### Task 1: SourceCache extension filter (TDD)

**Files:**
- Modify: `packages/server/src/source-cache.ts`
- Modify: `packages/server/src/__tests__/source-cache.test.ts`

We tag every cached file with whatever `lang` the caller asks for in `rawFilesForRepo`. After the watcher change, the cache will hold `.md`/`.json`/`.css` etc., and tagging those as `'ts'` would let `findCrossRepoEdges` scan them. Add an extension filter so only lang-matching files come out.

- [ ] **Step 1: Write the failing test**

Append to `packages/server/src/__tests__/source-cache.test.ts` (inside the existing `describe('SourceCache', …)`):
```ts
  it('rawFilesForRepo filters out files whose extension does not match the lang', () => {
    const c = new SourceCache();
    c.set('repo', 'src/u.ts', 'export const x = 1;');
    c.set('repo', 'src/v.tsx', '<div/>');
    c.set('repo', 'README.md', '# hi');
    c.set('repo', 'package.json', '{}');
    c.set('repo', 'A.kt', 'class A {}');

    const ts = c.rawFilesForRepo('repo', 'ts').map((f) => f.file).sort();
    expect(ts).toEqual(['src/u.ts', 'src/v.tsx']);

    const kt = c.rawFilesForRepo('repo', 'kotlin').map((f) => f.file).sort();
    expect(kt).toEqual(['A.kt']);
  });
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 1 new failure — the appended test asserts only `.ts/.tsx` come back for `lang='ts'`, but the current implementation returns every entry whose key starts with `repo#`.

- [ ] **Step 3: Implement the filter**

In `packages/server/src/source-cache.ts`, modify `rawFilesForRepo` to add an extension filter:
```ts
  rawFilesForRepo(repo: string, lang: 'ts' | 'kotlin'): RawFile[] {
    const prefix = `${repo}#`;
    const extRe = lang === 'ts' ? /\.tsx?$/ : /\.kt$/;
    const out: RawFile[] = [];
    for (const [key, source] of this.byKey) {
      if (!key.startsWith(prefix)) continue;
      const file = key.slice(prefix.length);
      if (!extRe.test(file)) continue;
      out.push({ repo, file, lang, source });
    }
    return out;
  }
```

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **86 passed** (85 prior + 1 new). The existing 3 SourceCache tests still pass — they only insert lang-matching files.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/source-cache.ts packages/server/src/__tests__/source-cache.test.ts
git commit -m "feat(server): SourceCache.rawFilesForRepo filters by lang extension"
```

---

### Task 2: Watcher emits every file (TDD)

**Files:**
- Modify: `packages/server/src/watcher.ts`
- Modify: `packages/server/src/__tests__/watcher.test.ts`

Drop `LANG_GLOB` from the per-event predicate so the watcher reports changes to `.md`, `.json`, `.css`, anything under the repo (still respecting `exclude` globs).

- [ ] **Step 1: Write the failing test**

Append to `packages/server/src/__tests__/watcher.test.ts` (inside the existing `describe('Watcher', …)`):
```ts
  it('emits a batch when a non-code file (markdown) is modified', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codemap-watch-md-'));
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'README.md'), '# hi\n');
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');

    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 50, onBatch: (b) => { events.push(b); } });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(300);

    events.length = 0;
    await writeFile(join(root, 'README.md'), '# hi there\n');
    await wait(400);

    expect(events.length).toBeGreaterThan(0);
    expect(events.flatMap((e) => e.changed)).toContain('README.md');
  });
```

- [ ] **Step 2: Run to confirm failure**

```bash
pnpm test
```
Expected: 1 new failure — current watcher filters `.md` out via `LANG_GLOB`.

- [ ] **Step 3: Update `watcher.ts`**

Open `packages/server/src/watcher.ts` and:

1. Delete the `LANG_GLOB` constant entirely (the `Record<'ts'|'kotlin', RegExp>` definition).

2. Inside the `add(repo)` method, remove the `langRe` lookup and the `isCode(abs)` predicate. The `enqueue` closure should no longer gate on file extension. The block to remove looks like:
```ts
    const langRe = LANG_GLOB[repo.lang];
    const isCode = (abs: string): boolean => langRe.test(abs);
```
And inside `enqueue`, the early-return:
```ts
      if (!isCode(abs)) return;
```

After the edit, `enqueue` looks like:
```ts
    const enqueue = (abs: string, kind: 'changed' | 'removed'): void => {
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
```

3. The `WatchedRepo.lang` field stays in the interface — main.ts and the consumer side still need it for indexer dispatch, even though the watcher itself no longer reads it. Leaving the field in place is intentional.

- [ ] **Step 4: Run to confirm pass**

```bash
pnpm test
```
Expected: **87 passed** (86 prior + 1 new). The existing 3 watcher tests still pass — they only test `.ts` changes and `unlink`, both of which the new behavior also reports.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/watcher.ts packages/server/src/__tests__/watcher.test.ts
git commit -m "feat(server): Watcher emits events for every file under the repo"
```

---

### Task 3: main.ts splits lang-only indexing from all-file diffing

**Files:**
- Modify: `packages/server/src/main.ts`

The current `onBatch` passes the full `batch.changed`/`batch.removed` arrays to `incrementalIndex`. With the watcher now reporting `.md`, `.json`, etc., we must filter those out before the indexer sees them — otherwise the TS/Kotlin tree-sitter parsers will try to parse markdown as code (mostly emits 0 symbols, but wastes CPU and could throw on huge files). Diff computation, in contrast, runs on every file.

- [ ] **Step 1: Open `packages/server/src/main.ts`** and find the `onBatch` callback.

- [ ] **Step 2: Add an extension filter near the top of the file**

Below the imports and above the `parseArgs` function, add:
```ts
const LANG_EXT: Record<'ts' | 'kotlin', RegExp> = {
  ts: /\.tsx?$/,
  kotlin: /\.kt$/,
};
```

- [ ] **Step 3: Filter `batch.changed`/`batch.removed` before passing to `incrementalIndex`**

Inside the existing `onBatch` async callback, locate the line:
```ts
        const patch = await incrementalIndex(repo, store, batch.changed, batch.removed);
```

Replace it with:
```ts
        // Diff computation runs on every changed file (loop above). Symbol
        // indexing is language-scoped — feed incrementalIndex only the files
        // whose extension matches this repo's lang.
        const langRe = LANG_EXT[repo.lang];
        const langChanged = batch.changed.filter((rel) => langRe.test(rel));
        const langRemoved = batch.removed.filter((rel) => langRe.test(rel));
        const patch = await incrementalIndex(repo, store, langChanged, langRemoved);
```

The surrounding lines (`store.applyPatch(patch)`, `broadcaster.broadcast(...)`, the log line) remain unchanged.

- [ ] **Step 4: Confirm typecheck + tests**

```bash
pnpm typecheck
pnpm test
```
Expected: **87 passed**, typecheck clean.

- [ ] **Step 5: Manual smoke**

```bash
pkill -f "tsx src/main.ts" 2>/dev/null; sleep 1
mkdir -p .codemap
ABS=$(pwd)/fixtures/mini-ts
sed "s|FIXTURE_ABS_PATH|$ABS|" examples/codemap.config.json > .codemap/demo.json
pnpm --filter @codemap/server exec tsx src/main.ts --workspace "$(pwd)/.codemap/demo.json" &
SERVER_PID=$!
sleep 2

# Connect WS and wait for a patch that diffs a NON-CODE file
WS_OUT=$(NODE_PATH=packages/server/node_modules node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:7878/ws');
ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === 'patch' && m.diffs && m.diffs.some((x) => x.file === 'README.md')) {
    process.stdout.write(d.toString().slice(0, 600));
    process.exit(0);
  }
});
setTimeout(() => process.exit(1), 8000);
" &
WS_PID=$!

sleep 1
# Create and modify a markdown file inside the fixture
echo '# v1' > fixtures/mini-ts/README.md
sleep 2
echo '# v2' > fixtures/mini-ts/README.md
sleep 3
rm fixtures/mini-ts/README.md
wait $WS_PID
)

echo "$WS_OUT" | grep -q '"file":"README.md"' || { echo FAIL_NO_MD; kill $SERVER_PID; exit 1; }
echo "$WS_OUT" | grep -q '"hunks"' || { echo FAIL_NO_HUNKS; kill $SERVER_PID; exit 1; }

kill $SERVER_PID
wait 2>/dev/null
echo "smoke OK"
```

Expected: `smoke OK`. The README.md change must produce a patch broadcast containing a FileDiff entry with that file. If `FAIL_NO_MD`, the watcher still filters by lang — re-verify Task 2's deletion of `langRe`.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/main.ts
git commit -m "feat(server): split lang-filtered indexing from all-file diff capture in onBatch"
```

---

### Task 4: README + final regression

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update the "Diff display 동작" section**

Open `README.md`. Find the "Diff display 동작 (간단 데모)" section (added in the diff-display plan). Replace its body with:

```markdown
## Diff display 동작 (간단 데모)

워크스페이스 내 **어떤 파일이라도** 수정하면 우측 디테일 패널 하단에 "Latest changes" diff hunk가 1초 안에 등장합니다 (TS/Kotlin 같은 코드 파일은 인덱스 갱신과 함께, README/JSON/CSS 같은 비코드 파일은 트리는 그대로 두고 diff만).

1. 위 단일 레포 데모를 띄움 + 브라우저 `?repo=mini` 열어둠.
2. (선택) 트리에서 `User` 클래스 선택. 선택 없이도 diffs는 "Workspace activity"로 보임.
3. 다른 터미널에서 `echo '// trigger change' >> fixtures/mini-ts/src/user.ts` → 추가된 라인이 초록색으로 보임.
4. 비코드 파일도 동작: `echo '# hi' > fixtures/mini-ts/README.md` → README.md diff가 패널에 등장 (트리는 변하지 않음).
5. 정리: `sed -i '' -e '/^\/\/ trigger change$/d' fixtures/mini-ts/src/user.ts && rm -f fixtures/mini-ts/README.md`
```

- [ ] **Step 2: Commit README**

```bash
git add README.md
git commit -m "docs: README notes that diff display covers non-code files too"
```

- [ ] **Step 3: Full regression**

```bash
pnpm test
pnpm typecheck
```
Expected: **87 passed**, typecheck clean.

If either fails, find the first failing test/error and fix it before reporting.

## Important

- Kill any lingering server before reporting (`pkill -f "tsx src/main.ts"`).
- The smoke test creates and deletes a `README.md` inside `fixtures/mini-ts/`. If the script aborts mid-run leaving the file, remove it manually.

## Before You Begin

Questions?

## Your Job

Update README, commit, run regression, report.

## Self-Review

- README mentions non-code file coverage.
- 87 tests pass.
- typecheck clean.

## Report Format

- **Status:** DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT
- pnpm test (87?)
- pnpm typecheck (clean?)
- `git log --oneline -3`
- `git status --short`

---

## Done When

- 87 tests passing (was 85; added: 1 SourceCache extension filter + 1 Watcher non-code event).
- `pnpm typecheck` clean.
- Live: `echo '# hi' > anyfile.md` inside a watched repo triggers a `{ type:'patch', diffs:[{file:'anyfile.md', hunks}] }` over WS within ~1s.
- Symbol tree is unchanged when non-code files are edited.
- README documents the broadened coverage.
- All commits on `feat/m1-server-skeleton`.
