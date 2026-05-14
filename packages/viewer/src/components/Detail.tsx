import type { CodeSymbol, CrossRepoEdge, FileDiff } from '../api.js';
import { CrossRepoEdges } from './CrossRepoEdges.js';
import { DiffHunks } from './DiffHunks.js';

interface DetailProps {
  symbol: CodeSymbol | null;
  edges: CrossRepoEdge[];
  diffs: FileDiff[];
}

export function Detail(props: DetailProps) {
  if (!props.symbol) {
    return (
      <div className="detail detail-empty" role="status">
        선택된 심볼이 없습니다. 좌측 트리에서 항목을 클릭하세요.
      </div>
    );
  }
  const s = props.symbol;
  return (
    <div className="detail">
      <h2>{s.name}</h2>
      <dl>
        <dt>kind</dt>
        <dd><span className={`badge badge-${s.kind}`}>{s.kind}</span></dd>
        <dt>repo</dt>
        <dd>{s.repo}</dd>
        <dt>file</dt>
        <dd><code>{s.file}</code></dd>
        <dt>lines</dt>
        <dd>{s.line}–{s.endLine}</dd>
        <dt>id</dt>
        <dd><code className="symbol-id">{s.id}</code></dd>
      </dl>
      <CrossRepoEdges symbol={s} edges={props.edges} />
      <DiffHunks symbol={s} diffs={props.diffs} />
    </div>
  );
}
