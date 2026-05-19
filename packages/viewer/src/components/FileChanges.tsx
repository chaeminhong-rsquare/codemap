import { useEffect, useState } from 'react';
import { api, type CodeSymbol, type RepoSelector, type DiffHunk } from '../api.js';
import { SplitHunk } from './DiffHunks.js';
import { SourceView } from './SourceView.js';

interface Props {
  selector: RepoSelector;
  symbol: CodeSymbol;
}

interface Loaded {
  hunks: DiffHunk[];
  source: string | null;
}

// "File changes" tab: the selected file's working-tree diff (baseline =
// last-indexed source vs disk). When there's no diff it falls back to the
// whole-file source so an unchanged file still shows its code.
export function FileChanges({ selector, symbol }: Props) {
  const [state, setState] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState(null);
    setError(null);
    api.fileDiff(selector, symbol.file)
      .then(async (d) => {
        if (cancelled) return;
        if (d.hunks.length > 0) {
          setState({ hunks: d.hunks, source: null });
          return;
        }
        const f = await api.file(selector, symbol.file);
        if (!cancelled) setState({ hunks: [], source: f.source });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => { cancelled = true; };
  }, [selector, symbol.repo, symbol.file]);

  if (error) return <div className="error">{error}</div>;
  if (!state) return <div className="muted">loading…</div>;

  if (state.hunks.length > 0) {
    return (
      <div className="split-file">
        {state.hunks.map((h, i) => (
          <SplitHunk key={`${i}-${h.newStart}`} hunk={h} file={symbol.file} />
        ))}
      </div>
    );
  }
  return (
    <SourceView
      source={state.source ?? ''}
      file={symbol.file}
      hiStart={symbol.line}
      hiEnd={symbol.endLine}
    />
  );
}
