import type { GraphPatch, FileNode, CodeSymbol, SymbolId, RepoId, CrossRepoEdge } from './types.js';

export class GraphStore {
  private files = new Map<string, FileNode>();           // key: `${repo}#${path}`
  private symbols = new Map<SymbolId, CodeSymbol>();
  private byRepo = new Map<RepoId, Set<string>>();       // repo → file keys
  private edges: CrossRepoEdge[] = [];

  applyPatch(patch: GraphPatch): void {
    for (const path of patch.removed.files) {
      const key = `${patch.repo}#${path}`;
      this.files.delete(key);
      this.byRepo.get(patch.repo)?.delete(key);
    }
    for (const id of patch.removed.symbols) {
      this.symbols.delete(id);
    }

    if (!this.byRepo.has(patch.repo)) this.byRepo.set(patch.repo, new Set());
    const repoFiles = this.byRepo.get(patch.repo)!;

    for (const file of patch.addedOrUpdated.files) {
      const key = `${patch.repo}#${file.path}`;
      this.files.set(key, file);
      repoFiles.add(key);
    }
    for (const sym of patch.addedOrUpdated.symbols) {
      this.symbols.set(sym.id, sym);
    }
  }

  getTree(repo: RepoId): FileNode[] {
    const keys = this.byRepo.get(repo);
    if (!keys) return [];
    const out: FileNode[] = [];
    for (const key of keys) {
      const f = this.files.get(key);
      if (f) out.push(f);
    }
    return out;
  }

  getSymbol(id: SymbolId): CodeSymbol | undefined {
    return this.symbols.get(id);
  }

  getAllRepos(): RepoId[] {
    return [...this.byRepo.keys()];
  }

  getSymbolsByRepo(repo: RepoId): CodeSymbol[] {
    const keys = this.byRepo.get(repo);
    if (!keys) return [];
    const out: CodeSymbol[] = [];
    for (const key of keys) {
      const file = this.files.get(key);
      if (!file) continue;
      for (const symId of file.symbols) {
        const sym = this.symbols.get(symId);
        if (sym) out.push(sym);
      }
    }
    return out;
  }

  getSymbolIdsForFile(repo: RepoId, file: string): SymbolId[] {
    const key = `${repo}#${file}`;
    const f = this.files.get(key);
    return f ? [...f.symbols] : [];
  }

  findByName(query: string, limit = 50): CodeSymbol[] {
    if (query.length === 0) return [];
    const needle = query.toLowerCase();
    const out: CodeSymbol[] = [];
    for (const sym of this.symbols.values()) {
      if (sym.name.toLowerCase().includes(needle)) {
        out.push(sym);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  setEdges(edges: CrossRepoEdge[]): void {
    this.edges = edges.slice();
  }

  getEdges(): CrossRepoEdge[] {
    return this.edges.slice();
  }
}
