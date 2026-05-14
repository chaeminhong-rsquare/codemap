import type { CodeSymbol, CrossRepoEdge } from '../api.js';

interface Props {
  symbol: CodeSymbol;
  edges: CrossRepoEdge[];
}

export function CrossRepoEdges(props: Props) {
  // Show edges where either side touches the selected symbol's file.
  const relevant = props.edges.filter(
    (e) => (e.fe.repo === props.symbol.repo && e.fe.file === props.symbol.file)
        || (e.be.repo === props.symbol.repo && e.be.file === props.symbol.file),
  );
  if (relevant.length === 0) return null;

  return (
    <section className="cross-repo" aria-label="cross-repo edges">
      <h3>Cross-repo edges</h3>
      <ul>
        {relevant.map((e, i) => {
          const fromSelected = e.fe.repo === props.symbol.repo && e.fe.file === props.symbol.file;
          const left = fromSelected ? e.fe : e.be;
          const right = fromSelected ? e.be : e.fe;
          const arrow = fromSelected ? '→' : '←';
          const methodBadge = e.be.method;
          return (
            <li key={`${i}-${e.fe.file}-${e.be.file}`}>
              <code>{left.repo}/{left.file}:{left.line}</code>
              <span className="muted"> {arrow} </span>
              <span className={`badge badge-method`}>{methodBadge}</span>{' '}
              <code>{right.repo}/{right.file}:{right.line}</code>
              <span className="muted"> · {e.fe.path}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
