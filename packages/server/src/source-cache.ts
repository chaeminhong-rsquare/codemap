import type { RawFile } from './cross-repo.js';
import { LANG_EXT } from './lang.js';

export class SourceCache {
  // Key: `${repo}#${file}` → source string.
  private byKey = new Map<string, string>();

  set(repo: string, file: string, source: string): void {
    this.byKey.set(`${repo}#${file}`, source);
  }

  get(repo: string, file: string): string | undefined {
    return this.byKey.get(`${repo}#${file}`);
  }

  delete(repo: string, file: string): void {
    this.byKey.delete(`${repo}#${file}`);
  }

  rawFilesForRepo(repo: string, lang: 'ts' | 'kotlin'): RawFile[] {
    const prefix = `${repo}#`;
    const extRe = LANG_EXT[lang];
    const out: RawFile[] = [];
    for (const [key, source] of this.byKey) {
      if (!key.startsWith(prefix)) continue;
      const file = key.slice(prefix.length);
      if (!extRe.test(file)) continue;
      out.push({ repo, file, lang, source });
    }
    return out;
  }
}
