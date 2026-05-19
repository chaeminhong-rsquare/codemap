import { basename, isAbsolute, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { walkRepo } from './indexer/walk.js';
import { langFromExt, type Lang } from './lang.js';

export interface EphemeralRepo {
  name: string;
  path: string;
  lang: Lang;
}

/**
 * Detect a repo's primary language: the dominant source extension wins;
 * ties and empty repos default to TS (the common case here). Single walk;
 * honors `.gitignore` like the indexer does.
 */
async function detectLang(root: string): Promise<Lang> {
  const files = await walkRepo(root, 'ts', {
    include: ['**/*.ts', '**/*.tsx', '**/*.kt'],
    gitignore: true,
  });
  let ts = 0;
  let kt = 0;
  for (const f of files) {
    const l = langFromExt(f);
    if (l === 'ts') ts++;
    else if (l === 'kotlin') kt++;
  }
  return kt > ts ? 'kotlin' : 'ts';
}

function shortHash(input: string): string {
  return createHash('sha1').update(input).digest('hex').slice(0, 7);
}

export class EphemeralRegistry {
  private byPath = new Map<string, EphemeralRepo>();
  private usedNames = new Set<string>();
  // Concurrent `attach(samePath)` calls share one in-flight promise; without
  // this the `await detectLang` window lets two callers both observe "not
  // registered yet" and end up registering the same path twice under
  // different names (basename-collision suffix).
  private inflight = new Map<string, Promise<EphemeralRepo>>();

  size(): number {
    return this.byPath.size;
  }

  list(): EphemeralRepo[] {
    return [...this.byPath.values()];
  }

  /**
   * Idempotently register an ad-hoc repo at `path`. Returns the existing
   * entry if the path was already attached.
   */
  async attach(path: string): Promise<EphemeralRepo> {
    if (!isAbsolute(path)) {
      throw new Error(`path must be absolute: ${path}`);
    }
    const abs = resolve(path);
    const existing = this.byPath.get(abs);
    if (existing) return existing;
    const cached = this.inflight.get(abs);
    if (cached) return cached;

    const p = (async (): Promise<EphemeralRepo> => {
      const lang = await detectLang(abs);
      const base = basename(abs) || 'repo';
      let name = base;
      if (this.usedNames.has(name)) {
        // Same basename as a previously-attached repo. Disambiguate with a
        // short content hash of the absolute path (stable across restarts).
        name = `${base}-${shortHash(abs)}`;
      }
      this.usedNames.add(name);
      const entry: EphemeralRepo = { name, path: abs, lang };
      this.byPath.set(abs, entry);
      return entry;
    })();
    this.inflight.set(abs, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(abs);
    }
  }
}
