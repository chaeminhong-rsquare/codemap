import { useState } from 'react';
import type { CodeSymbol, CrossRepoEdge, FileDiff, RepoSelector } from '../api.js';
import { CrossRepoEdges } from './CrossRepoEdges.js';
import { DiffHunks } from './DiffHunks.js';
import { FileChanges } from './FileChanges.js';

export interface HistoryNavProps {
  length: number;
  index: number;
  followLive: boolean;
  ts: number | null;
  onPrev: () => void;
  onNext: () => void;
  onLive: () => void;
}

interface DetailProps {
  symbol: CodeSymbol | null;
  selector: RepoSelector | null;
  edges: CrossRepoEdge[];
  diffs: FileDiff[];
  history: HistoryNavProps;
}

type Mode = 'changes' | 'trigger';

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function HistoryNav(props: HistoryNavProps) {
  if (props.length === 0) return null;
  const atFirst = props.index <= 0;
  const atLast = props.index >= props.length - 1;
  return (
    <div className="history" role="group" aria-label="diff history navigation">
      <button className="prev" onClick={props.onPrev} disabled={atFirst && !props.followLive} aria-label="previous change" title="이전 변경">‹</button>
      <span className="pos">{props.index + 1} / {props.length}</span>
      <button className="next" onClick={props.onNext} disabled={atLast && !props.followLive} aria-label="next change" title="다음 변경">›</button>
      <button
        className={`live-btn ${props.followLive ? 'is-live' : ''}`}
        onClick={props.onLive}
        title={props.followLive ? '실시간 추적 중' : '실시간으로 돌아가기'}
      >
        {props.followLive ? '● live' : 'go live'}
      </button>
      {props.ts !== null && <span className="ts">{formatTime(props.ts)}</span>}
    </div>
  );
}

export function Detail(props: DetailProps) {
  const [mode, setMode] = useState<Mode>('changes');

  if (!props.symbol) {
    if (props.history.length === 0) {
      return (
        <div className="detail-empty">
          좌측 트리에서 심볼을 선택하거나, 워크스페이스의 파일을 수정하면 여기에 변경 내역이 표시됩니다.
        </div>
      );
    }
    return (
      <div className="detail">
        <div className="activity-heading">
          <h2>workspace activity</h2>
          <span style={{ flex: 1 }} />
          <HistoryNav {...props.history} />
        </div>
        <DiffHunks symbol={null} diffs={props.diffs} />
      </div>
    );
  }

  const s = props.symbol;
  const fileSegments = [s.repo, ...s.file.split('/')];
  return (
    <div className="detail">
      <div className="detail-breadcrumb">
        {fileSegments.map((seg, i) => (
          <span key={i}>
            <span className={i === fileSegments.length - 1 ? 'crumb-leaf' : 'crumb'}>{seg}</span>
            {i < fileSegments.length - 1 && <span className="crumb-sep"> ⁄ </span>}
          </span>
        ))}
      </div>
      <div className="detail-heading">
        <h2>{s.name}</h2>
        <span className="kind-line">{s.kind} · L{s.line}–{s.endLine}</span>
        <span style={{ flex: 1 }} />
        <div className="mode-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={mode === 'changes'}
            className={`mode-tab${mode === 'changes' ? ' active' : ''}`}
            onClick={() => setMode('changes')}
          >
            파일 변경
          </button>
          <button
            role="tab"
            aria-selected={mode === 'trigger'}
            className={`mode-tab${mode === 'trigger' ? ' active' : ''}`}
            onClick={() => setMode('trigger')}
          >
            트리거
          </button>
        </div>
      </div>
      {mode === 'changes' && props.selector ? (
        <FileChanges selector={props.selector} symbol={s} />
      ) : (
        <>
          <dl>
            <dt>kind</dt>
            <dd><span className={`badge badge-${s.kind}`}>{s.kind}</span></dd>
            <dt>repo</dt>
            <dd>{s.repo}</dd>
            <dt>file</dt>
            <dd><code>{s.file}</code></dd>
            <dt>lines</dt>
            <dd>{s.line}–{s.endLine}</dd>
          </dl>
          <CrossRepoEdges symbol={s} edges={props.edges} />
          <div className="trigger-bar">
            <span className="trigger-label">live trigger</span>
            <span style={{ flex: 1 }} />
            <HistoryNav {...props.history} />
          </div>
          <DiffHunks symbol={s} diffs={props.diffs} />
        </>
      )}
    </div>
  );
}
