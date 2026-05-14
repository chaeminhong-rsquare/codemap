import chokidar, { type FSWatcher } from 'chokidar';
import { relative } from 'node:path';

export interface WatchedRepo {
  name: string;
  path: string;
  lang: 'ts' | 'kotlin';
  exclude?: string[];
}

export interface WatchBatch {
  repo: string;
  changed: string[];  // relative paths
  removed: string[];  // relative paths
}

export interface WatcherOptions {
  debounceMs?: number;
  // Async handlers are supported. Returned promises are awaited internally
  // and any rejection is forwarded to console.error so it never escapes
  // as an unhandled promise rejection.
  onBatch: (batch: WatchBatch) => void | Promise<void>;
}

const DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '**/build/**',
  '**/dist/**',
  '**/.git/**',
];

const LANG_GLOB: Record<'ts' | 'kotlin', RegExp> = {
  ts: /\.tsx?$/,
  kotlin: /\.kt$/,
};

export class Watcher {
  private debounceMs: number;
  private onBatch: (b: WatchBatch) => void | Promise<void>;
  private watchers = new Map<string, FSWatcher>();
  private rootByRepo = new Map<string, string>();
  private pending = new Map<string, { changed: Set<string>; removed: Set<string>; timer: NodeJS.Timeout | null }>();

  constructor(opts: WatcherOptions) {
    this.debounceMs = opts.debounceMs ?? 200;
    this.onBatch = opts.onBatch;
  }

  async add(repo: WatchedRepo): Promise<void> {
    const ignored = repo.exclude ?? DEFAULT_EXCLUDE;
    const w = chokidar.watch(repo.path, {
      ignored,
      persistent: true,
      // Bootstrap (M1) already indexed every file. Skip 'add' floods on startup;
      // only react to changes after the watcher is ready.
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
    });

    const langRe = LANG_GLOB[repo.lang];
    const isCode = (abs: string): boolean => langRe.test(abs);

    const enqueue = (abs: string, kind: 'changed' | 'removed'): void => {
      if (!isCode(abs)) return;
      const rel = relative(repo.path, abs);
      if (rel.startsWith('..')) return;
      let entry = this.pending.get(repo.name);
      if (!entry) {
        entry = { changed: new Set(), removed: new Set(), timer: null };
        this.pending.set(repo.name, entry);
      }
      if (kind === 'changed') {
        entry.changed.add(rel);
        entry.removed.delete(rel);
      } else {
        entry.removed.add(rel);
        entry.changed.delete(rel);
      }
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => this.flush(repo.name), this.debounceMs);
    };

    w.on('add', (p: string) => enqueue(p, 'changed'));
    w.on('change', (p: string) => enqueue(p, 'changed'));
    w.on('unlink', (p: string) => enqueue(p, 'removed'));

    await new Promise<void>((resolve, reject) => {
      w.once('ready', () => resolve());
      w.once('error', (err: unknown) => reject(err instanceof Error ? err : new Error(String(err))));
    });

    this.watchers.set(repo.name, w);
    this.rootByRepo.set(repo.name, repo.path);
  }

  private flush(repoName: string): void {
    const entry = this.pending.get(repoName);
    if (!entry) return;
    this.pending.delete(repoName);
    const batch: WatchBatch = {
      repo: repoName,
      changed: [...entry.changed].sort(),
      removed: [...entry.removed].sort(),
    };
    if (batch.changed.length === 0 && batch.removed.length === 0) return;
    Promise.resolve()
      .then(() => this.onBatch(batch))
      .catch((err: unknown) => {
        // Never let an async onBatch rejection escape as an unhandled rejection.
        console.error('[watcher] onBatch rejected:', err);
      });
  }

  async close(): Promise<void> {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.pending.clear();
    for (const w of this.watchers.values()) {
      await w.close();
    }
    this.watchers.clear();
    this.rootByRepo.clear();
  }
}
