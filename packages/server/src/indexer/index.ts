import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { walkRepo } from './walk.js';
import { indexTypeScript } from './typescript.js';
import { indexKotlin } from './kotlin.js';

const LANG_INDEXER: Record<'ts' | 'kotlin', (repo: string, file: string, source: string) => CodeSymbol[]> = {
  ts: indexTypeScript,
  kotlin: indexKotlin,
};

export async function indexRepoBootstrap(repo: RepoConfig): Promise<GraphPatch> {
  const indexer = LANG_INDEXER[repo.lang];
  const paths = await walkRepo(repo.path, repo.lang, { include: repo.include, exclude: repo.exclude });

  const files: FileNode[] = [];
  const symbols: CodeSymbol[] = [];

  for (const rel of paths) {
    const abs = join(repo.path, rel);
    let source: string;
    try {
      source = await readFile(abs, 'utf8');
    } catch {
      continue;
    }
    const fileSymbols = indexer(repo.name, rel, source);
    files.push({ repo: repo.name, path: rel, symbols: fileSymbols.map((s) => s.id) });
    symbols.push(...fileSymbols);
  }

  return {
    repo: repo.name,
    addedOrUpdated: { files, symbols },
    removed: { files: [], symbols: [] },
  };
}
