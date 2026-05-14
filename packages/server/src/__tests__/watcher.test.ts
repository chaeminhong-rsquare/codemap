import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Watcher } from '../watcher.js';

async function setupRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-watch-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');
  return root;
}

async function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Watcher', () => {
  let watcher: Watcher | null = null;

  afterEach(async () => {
    if (watcher) await watcher.close();
    watcher = null;
  });

  it('emits a changed batch after debounce', async () => {
    const root = await setupRepo();
    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 50, onBatch: (b) => { events.push(b); } });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(200); // settle initial 'add' events

    events.length = 0;
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 2;');
    // chokidar awaitWriteFinish stability (100ms) + debounce (50ms) + slack.
    await wait(400);

    expect(events.length).toBeGreaterThan(0);
    const last = events[events.length - 1]!;
    expect(last.repo).toBe('r');
    expect(last.changed).toContain('src/a.ts');
    expect(last.removed).toEqual([]);
  });

  it('groups rapid writes into one batch', async () => {
    const root = await setupRepo();
    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 80, onBatch: (b) => { events.push(b); } });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(200);

    events.length = 0;
    await writeFile(join(root, 'src', 'a.ts'), '1');
    await writeFile(join(root, 'src', 'a.ts'), '2');
    await writeFile(join(root, 'src', 'a.ts'), '3');
    await wait(400);

    // All three writes coalesce into one batch.
    expect(events.length).toBe(1);
    expect(events[0]!.changed).toEqual(['src/a.ts']);
  });

  it('reports unlinks as removed', async () => {
    const root = await setupRepo();
    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 50, onBatch: (b) => { events.push(b); } });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(200);

    events.length = 0;
    await unlink(join(root, 'src', 'a.ts'));
    await wait(400);

    const removedPaths = events.flatMap((e) => e.removed);
    expect(removedPaths).toContain('src/a.ts');
  });

  it('emits a batch when a non-code file (markdown) is modified', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codemap-watch-md-'));
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'README.md'), '# hi\n');
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');

    const events: Array<{ repo: string; changed: string[]; removed: string[] }> = [];
    watcher = new Watcher({ debounceMs: 50, onBatch: (b) => { events.push(b); } });
    await watcher.add({ name: 'r', path: root, lang: 'ts' });
    await wait(300);

    events.length = 0;
    await writeFile(join(root, 'README.md'), '# hi there\n');
    await wait(400);

    expect(events.length).toBeGreaterThan(0);
    expect(events.flatMap((e) => e.changed)).toContain('README.md');
  });
});
