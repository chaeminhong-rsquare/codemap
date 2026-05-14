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

  const meta = props.symbol
    ? null
    : `${relevant.length} file${relevant.length === 1 ? '' : 's'}`;

  return (
    <section className="diff" aria-label="recent file diff">
      <div className="section-head">
        <h3>latest changes</h3>
        <span className="rule" />
        {meta && <span className="meta">{meta}</span>}
      </div>
      {relevant.map((d, di) => (
        <div className="diff-file" key={`${di}-${d.file}`}>
          {!props.symbol && (
            <div className="diff-file-header"><code>{d.repo}/{d.file}</code></div>
          )}
          {d.hunks.map((h, hi) => {
            let oldLine = h.oldStart;
            let newLine = h.newStart;
            return (
              <div className="diff-hunk" key={`${hi}-${h.newStart}`}>
                <div className="diff-hunk-header" aria-hidden="true">
                  <span>@@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@</span>
                </div>
                {h.lines.map((line, li) => {
                  const first = line.charAt(0);
                  const isAdd = first === '+';
                  const isRem = first === '-';
                  const cls = isAdd ? 'diff-add' : isRem ? 'diff-remove' : 'diff-ctx';
                  const marker = isAdd ? '+' : isRem ? '−' : ' ';
                  let showNo = '';
                  if (isAdd) {
                    showNo = String(newLine);
                    newLine += 1;
                  } else if (isRem) {
                    showNo = String(oldLine);
                    oldLine += 1;
                  } else {
                    showNo = String(newLine);
                    oldLine += 1;
                    newLine += 1;
                  }
                  return (
                    <div className={`diff-line ${cls}`} key={li}>
                      <span className="lineno">{showNo}</span>
                      <span className="marker">{marker}</span>
                      <span className="code">{line.slice(1)}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
