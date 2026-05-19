import { glob } from 'tinyglobby';
import { loadGitignoreMatcher } from '../gitignore.js';

// `**/src/**` matches a `src/` at any depth — a top-level single package
// (`src/a.ts`) and monorepo packages alike (`packages/foo/src/a.ts`). The
// leading `**/` also matches zero segments, so single-package repos keep
// working.
const DEFAULT_INCLUDE: Record<'ts' | 'kotlin', string[]> = {
  ts: ['**/src/**/*.ts', '**/src/**/*.tsx'],
  kotlin: ['**/src/**/*.kt'],
};

const DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '**/build/**',
  '**/dist/**',
  '**/.git/**',
  // Worktrees usually live under the main repo's `.worktrees/`; pointing
  // at the main path would otherwise double-index every worktree. Safe to
  // exclude here now that the watcher matches excludes cwd-relative.
  '**/.worktrees/**',
];

export interface WalkOptions {
  include?: string[];
  exclude?: string[];
  /** When true, drop files matched by the repo root's `.gitignore`. */
  gitignore?: boolean;
}

export async function walkRepo(
  repoRoot: string,
  lang: 'ts' | 'kotlin',
  opts: WalkOptions = {},
): Promise<string[]> {
  const include = opts.include ?? DEFAULT_INCLUDE[lang];
  const exclude = opts.exclude ?? DEFAULT_EXCLUDE;
  const files = await glob(include, {
    cwd: repoRoot,
    ignore: exclude,
    onlyFiles: true,
    dot: false,
  });
  const sorted = files.sort();
  if (!opts.gitignore) return sorted;
  const ig = await loadGitignoreMatcher(repoRoot);
  if (!ig) return sorted;
  return sorted.filter((rel) => !ig.ignores(rel));
}
