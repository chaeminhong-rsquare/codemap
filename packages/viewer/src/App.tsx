import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import type { CodeSymbol, FileNode, GraphPatch, CrossRepoEdge, FileDiff } from './api.js';
import { Tree } from './components/Tree.js';
import { Detail } from './components/Detail.js';
import { useLivePatches } from './ws-client.js';

const DEFAULT_REPO = new URLSearchParams(window.location.search).get('repo') ?? 'mini';
const HISTORY_CAP = 50;

interface Snapshot {
  ts: number;
  diffs: FileDiff[];
}

export function App() {
  const [repo] = useState<string>(DEFAULT_REPO);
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
    Promise.all([api.tree(repo), api.symbols(repo), api.crossRepo(repo)])
      .then(([t, s, x]) => {
        if (cancelled) return;
        setFiles(t.files);
        const m = new Map<string, CodeSymbol>();
        for (const sym of s.symbols) m.set(sym.id, sym);
        setSymbols(m);
        setEdges(x.edges);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [repo]);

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

  // Auto-jump on incoming snapshot — only when following live, so a user
  // browsing past history is never disrupted.
  const lastHistoryLenRef = useRef(0);
  useEffect(() => {
    const grew = history.length > lastHistoryLenRef.current;
    lastHistoryLenRef.current = history.length;
    if (!grew || !followLive) return;
    const last = history[history.length - 1];
    if (!last) return;
    const firstInRepo = last.diffs.find((d) => d.repo === repo);
    if (!firstInRepo) return;
    const map = symbols ?? new Map<string, CodeSymbol>();
    for (const sym of map.values()) {
      if (sym.repo === firstInRepo.repo && sym.file === firstInRepo.file) {
        setSelectedId(sym.id);
        break;
      }
    }
  }, [history, followLive, repo, symbols]);

  const symbolsById = useMemo(() => symbols ?? new Map<string, CodeSymbol>(), [symbols]);
  const selected = selectedId ? (symbolsById.get(selectedId) ?? null) : null;

  const displayIndex = history.length === 0
    ? -1
    : (followLive ? history.length - 1 : Math.min(pinnedIndex, history.length - 1));
  const currentSnapshot = displayIndex >= 0 ? history[displayIndex]! : null;
  const currentDiffs = currentSnapshot?.diffs ?? [];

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
          <span className="brand-meta"><strong>{repo}</strong></span>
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
          {!error && !files && <div className="muted">loading…</div>}
          {!error && files && (
            <Tree
              repo={repo}
              files={files}
              symbolsById={symbolsById}
              selectedId={selectedId}
              onSelect={(id) => { setSelectedId(id); setFollowLive(true); }}
            />
          )}
        </aside>
        <section className="pane pane-detail">
          <Detail
            symbol={selected}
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
