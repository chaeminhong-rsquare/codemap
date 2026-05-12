import { glob } from 'tinyglobby';

const DEFAULT_INCLUDE: Record<'ts' | 'kotlin', string[]> = {
  ts: ['src/**/*.ts', 'src/**/*.tsx'],
  kotlin: ['src/**/*.kt'],
};

const DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '**/build/**',
  '**/dist/**',
  '**/.git/**',
];

export interface WalkOptions {
  include?: string[];
  exclude?: string[];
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
  return files.sort();
}
