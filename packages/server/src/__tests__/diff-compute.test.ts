import { describe, it, expect } from 'vitest';
import { computeFileDiff } from '../diff-compute.js';

describe('computeFileDiff', () => {
  it('produces a hunk for a single-line replacement', () => {
    const oldSrc = 'export const a = 1;\nexport const b = 2;\n';
    const newSrc = 'export const a = 1;\nexport const b = 99;\n';
    const fd = computeFileDiff('r', 'src/u.ts', oldSrc, newSrc);
    expect(fd.repo).toBe('r');
    expect(fd.file).toBe('src/u.ts');
    expect(fd.hunks.length).toBeGreaterThan(0);
    const lines = fd.hunks.flatMap((h) => h.lines);
    expect(lines.some((l) => l.startsWith('-') && l.includes('b = 2'))).toBe(true);
    expect(lines.some((l) => l.startsWith('+') && l.includes('b = 99'))).toBe(true);
  });

  it('returns no hunks when sources are identical', () => {
    const fd = computeFileDiff('r', 'src/u.ts', 'same\n', 'same\n');
    expect(fd.hunks).toEqual([]);
  });

  it('treats undefined old source as a full-file addition', () => {
    const fd = computeFileDiff('r', 'src/u.ts', undefined, 'one\ntwo\n');
    expect(fd.hunks.length).toBe(1);
    const lines = fd.hunks[0]!.lines;
    expect(lines.some((l) => l === '+one')).toBe(true);
    expect(lines.some((l) => l === '+two')).toBe(true);
    expect(fd.hunks[0]!.oldStart).toBe(0);
    expect(fd.hunks[0]!.oldLines).toBe(0);
  });
});
