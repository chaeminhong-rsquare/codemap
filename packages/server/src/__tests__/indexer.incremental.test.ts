import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import { indexRepoBootstrap } from '../indexer/index.js';
import { incrementalIndex } from '../indexer/incremental.js';
import type { RepoConfig } from '../config.js';

async function setupRepo(): Promise<{ root: string; repo: RepoConfig }> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-inc-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export class Alpha {}');
  await writeFile(join(root, 'src', 'b.ts'), 'export class Beta {}');
  return { root, repo: { name: 'r', path: root, lang: 'ts' } };
}

describe('incrementalIndex', () => {
  it('upserts a changed file and reports replaced symbols as removed', async () => {
    const { root, repo } = await setupRepo();
    const store = new GraphStore();
    store.applyPatch(await indexRepoBootstrap(repo));

    // Rewrite a.ts: replace Alpha with Gamma.
    await writeFile(join(root, 'src', 'a.ts'), 'export class Gamma {}');

    const patch = await incrementalIndex(repo, store, ['src/a.ts'], []);
    expect(patch.repo).toBe('r');
    expect(patch.addedOrUpdated.files.map((f) => f.path)).toEqual(['src/a.ts']);
    const newNames = patch.addedOrUpdated.symbols.map((s) => s.name);
    expect(newNames).toContain('Gamma');
    const removedIds = patch.removed.symbols;
    // The old Alpha symbol id should be removed.
    expect(removedIds.some((id) => id.includes('class#Alpha@'))).toBe(true);
  });

  it('handles deleted files as removed', async () => {
    const { root, repo } = await setupRepo();
    const store = new GraphStore();
    store.applyPatch(await indexRepoBootstrap(repo));

    const patch = await incrementalIndex(repo, store, [], ['src/b.ts']);
    expect(patch.removed.files).toContain('src/b.ts');
    expect(patch.removed.symbols.some((id) => id.includes('class#Beta@'))).toBe(true);
    expect(patch.addedOrUpdated.files).toEqual([]);
    expect(patch.addedOrUpdated.symbols).toEqual([]);

    // root is intentionally retained — not used after this assertion.
    void root;
  });

  it('handles kotlin repos via indexKotlin', async () => {
    // Use the mini-kotlin fixture: a single Kotlin file with UsersController class.
    const repo: RepoConfig = {
      name: 'be',
      path: new URL('../../../../fixtures/mini-kotlin', import.meta.url).pathname,
      lang: 'kotlin',
    };
    const store = new GraphStore();
    const bootstrap = await indexRepoBootstrap(repo);
    store.applyPatch(bootstrap);

    // No file changed/removed -> patch is empty addedOrUpdated/removed.
    const patch = await incrementalIndex(repo, store, [], []);
    expect(patch.addedOrUpdated.files).toEqual([]);
    expect(patch.removed.files).toEqual([]);
    // Bootstrap should have indexed the controller class.
    expect(bootstrap.addedOrUpdated.symbols.some((s) => s.name === 'UsersController')).toBe(true);
  });
});
