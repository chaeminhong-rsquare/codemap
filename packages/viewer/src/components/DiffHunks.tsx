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
