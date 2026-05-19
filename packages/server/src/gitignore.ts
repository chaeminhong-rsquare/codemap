import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { Ignore } from 'ignore';

// `ignore` ships CJS-only; under NodeNext + esModuleInterop the default
// export is callable at runtime but TS can't see the call signature.
// createRequire loads the CJS factory directly, keeping the `Ignore` type.
const ignore = createRequire(import.meta.url)('ignore') as (opts?: unknown) => Ignore;

/**
 * Load the repo root's `.gitignore` as a matcher. Returns null when absent.
 * v1 honors only the root file — nested `.gitignore` files are not consulted.
 */
export async function loadGitignoreMatcher(root: string): Promise<Ignore | null> {
  try {
    const content = await readFile(join(root, '.gitignore'), 'utf8');
    return ignore().add(content);
  } catch {
    return null;
  }
}
