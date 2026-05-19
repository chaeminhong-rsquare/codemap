import { useEffect, useState } from 'react';
import type { CodeSymbol, DiffHunk as DiffHunkT, FileDiff } from '../api.js';
import { guessLang, tokenizeLines, type Token } from '../highlight.js';

interface Props {
  symbol: CodeSymbol | null;
  diffs: FileDiff[];
}

export function DiffHunks(props: Props) {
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
          {d.hunks.map((h, hi) => (
            <SplitHunk key={`${hi}-${h.newStart}`} hunk={h} file={d.file} />
          ))}
        </div>
      ))}
    </section>
  );
}

interface SideCell {
  no: number;
  idx: number;
}
interface Row {
  left: SideCell | null;
  right: SideCell | null;
  // paired = zipped del+add pair; both may be non-null but content differs
  paired: boolean;
}

// Zip del/add runs into rows — context lines span both columns; del/add pairs
// show old (left) beside new (right) IntelliJ-style.
function buildRows(hunk: DiffHunkT): Row[] {
  const rows: Row[] = [];
  let oldNo = hunk.oldStart;
  let newNo = hunk.newStart;
  let oldIdx = 0;
  let newIdx = 0;
  let del: SideCell[] = [];
  let add: SideCell[] = [];

  const flush = (): void => {
    const n = Math.max(del.length, add.length);
    for (let i = 0; i < n; i++) {
      rows.push({ left: del[i] ?? null, right: add[i] ?? null, paired: true });
    }
    del = [];
    add = [];
  };

  for (const line of hunk.lines) {
    const c = line.charAt(0);
    if (c === '+') {
      add.push({ no: newNo++, idx: newIdx++ });
    } else if (c === '-') {
      del.push({ no: oldNo++, idx: oldIdx++ });
    } else {
      flush();
      rows.push({
        left: { no: oldNo++, idx: oldIdx++ },
        right: { no: newNo++, idx: newIdx++ },
        paired: false,
      });
    }
  }
  flush();
  return rows;
}

// Returns the changed character range for each side using common prefix/suffix.
// [aStart, aEnd, bStart, bEnd] — the changed portions are a[aStart:aEnd] and b[bStart:bEnd].
function charDiffRange(a: string, b: string): [number, number, number, number] {
  let p = 0;
  const minLen = Math.min(a.length, b.length);
  while (p < minLen && a[p] === b[p]) p++;
  let ae = a.length;
  let be = b.length;
  while (ae > p && be > p && a[ae - 1] === b[be - 1]) { ae--; be--; }
  return [p, ae, p, be];
}

// Split syntax tokens so characters in [hlStart, hlEnd) get hl=true.
type HLSpan = { content: string; color?: string; hl: boolean };

function splitTokens(tokens: Token[], hlStart: number, hlEnd: number): HLSpan[] {
  const result: HLSpan[] = [];
  let pos = 0;
  for (const tok of tokens) {
    const tEnd = pos + tok.content.length;
    if (hlEnd <= hlStart || tEnd <= hlStart || pos >= hlEnd) {
      result.push({ content: tok.content, color: tok.color, hl: false });
    } else if (pos >= hlStart && tEnd <= hlEnd) {
      result.push({ content: tok.content, color: tok.color, hl: true });
    } else {
      const a = Math.max(hlStart, pos) - pos;
      const b = Math.min(hlEnd, tEnd) - pos;
      if (a > 0) result.push({ content: tok.content.slice(0, a), color: tok.color, hl: false });
      result.push({ content: tok.content.slice(a, b), color: tok.color, hl: true });
      if (b < tok.content.length) result.push({ content: tok.content.slice(b), color: tok.color, hl: false });
    }
    pos = tEnd;
  }
  return result;
}

export function SplitHunk({ hunk, file }: { hunk: DiffHunkT; file: string }) {
  const lang = guessLang(file);
  const oldSeq = hunk.lines.filter((l) => l.charAt(0) !== '+').map((l) => l.slice(1));
  const newSeq = hunk.lines.filter((l) => l.charAt(0) !== '-').map((l) => l.slice(1));
  const rows = buildRows(hunk);

  const [oldTok, setOldTok] = useState<Token[][] | null>(null);
  const [newTok, setNewTok] = useState<Token[][] | null>(null);
  const oldText = oldSeq.join('\n');
  const newText = newSeq.join('\n');

  useEffect(() => {
    let cancelled = false;
    if (!lang) { setOldTok(null); setNewTok(null); return; }
    tokenizeLines(oldText, lang).then((r) => { if (!cancelled) setOldTok(r); });
    tokenizeLines(newText, lang).then((r) => { if (!cancelled) setNewTok(r); });
    return () => { cancelled = true; };
  }, [oldText, newText, lang]);

  const renderLine = (
    tok: Token[][] | null,
    seq: string[],
    idx: number,
    hl?: [number, number],
  ) => {
    const line = seq[idx] ?? '';
    const lineTokens = tok?.[idx];

    if (hl && hl[1] > hl[0]) {
      const raw = lineTokens
        ? splitTokens(lineTokens, hl[0], hl[1])
        : [
            { content: line.slice(0, hl[0]), hl: false, color: undefined },
            { content: line.slice(hl[0], hl[1]), hl: true, color: undefined },
            { content: line.slice(hl[1]), hl: false, color: undefined },
          ].filter((s) => s.content.length > 0);

      // Group consecutive hl/non-hl spans → single wrapper per group for
      // a continuous background instead of per-token fragmented highlights.
      type Group = { hl: boolean; items: HLSpan[] };
      const groups: Group[] = [];
      for (const s of raw) {
        const last = groups[groups.length - 1];
        if (last && last.hl === s.hl) last.items.push(s);
        else groups.push({ hl: s.hl, items: [s] });
      }

      return groups.map((g, gi) => {
        const inner = g.items.map((s, i) => (
          <span key={i} style={s.color ? { color: s.color } : undefined}>{s.content}</span>
        ));
        return g.hl
          ? <span key={gi} className="inl-hl">{inner}</span>
          : <span key={gi}>{inner}</span>;
      });
    }

    if (lineTokens) {
      return lineTokens.map((t, i) => (
        <span key={i} style={t.color ? { color: t.color } : undefined}>{t.content}</span>
      ));
    }
    return line;
  };

  return (
    <div className="split-hunk">
      <div className="diff-hunk-header" aria-hidden="true">
        <span>@@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@</span>
      </div>
      <div className="split-cols">
        <div className="split-col">
          <div className="split-col-body">
            {rows.map((row, ri) => {
              const isCtx = !row.paired && row.left !== null && row.right !== null;
              const cls = isCtx ? 'ctx' : row.left ? 'del' : 'empty';
              let hl: [number, number] | undefined;
              if (row.paired && row.left && row.right) {
                const [as_, ae] = charDiffRange(oldSeq[row.left.idx] ?? '', newSeq[row.right.idx] ?? '');
                if (ae > as_) hl = [as_, ae];
              }
              return (
                <div key={ri} className={`sd-side ${cls}`}>
                  <span className="sd-no">{row.left?.no ?? ''}</span>
                  <span className="sd-code">
                    {row.left ? renderLine(oldTok, oldSeq, row.left.idx, hl) : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="split-col">
          <div className="split-col-body">
            {rows.map((row, ri) => {
              const isCtx = !row.paired && row.left !== null && row.right !== null;
              const cls = isCtx ? 'ctx' : row.right ? 'add' : 'empty';
              let hl: [number, number] | undefined;
              if (row.paired && row.left && row.right) {
                const [, , bs, be] = charDiffRange(oldSeq[row.left.idx] ?? '', newSeq[row.right.idx] ?? '');
                if (be > bs) hl = [bs, be];
              }
              return (
                <div key={ri} className={`sd-side ${cls}`}>
                  <span className="sd-no">{row.right?.no ?? ''}</span>
                  <span className="sd-code">
                    {row.right ? renderLine(newTok, newSeq, row.right.idx, hl) : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
