export type Lang = 'ts' | 'kotlin';

export const LANG_EXT: Record<Lang, RegExp> = {
  ts: /\.tsx?$/,
  kotlin: /\.kt$/,
};

/** Map a file path to its indexable language, or null if unsupported. */
export function langFromExt(file: string): Lang | null {
  if (LANG_EXT.ts.test(file)) return 'ts';
  if (LANG_EXT.kotlin.test(file)) return 'kotlin';
  return null;
}
