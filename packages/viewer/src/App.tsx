import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import type { CodeSymbol, FileNode, GraphPatch, CrossRepoEdge, FileDiff } from './api.js';
import { Tree } from './components/Tree.js';
import { Detail } from './components/Detail.js';
import { useLivePatches } from './ws-client.js';

const URL_PARAMS = new URLSearchParams(window.location.search);
const URL_REPO = URL_PARAMS.get('repo');
const URL_PATHS = URL_PARAMS.getAll('path');
// One of `?repo=name` / `?path=/abs/x` / nothing (fallback to 'mini'). When
// multiple `?path=` are present, the first is the primary view and the rest
// are attached too so cross-repo edges can resolve between them.
const HAS_PATH_MODE = URL_PATHS.length > 0;
const PRIMARY_SELECTOR: { repo: string } | { path: string } =
  URL_REPO ? { repo: URL_REPO }
    : HAS_PATH_MODE ? { path: URL_PATHS[0]! }
    : { repo: 'mini' };
// Optional deep-link targets: ?file=src/foo.ts&line=42 selects the first
// symbol in that file/line on initial load.
const INITIAL_TARGET_FILE = URL_PARAMS.get('file');
const INITIAL_TARGET_LINE = (() => {
  const raw = URL_PARAMS.get('line');
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
})();
const HISTORY_CAP = 50;

interface Snapshot {
  ts: number;
  diffs: FileDiff[];
}

const HIST_PREFIX = 'codemap:hist:';
// Path mode mints a distinct repo name per ad-hoc project dir, so persisted
// keys would accumulate unbounded and eventually exhaust the origin quota.
const HISTORY_KEYS_MAX = 12;
const histKey = (repo: string): string => `${HIST_PREFIX}${repo}`;

function loadHistory(repo: string): Snapshot[] {
  try {
    const raw = window.localStorage.getItem(histKey(repo));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Snapshot[]) : [];
  } catch {
    return [];
  }
}

// Evict the least-recently-active history blobs (by their newest snapshot
// ts) so the keyspace stays bounded. Runs after a successful write, so the
// just-written repo is always the freshest and never evicted.
function pruneHistoryKeys(): void {
  try {
    const entries: Array<{ key: string; ts: number }> = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(HIST_PREFIX)) continue;
      let ts = 0;
      try {
        const arr: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
        if (Array.isArray(arr) && arr.length > 0) {
          ts = Number((arr[arr.length - 1] as Snapshot)?.ts) || 0;
        }
      } catch { /* unparseable → treat as oldest */ }
      entries.push({ key, ts });
    }
    if (entries.length <= HISTORY_KEYS_MAX) return;
    entries.sort((a, b) => a.ts - b.ts);
    for (const e of entries.slice(0, entries.length - HISTORY_KEYS_MAX)) {
      window.localStorage.removeItem(e.key);
    }
  } catch { /* storage disabled */ }
}

function saveHistory(repo: string, history: Snapshot[]): void {
  try {
    window.localStorage.setItem(histKey(repo), JSON.stringify(history));
    pruneHistoryKeys();
  } catch {
    // Quota exceeded or storage disabled — history stays in-memory only.
  }
}

/**
 * First symbol declared in `repo`/`file`. When `line` is given, a symbol
 * whose range covers that line wins; otherwise the first one in the file.
 */
function findSymbolId(
  symbols: Map<string, CodeSymbol>,
  repo: string,
  file: string,
  line?: number,
): string | null {
  let firstInFile: string | null = null;
  for (const sym of symbols.values()) {
    if (sym.repo !== repo || sym.file !== file) continue;
    if (firstInFile === null) firstInFile = sym.id;
    if (line !== undefined && sym.line <= line && sym.endLine >= line) return sym.id;
  }
  return firstInFile;
}

export function App() {
  // The repo *name* may not be known until the server resolves the path
  // selector. Until tree/symbols return, `repo` is null and we render the
  // loading state.
  const [repo, setRepo] = useState<string | null>(
    'repo' in PRIMARY_SELECTOR ? PRIMARY_SELECTOR.repo : null,
  );
  const [files, setFiles] = useState<FileNode[] | null>(null);
  const [symbols, setSymbols] = useState<Map<string, CodeSymbol> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edges, setEdges] = useState<CrossRepoEdge[]>([]);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [followLive, setFollowLive] = useState(true);
  const [pinnedIndex, setPinnedIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setFiles(null);
    setSymbols(null);
    const crossRepoSel = HAS_PATH_MODE
      ? { paths: URL_PATHS }
      : PRIMARY_SELECTOR;
    Promise.all([
      api.tree(PRIMARY_SELECTOR),
      api.symbols(PRIMARY_SELECTOR),
      api.crossRepo(crossRepoSel),
    ])
      .then(([t, s, x]) => {
        if (cancelled) return;
        // Server echoes the resolved repo name in both tree + symbols
        // responses — they agree by construction. We trust `t.repo`.
        setRepo(t.repo);
        setFiles(t.files);
        const m = new Map<string, CodeSymbol>();
        for (const sym of s.symbols) m.set(sym.id, sym);
        setSymbols(m);
        setEdges(x.edges);
        if (INITIAL_TARGET_FILE) {
          const id = findSymbolId(m, t.repo, INITIAL_TARGET_FILE, INITIAL_TARGET_LINE ?? undefined);
          if (id) setSelectedId(id);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
    // Mount-once: inputs are immutable module scope; depending on `repo`
    // would refetch when the server echoes the resolved name via setRepo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      setHistory((prev) => {
        const entry: Snapshot = { ts: Date.now(), diffs: incomingDiffs };
        return prev.length >= HISTORY_CAP
          ? [...prev.slice(1), entry]
          : [...prev, entry];
      });
    }
  }, [repo]);

  useLivePatches({
    onPatch,
    onFocus: (candidates) => {
      const inThisRepo = candidates.filter((s) => s.repo === repo);
      if (inThisRepo.length > 0) setSelectedId(inThisRepo[0]!.id);
    },
  });

  // Restore persisted history once the repo name is known. Seeds only when
  // empty so a live patch that arrived during the initial fetch isn't lost.
  const restoredRef = useRef(false);
  useEffect(() => {
    restoredRef.current = false;
    if (!repo) return;
    const restored = loadHistory(repo);
    if (restored.length > 0) {
      setHistory((prev) => (prev.length > 0 ? prev : restored));
    }
    restoredRef.current = true;
  }, [repo]);

  // Persist debounced so a burst of live patches collapses to one write
  // (the array is re-serialized whole). Gated on restore: writing before
  // the restore effect ran would clobber a 50-entry blob with one entry.
  const saveTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!repo || !restoredRef.current || history.length === 0) return;
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveHistory(repo, history);
      saveTimer.current = null;
    }, 800);
    return () => {
      if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    };
  }, [repo, history]);

  const symbolsById = useMemo(() => symbols ?? new Map<string, CodeSymbol>(), [symbols]);
  const selected = selectedId ? (symbolsById.get(selectedId) ?? null) : null;

  const displayIndex = history.length === 0
    ? -1
    : (followLive ? history.length - 1 : Math.min(pinnedIndex, history.length - 1));
  const currentSnapshot = displayIndex >= 0 ? history[displayIndex]! : null;
  const currentDiffs = currentSnapshot?.diffs ?? [];

  // Jump to the snapshot being viewed — whether it arrived live or the user
  // stepped back through history. Selecting the first changed file's first
  // symbol keeps the tree, detail, and diff panel in sync; when no symbol
  // matches (non-code change, not-yet-indexed file) we clear the selection
  // so the diff panel falls back to showing the whole snapshot.
  const jumpedIdxRef = useRef(-1);
  useEffect(() => {
    if (displayIndex < 0 || displayIndex === jumpedIdxRef.current) return;
    const firstInRepo = history[displayIndex]?.diffs.find((d) => d.repo === repo);
    if (!firstInRepo || !repo || !symbols) return;
    jumpedIdxRef.current = displayIndex;
    const picked = findSymbolId(symbols, firstInRepo.repo, firstInRepo.file);
    setSelectedId((prev) => (prev === picked ? prev : picked));
  }, [displayIndex, history, repo, symbols]);

  const changedFiles = useMemo(
    () => new Set(currentDiffs.filter((d) => d.repo === repo).map((d) => d.file)),
    [currentDiffs, repo],
  );

  const goPrev = () => {
    if (history.length === 0) return;
    setFollowLive(false);
    setPinnedIndex((cur) => {
      const start = followLive ? history.length - 1 : Math.min(cur, history.length - 1);
      return Math.max(0, start - 1);
    });
  };
  const goNext = () => {
    if (history.length === 0) return;
    setPinnedIndex((cur) => {
      const start = followLive ? history.length - 1 : Math.min(cur, history.length - 1);
      return Math.min(history.length - 1, start + 1);
    });
    setFollowLive(false);
  };
  const goLive = () => setFollowLive(true);

  return (
    <div className="layout">
      <header className="header">
        <span className="brand">
          <span className="brand-mark">codemap<span className="dot">.</span></span>
          <span className="brand-rule" />
          <span className="brand-meta"><strong>{repo ?? '…'}</strong></span>
        </span>
        <span className="header-actions">
          <span className="live-pill">
            <span className="ind" />
            <span>live</span>
          </span>
        </span>
      </header>
      <main className="main">
        <aside className="pane pane-tree">
          {error && <div className="error">{error}</div>}
          {!error && (!files || !repo) && <div className="muted">loading…</div>}
          {!error && files && repo && (
            <Tree
              repo={repo}
              files={files}
              symbolsById={symbolsById}
              selectedId={selectedId}
              changedFiles={changedFiles}
              onSelect={(id) => { setSelectedId(id); setFollowLive(true); }}
            />
          )}
        </aside>
        <section className="pane pane-detail">
          <Detail
            symbol={selected}
            selector={repo ? { repo } : null}
            edges={edges}
            diffs={currentDiffs}
            history={{
              length: history.length,
              index: displayIndex,
              followLive,
              ts: currentSnapshot?.ts ?? null,
              onPrev: goPrev,
              onNext: goNext,
              onLive: goLive,
            }}
          />
        </section>
      </main>
    </div>
  );
}
