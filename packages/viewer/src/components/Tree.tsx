import { useEffect, useMemo, useRef, useState } from 'react';
import type { CodeSymbol, FileNode } from '../api.js';

// ── icons ─────────────────────────────────────────────────────────────────────

function ChevRight() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none">
      <path d="M3.5 2l3.5 3-3.5 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function ChevDown() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none">
      <path d="M2 3.5l3 3.5 3-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function FolderClosedIcon() {
  return (
    <svg width="15" height="13" viewBox="0 0 15 13" aria-hidden="true" className="ti folder-icon">
      <path d="M1 4.5a1 1 0 011-1h4.2l1.2-1.7H13a1 1 0 011 1v7.7a1 1 0 01-1 1H2a1 1 0 01-1-1V4.5z" fill="currentColor"/>
    </svg>
  );
}

function FolderOpenIcon() {
  return (
    <svg width="15" height="13" viewBox="0 0 15 13" aria-hidden="true" className="ti folder-icon">
      <path d="M1 4.5a1 1 0 011-1h4.2l1.2-1.7H13a1 1 0 011 1v1.5H1V4.5z" fill="currentColor"/>
      <path d="M1 5.3h13l-1.3 6.2a1 1 0 01-1 .8H2.3a1 1 0 01-1-.8L1 5.3z" fill="currentColor" opacity="0.7"/>
    </svg>
  );
}

function FileDocIcon() {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true" className="ti file-icon">
      <path d="M1.5 1h6.3l2.7 2.7V13H1.5V1z" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
      <path d="M7.8 1v3H10.5" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

// expand-all icon: square with +
function ExpandAllIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true" fill="none">
      <rect x="0.7" y="0.7" width="11.6" height="11.6" rx="2" stroke="currentColor" strokeWidth="1.3"/>
      <path d="M6.5 3.5v6M3.5 6.5h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );
}

// collapse-all icon: square with −
function CollapseAllIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true" fill="none">
      <rect x="0.7" y="0.7" width="11.6" height="11.6" rx="2" stroke="currentColor" strokeWidth="1.3"/>
      <path d="M3.5 6.5h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );
}

// ── data ──────────────────────────────────────────────────────────────────────

interface DirNode {
  dirs: Map<string, DirNode>;
  files: FileNode[];
}

function buildTree(files: FileNode[]): DirNode {
  const root: DirNode = { dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
      node = node.dirs.get(part)!;
    }
    node.files.push(file);
  }
  return root;
}

function collectAllPaths(node: DirNode, parent = ''): string[] {
  const paths: string[] = [];
  for (const [name, child] of node.dirs) {
    const full = parent ? `${parent}/${name}` : name;
    paths.push(full);
    paths.push(...collectAllPaths(child, full));
  }
  for (const f of node.files) paths.push(f.path);
  return paths;
}

function dirHasChange(node: DirNode, changed: Set<string>): boolean {
  return (
    node.files.some((f) => changed.has(f.path)) ||
    [...node.dirs.values()].some((c) => dirHasChange(c, changed))
  );
}

// ── shared ────────────────────────────────────────────────────────────────────

interface Shared {
  symbolsById: Map<string, CodeSymbol>;
  selectedId: string | null;
  changedFiles: Set<string>;
  onSelect: (id: string) => void;
  // Controlled open/closed state — paths in this set are CLOSED; default = open.
  closedPaths: Set<string>;
  togglePath: (path: string, openIt: boolean) => void;
}

// ── components ────────────────────────────────────────────────────────────────

function DirContents({ node, shared, parentPath }: {
  node: DirNode; shared: Shared; parentPath: string;
}) {
  const dirs = [...node.dirs.entries()].sort(([a], [b]) => a.localeCompare(b));
  const files = [...node.files].sort((a, b) => a.path.localeCompare(b.path));
  return (
    <>
      {dirs.map(([name, child]) => {
        const fullPath = parentPath ? `${parentPath}/${name}` : name;
        return <DirRow key={name} name={name} node={child} shared={shared} fullPath={fullPath} />;
      })}
      {files.map((f) => <FileRow key={f.path} file={f} shared={shared} />)}
    </>
  );
}

function DirRow({ name, node, shared, fullPath }: {
  name: string; node: DirNode; shared: Shared; fullPath: string;
}) {
  const hasChange = dirHasChange(node, shared.changedFiles);
  const open = !shared.closedPaths.has(fullPath);
  return (
    <div>
      <button
        className={`tree-row dir-row${hasChange ? ' has-change' : ''}`}
        onClick={() => shared.togglePath(fullPath, !open)}
      >
        <span className="row-chev">{open ? <ChevDown /> : <ChevRight />}</span>
        {open ? <FolderOpenIcon /> : <FolderClosedIcon />}
        <span className="row-name">{name}</span>
      </button>
      {open && (
        <div className="tree-children">
          <DirContents node={node} shared={shared} parentPath={fullPath} />
        </div>
      )}
    </div>
  );
}

function FileRow({ file, shared }: { file: FileNode; shared: Shared }) {
  const changed = shared.changedFiles.has(file.path);
  const open = !shared.closedPaths.has(file.path);
  const basename = file.path.split('/').pop() ?? file.path;
  const hasSymbols = file.symbols.length > 0;
  return (
    <div className={changed ? 'changed-file' : undefined}>
      <button className="tree-row file-row" onClick={() => shared.togglePath(file.path, !open)}>
        <span className="row-chev">
          {hasSymbols ? (open ? <ChevDown /> : <ChevRight />) : null}
        </span>
        <FileDocIcon />
        <span className={`row-name${changed ? ' name-changed' : ''}`}>{basename}</span>
        {changed && <span className="changed-dot" aria-label="recently changed" />}
      </button>
      {open && hasSymbols && (
        <div className="tree-children">
          <ul className="tree-syms">
            {file.symbols.map((id) => {
              const sym = shared.symbolsById.get(id);
              if (!sym) return null;
              const active = shared.selectedId === id;
              return (
                <li key={id}>
                  <button
                    className={`tree-row sym-row${active ? ' active' : ''}`}
                    onClick={() => shared.onSelect(id)}
                  >
                    <span className={`badge badge-${sym.kind}`}>{sym.kind}</span>
                    <span className="sym-name">{sym.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── root ──────────────────────────────────────────────────────────────────────

interface TreeProps {
  repo: string;
  files: FileNode[];
  symbolsById: Map<string, CodeSymbol>;
  selectedId: string | null;
  changedFiles: Set<string>;
  onSelect: (id: string) => void;
}

// Compute dir paths + file path that must be open to show the given symbol.
function ancestorPaths(symbolId: string | null, symbolsById: Map<string, CodeSymbol>): Set<string> {
  const paths = new Set<string>();
  if (!symbolId) return paths;
  const sym = symbolsById.get(symbolId);
  if (!sym) return paths;
  const parts = sym.file.split('/').slice(0, -1);
  let cur = '';
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    paths.add(cur);
  }
  paths.add(sym.file);
  return paths;
}

export function Tree(props: TreeProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  // Controlled: paths in this Set are closed; everything else is open.
  const [closedPaths, setClosedPaths] = useState<Set<string>>(new Set());

  const tree = useMemo(() => buildTree(props.files), [props.files]);

  // When changedFiles first arrives, ensure their ancestor dirs are open.
  useEffect(() => {
    if (props.changedFiles.size === 0) return;
    setClosedPaths((prev) => {
      const next = new Set(prev);
      for (const filePath of props.changedFiles) {
        const parts = filePath.split('/').slice(0, -1);
        let cur = '';
        for (const part of parts) {
          cur = cur ? `${cur}/${part}` : part;
          next.delete(cur);
        }
        next.delete(filePath);
      }
      return next;
    });
  }, [props.changedFiles]);

  // When selectedId changes, open all ancestor dirs + the file.
  useEffect(() => {
    const toOpen = ancestorPaths(props.selectedId, props.symbolsById);
    if (toOpen.size === 0) return;
    setClosedPaths((prev) => {
      const next = new Set(prev);
      for (const p of toOpen) next.delete(p);
      return next;
    });
  }, [props.selectedId, props.symbolsById]);

  // Scroll active symbol into view.
  useEffect(() => {
    rootRef.current
      ?.querySelector('.sym-row.active')
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [props.selectedId]);

  const togglePath = (path: string, openIt: boolean) => {
    setClosedPaths((prev) => {
      const next = new Set(prev);
      if (openIt) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const expandAll = () => setClosedPaths(new Set());

  const collapseAll = () => {
    const all = new Set(collectAllPaths(tree));
    // Keep ancestors of the selected symbol open.
    for (const p of ancestorPaths(props.selectedId, props.symbolsById)) all.delete(p);
    setClosedPaths(all);
  };

  const shared: Shared = {
    symbolsById: props.symbolsById,
    selectedId: props.selectedId,
    changedFiles: props.changedFiles,
    onSelect: props.onSelect,
    closedPaths,
    togglePath,
  };

  return (
    <div className="tree" ref={rootRef} aria-label={`tree for ${props.repo}`}>
      <div className="tree-header">
        <span className="tree-repo-label">— {props.repo} —</span>
        <div className="tree-actions">
          <button className="tree-action" title="모두 펼치기" onClick={expandAll}>
            <ExpandAllIcon />
          </button>
          <button className="tree-action" title="모두 접기" onClick={collapseAll}>
            <CollapseAllIcon />
          </button>
        </div>
      </div>
      <DirContents node={tree} shared={shared} parentPath="" />
    </div>
  );
}
