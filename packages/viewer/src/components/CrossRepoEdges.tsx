import type { CodeSymbol, CrossRepoEdge } from '../api.js';

interface Props {
  symbol: CodeSymbol;
  edges: CrossRepoEdge[];
}

function jumpUrl(repo: string, file: string, line: number): string {
  const params = new URLSearchParams();
  params.set('repo', repo);
  params.set('file', file);
  params.set('line', String(line));
  return `${window.location.pathname}?${params.toString()}`;
}

export function CrossRepoEdges(props: Props) {
  const relevant = props.edges.filter(
    (e) => (e.fe.repo === props.symbol.repo && e.fe.file === props.symbol.file)
        || (e.be.repo === props.symbol.repo && e.be.file === props.symbol.file),
  );
  if (relevant.length === 0) return null;

  return (
    <section className="cross-repo" aria-label="cross-repo edges">
      <div className="section-head">
        <h3>cross-repo edges</h3>
        <span className="rule" />
        <span className="meta">{relevant.length} link{relevant.length === 1 ? '' : 's'}</span>
      </div>
      <ul>
        {relevant.map((e, i) => {
          const fromSelected = e.fe.repo === props.symbol.repo && e.fe.file === props.symbol.file;
          const left = fromSelected ? e.fe : e.be;
          const right = fromSelected ? e.be : e.fe;
          const arrow = fromSelected ? '→' : '←';
          const methodBadge = e.be.method;
          return (
            <li key={`${i}-${e.fe.file}-${e.be.file}`}>
              <a
                className="edge-target current"
                href={jumpUrl(left.repo, left.file, left.line)}
                title={`${left.repo}/${left.file}:${left.line}`}
              >
                {left.repo}/{left.file}:{left.line}
              </a>
              <span className="muted">{arrow}</span>
              <span className={`badge badge-method`}>{methodBadge}</span>
              <a
                className="edge-target other"
                href={jumpUrl(right.repo, right.file, right.line)}
                title={`${right.repo}/${right.file}:${right.line}`}
              >
                {right.repo}/{right.file}:{right.line}
              </a>
              <span className="muted">· {e.fe.path}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
