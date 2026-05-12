import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walkRepo } from '../indexer/walk.js';

async function setupRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-walk-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'node_modules', 'foo'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');
  await writeFile(join(root, 'src', 'b.tsx'), 'export const b = 2;');
  await writeFile(join(root, 'src', 'c.txt'), 'not code');
  await writeFile(join(root, 'node_modules', 'foo', 'index.ts'), 'export const z = 0;');
  return root;
}

describe('walkRepo', () => {
  it('finds .ts/.tsx files under src and skips node_modules', async () => {
    const root = await setupRepo();
    const files = await walkRepo(root, 'ts');
    const sorted = [...files].sort();
    expect(sorted).toEqual(['src/a.ts', 'src/b.tsx']);
  });

  it('returns empty for repo with no matching files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codemap-walk-empty-'));
    const files = await walkRepo(root, 'ts');
    expect(files).toEqual([]);
  });

  it('respects custom include/exclude', async () => {
    const root = await setupRepo();
    const files = await walkRepo(root, 'ts', {
      include: ['src/a.ts'],
      exclude: [],
    });
    expect(files).toEqual(['src/a.ts']);
  });
});
