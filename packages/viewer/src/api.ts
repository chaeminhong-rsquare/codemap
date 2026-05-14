export interface CodeSymbol {
  id: string;
  repo: string;
  name: string;
  kind: 'class' | 'function' | 'method' | 'interface' | 'enum';
  file: string;
  line: number;
  endLine: number;
}

export interface FileNode {
  repo: string;
  path: string;
  symbols: string[];
}

export interface TreeResponse {
  repo: string;
  files: FileNode[];
}

export interface SymbolsResponse {
  repo: string;
  symbols: CodeSymbol[];
}

export interface GraphPatch {
  repo: string;
  addedOrUpdated: {
    files: FileNode[];
    symbols: CodeSymbol[];
  };
  removed: {
    files: string[];
    symbols: string[];
  };
}

export interface CrossRepoEdge {
  fe: { repo: string; file: string; line: number; path: string };
  be: { repo: string; file: string; line: number; path: string; method: string };
}

export interface CrossRepoResponse {
  edges: CrossRepoEdge[];
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface FileDiff {
  repo: string;
  file: string;
  hunks: DiffHunk[];
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  tree: (repo: string) => getJson<TreeResponse>(`/api/tree?repo=${encodeURIComponent(repo)}`),
  symbols: (repo: string) => getJson<SymbolsResponse>(`/api/symbols?repo=${encodeURIComponent(repo)}`),
  crossRepo: (repo: string) => getJson<CrossRepoResponse>(`/api/cross-repo?repo=${encodeURIComponent(repo)}`),
};
