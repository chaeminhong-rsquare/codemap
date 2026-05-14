import { useState } from 'react';
import type { CodeSymbol, FileNode } from '../api.js';

interface TreeProps {
  repo: string;
  files: FileNode[];
  symbolsById: Map<string, CodeSymbol>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function Tree(props: TreeProps) {
  return (
    <div className="tree" aria-label={`tree for ${props.repo}`}>
      <div className="tree-repo">— {props.repo} —</div>
      <ul className="tree-files">
        {props.files.map((f) => (
          <FileRow
            key={`${props.repo}#${f.path}`}
            file={f}
            symbolsById={props.symbolsById}
            selectedId={props.selectedId}
            onSelect={props.onSelect}
          />
        ))}
      </ul>
    </div>
  );
}

interface FileRowProps {
  file: FileNode;
  symbolsById: Map<string, CodeSymbol>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function FileRow(props: FileRowProps) {
  const [open, setOpen] = useState(true);
  return (
    <li className="tree-file">
      <button className="tree-file-row" onClick={() => setOpen((v) => !v)}>
        <span className="chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="path">{props.file.path}</span>
      </button>
      {open && (
        <ul className="tree-symbols">
          {props.file.symbols.map((id) => {
            const sym = props.symbolsById.get(id);
            if (!sym) return null;
            const active = props.selectedId === id;
            return (
              <li key={id}>
                <button
                  className={`tree-symbol${active ? ' active' : ''}`}
                  onClick={() => props.onSelect(id)}
                >
                  <span className={`badge badge-${sym.kind}`}>{sym.kind}</span>
                  <span className="sym-name">{sym.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
