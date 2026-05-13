import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import type { CodeSymbol, FileNode } from './api.js';
import { Tree } from './components/Tree.js';
import { Detail } from './components/Detail.js';

const DEFAULT_REPO = new URLSearchParams(window.location.search).get('repo') ?? 'mini';

export function App() {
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
