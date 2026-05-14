import { structuredPatch } from 'diff';
import type { DiffHunk, FileDiff } from '@codemap/core';

export function computeFileDiff(
  repo: string,
  file: string,
  oldSource: string | undefined,
  newSource: string,
): FileDiff {
  const oldText = oldSource ?? '';
  if (oldText === newSource) {
    return { repo, file, hunks: [] };
  }
  const patch = structuredPatch(file, file, oldText, newSource, '', '', { context: 3 });
  const hunks: DiffHunk[] = patch.hunks.map((h) => ({
    oldStart: h.oldLines === 0 ? 0 : h.oldStart,
    oldLines: h.oldLines,
    newStart: h.newStart,
    newLines: h.newLines,
    lines: h.lines,
  }));
  return { repo, file, hunks };
}
