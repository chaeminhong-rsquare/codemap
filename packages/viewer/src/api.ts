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

export interface FileSourceResponse {
  repo: string;
  file: string;
  source: string;
}

export interface FileDiffResponse {
  repo: string;
  file: string;
  hunks: DiffHunk[];
  hasBaseline: boolean;
}

/**
 * Most read endpoints accept either a registered repo name OR a path (which
 * the server attaches on-demand). Exactly one of the two is required.
 */
export type RepoSelector = { repo: string } | { path: string };

function buildQuery(sel: RepoSelector): string {
  if ('repo' in sel) return `repo=${encodeURIComponent(sel.repo)}`;
  return `path=${encodeURIComponent(sel.path)}`;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  tree: (sel: RepoSelector) => getJson<TreeResponse>(`/api/tree?${buildQuery(sel)}`),
  symbols: (sel: RepoSelector) => getJson<SymbolsResponse>(`/api/symbols?${buildQuery(sel)}`),
  crossRepo: (sel: RepoSelector | { paths: string[] }) => {
    if ('paths' in sel) {
      const q = sel.paths.map((p) => `path=${encodeURIComponent(p)}`).join('&');
      return getJson<CrossRepoResponse>(`/api/cross-repo?${q}`);
    }
    return getJson<CrossRepoResponse>(`/api/cross-repo?${buildQuery(sel)}`);
  },
  file: (sel: RepoSelector, file: string) =>
    getJson<FileSourceResponse>(`/api/file?${buildQuery(sel)}&file=${encodeURIComponent(file)}`),
  fileDiff: (sel: RepoSelector, file: string) =>
    getJson<FileDiffResponse>(`/api/file-diff?${buildQuery(sel)}&file=${encodeURIComponent(file)}`),
};
