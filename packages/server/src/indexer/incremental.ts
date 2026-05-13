import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { indexTypeScript } from './typescript.js';

const EMPTY: GraphPatch = {
  repo: '',
  addedOrUpdated: { files: [], symbols: [] },
  removed: { files: [], symbols: [] },
};

export async function incrementalIndex(
  repo: RepoConfig,
  store: GraphStore,
  changed: readonly string[],
  removed: readonly string[],
): Promise<GraphPatch> {
  if (repo.lang !== 'ts') {
    return { ...EMPTY, repo: repo.name };
  }

  const addedFiles: FileNode[] = [];
  const addedSymbols: CodeSymbol[] = [];
  const removedSymbolIds: string[] = [];

  for (const rel of changed) {
    const abs = join(repo.path, rel);
    let source: string;
    try {
      source = await readFile(abs, 'utf8');
    } catch {
      // File became unreadable between event and read — treat as removed.
      const oldIds = store.getSymbolIdsForFile(repo.name, rel);
      if (oldIds.length > 0) removedSymbolIds.push(...oldIds);
      continue;
    }
    const newSymbols = indexTypeScript(repo.name, rel, source);
    const newIds = new Set(newSymbols.map((s) => s.id));
    const oldIds = store.getSymbolIdsForFile(repo.name, rel);
    for (const id of oldIds) {
      if (!newIds.has(id)) removedSymbolIds.push(id);
    }
    addedFiles.push({ repo: repo.name, path: rel, symbols: newSymbols.map((s) => s.id) });
    addedSymbols.push(...newSymbols);
  }

  const removedFiles: string[] = [];
  for (const rel of removed) {
    const oldIds = store.getSymbolIdsForFile(repo.name, rel);
    removedSymbolIds.push(...oldIds);
    removedFiles.push(rel);
  }

  return {
    repo: repo.name,
    addedOrUpdated: { files: addedFiles, symbols: addedSymbols },
    removed: { files: removedFiles, symbols: removedSymbolIds },
  };
}
