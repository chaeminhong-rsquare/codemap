import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { indexTypeScript } from '../indexer/typescript.js';

const FIXTURE = resolve(__dirname, '../../../../fixtures/mini-ts/src/user.ts');

describe('indexTypeScript', () => {
  it('extracts class, function, and interface from the fixture', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexTypeScript('manage', 'src/user.ts', source);
    const names = symbols.map((s) => `${s.kind}:${s.name}`).sort();
    expect(names).toContain('class:User');
    expect(names).toContain('method:greet');
    expect(names).toContain('function:makeUser');
    expect(names).toContain('interface:UserInput');
  });

  it('returns empty array for empty source', () => {
    const symbols = indexTypeScript('manage', 'src/empty.ts', '');
    expect(symbols).toEqual([]);
  });

  it('encodes id with repo/path/kind/name/line', async () => {
    const source = await readFile(FIXTURE, 'utf8');
    const symbols = indexTypeScript('manage', 'src/user.ts', source);
    const userClass = symbols.find((s) => s.kind === 'class' && s.name === 'User');
    expect(userClass).toBeDefined();
    expect(userClass!.id).toMatch(/^manage#src\/user\.ts#class#User@\d+$/);
    expect(userClass!.line).toBeGreaterThan(0);
    expect(userClass!.endLine).toBeGreaterThanOrEqual(userClass!.line);
  });
});
