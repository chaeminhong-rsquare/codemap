import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GraphPatch, CodeSymbol, FileNode } from '@codemap/core';
import type { RepoConfig } from '../config.js';
import { walkRepo } from './walk.js';
import { indexTypeScript } from './typescript.js';

export async function indexRepoBootstrap(repo: RepoConfig): Promise<GraphPatch> {
  if (repo.lang !== 'ts') {
    // M1 supports TS only. Kotlin is added in a later plan.
    return {
      repo: repo.name,
      addedOrUpdated: { files: [], symbols: [] },
      removed: { files: [], symbols: [] },
    };
  }

  const paths = await walkRepo(repo.path, repo.lang, {
    include: repo.include,
    exclude: repo.exclude,
  });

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
    const fileSymbols = indexTypeScript(repo.name, rel, source);
    files.push({ repo: repo.name, path: rel, symbols: fileSymbols.map((s) => s.id) });
    symbols.push(...fileSymbols);
  }

  return {
    repo: repo.name,
    addedOrUpdated: { files, symbols },
    removed: { files: [], symbols: [] },
  };
}
