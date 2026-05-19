import { describe, it, expect } from 'vitest';
import { SourceCache } from '../source-cache.js';

describe('SourceCache', () => {
  it('stores and retrieves source by repo+file', () => {
    const c = new SourceCache();
    c.set('manage-fe', 'src/a.ts', 'export const a = 1;');
    expect(c.get('manage-fe', 'src/a.ts')).toBe('export const a = 1;');
    expect(c.get('manage-fe', 'src/b.ts')).toBeUndefined();
    expect(c.get('other', 'src/a.ts')).toBeUndefined();
  });

  it('deletes entries and survives missing keys', () => {
    const c = new SourceCache();
    c.set('r', 'x.ts', 'one');
    c.delete('r', 'x.ts');
    expect(c.get('r', 'x.ts')).toBeUndefined();
    expect(() => c.delete('r', 'nope.ts')).not.toThrow();
  });

  it('rawFilesForRepo returns every cached entry for a repo as RawFile', () => {
    const c = new SourceCache();
    c.set('be', 'src/A.kt', 'class A {}');
    c.set('be', 'src/B.kt', 'class B {}');
    c.set('fe', 'src/u.ts', 'export const x = 1;');
    const beFiles = c.rawFilesForRepo('be', 'kotlin').sort((a, b) => a.file.localeCompare(b.file));
    expect(beFiles).toEqual([
      { repo: 'be', file: 'src/A.kt', lang: 'kotlin', source: 'class A {}' },
      { repo: 'be', file: 'src/B.kt', lang: 'kotlin', source: 'class B {}' },
    ]);
    expect(c.rawFilesForRepo('missing', 'ts')).toEqual([]);
  });

  it('rawFilesForRepo filters out files whose extension does not match the lang', () => {
    const c = new SourceCache();
    c.set('repo', 'src/u.ts', 'export const x = 1;');
    c.set('repo', 'src/v.tsx', '<div/>');
    c.set('repo', 'README.md', '# hi');
    c.set('repo', 'package.json', '{}');
    c.set('repo', 'A.kt', 'class A {}');

    const ts = c.rawFilesForRepo('repo', 'ts').map((f) => f.file).sort();
    expect(ts).toEqual(['src/u.ts', 'src/v.tsx']);

    const kt = c.rawFilesForRepo('repo', 'kotlin').map((f) => f.file).sort();
    expect(kt).toEqual(['A.kt']);
  });
});
