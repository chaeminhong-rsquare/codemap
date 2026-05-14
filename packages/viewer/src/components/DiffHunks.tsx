import type { CodeSymbol, FileDiff } from '../api.js';

interface Props {
  symbol: CodeSymbol | null;
  diffs: FileDiff[];
}

export function DiffHunks(props: Props) {
  // When a symbol is selected, narrow to that file. Otherwise show every
  // recent diff (workspace-wide activity feed).
  const relevant = props.symbol
    ? props.diffs.filter((d) => d.repo === props.symbol!.repo && d.file === props.symbol!.file)
    : props.diffs;
  if (relevant.length === 0) return null;

  return (
    <section className="diff" aria-label="recent file diff">
      <h3>{props.symbol ? 'Latest changes' : `Latest changes — ${relevant.length} file${relevant.length === 1 ? '' : 's'}`}</h3>
      {relevant.map((d, di) => (
        <div className="diff-file" key={`${di}-${d.file}`}>
          {!props.symbol && (
            <div className="diff-file-header"><code>{d.repo}/{d.file}</code></div>
          )}
          {d.hunks.map((h, hi) => (
            <div className="diff-hunk" key={`${hi}-${h.newStart}`}>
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
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
