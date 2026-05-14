import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import type { CodeSymbol, FileNode, GraphPatch, CrossRepoEdge, FileDiff } from './api.js';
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
  const [edges, setEdges] = useState<CrossRepoEdge[]>([]);
  const [diffs, setDiffs] = useState<FileDiff[]>([]);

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
      setDiffs((prev) => {
        const byKey = new Map<string, FileDiff>();
        for (const d of prev) byKey.set(`${d.repo}#${d.file}`, d);
        for (const d of incomingDiffs) byKey.set(`${d.repo}#${d.file}`, d);
        return [...byKey.values()];
      });
      // Auto-follow CC's edits: jump selection to the first symbol in the
      // first changed file of this repo, so the Detail panel always shows
      // what was just modified.
      const firstInRepo = incomingDiffs.find((d) => d.repo === repo);
      if (firstInRepo) {
        setSymbols((curSyms) => {
          const map = curSyms ?? new Map<string, CodeSymbol>();
          for (const sym of map.values()) {
            if (sym.repo === firstInRepo.repo && sym.file === firstInRepo.file) {
              setSelectedId(sym.id);
              break;
            }
          }
          return curSyms;
        });
      }
    }
  }, [repo]);

  useLivePatches({
    onPatch,
    onFocus: (candidates) => {
      const inThisRepo = candidates.filter((s) => s.repo === repo);
      if (inThisRepo.length > 0) setSelectedId(inThisRepo[0]!.id);
    },
  });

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
          <Detail symbol={selected} edges={edges} diffs={diffs} />
        </section>
      </main>
    </div>
  );
}
