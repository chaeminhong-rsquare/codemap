export type RepoId = string;
export type SymbolId = string;

export type SymbolKind = 'class' | 'function' | 'method' | 'interface' | 'enum';

export interface CodeSymbol {
  id: SymbolId;          // `${repo}#${path}#${kind}#${name}@${line}`
  repo: RepoId;
  name: string;
  kind: SymbolKind;
  file: string;          // path relative to repo root
  line: number;          // 1-indexed start
  endLine: number;       // 1-indexed end
}

export interface FileNode {
  repo: RepoId;
  path: string;          // relative to repo root
  symbols: SymbolId[];
}

export interface GraphPatch {
  repo: RepoId;
  addedOrUpdated: {
    files: FileNode[];
    symbols: CodeSymbol[];
  };
  removed: {
    files: string[];     // relative paths
    symbols: SymbolId[];
  };
}

export interface CrossRepoEdge {
  fe: { repo: string; file: string; line: number; path: string };
  be: { repo: string; file: string; line: number; path: string; method: string };
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];  // each line prefixed with ' '/'+'/'-'
}

export interface FileDiff {
  repo: string;
  file: string;
  hunks: DiffHunk[];
}
