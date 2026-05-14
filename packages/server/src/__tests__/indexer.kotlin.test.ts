import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { indexKotlin } from '../indexer/kotlin.js';

const FIXTURE = resolve(__dirname, '../../../../fixtures/mini-kotlin/src/main/kotlin/com/demo/UsersController.kt');

describe('indexKotlin', () => {
  it('extracts class, methods, and top-level function from the fixture', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexKotlin('manage', 'src/main/kotlin/com/demo/UsersController.kt', source);
    const names = symbols.map((s) => `${s.kind}:${s.name}`).sort();
    expect(names).toContain('class:UsersController');
    expect(names).toContain('method:list');
    expect(names).toContain('method:create');
    expect(names).toContain('function:greet');
  });

  it('returns empty array for empty source', () => {
    expect(indexKotlin('r', 'src/empty.kt', '')).toEqual([]);
  });

  it('encodes id with repo/path/kind/name/line', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexKotlin('manage', 'src/Foo.kt', source);
    const cls = symbols.find((s) => s.kind === 'class');
    expect(cls).toBeDefined();
    expect(cls!.id).toMatch(/^manage#src\/Foo\.kt#class#UsersController@\d+$/);
    expect(cls!.line).toBeGreaterThan(0);
    expect(cls!.endLine).toBeGreaterThanOrEqual(cls!.line);
  });
});
