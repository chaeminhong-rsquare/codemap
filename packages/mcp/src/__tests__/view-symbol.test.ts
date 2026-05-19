import { describe, it, expect } from 'vitest';
import { viewSymbolTool } from '../tools/view-symbol.js';
import type { CodeSymbol, DaemonClient } from '../client.js';

function clientWithFocus(matches: CodeSymbol[]): DaemonClient {
  return {
    focus: async (query) => ({ query, candidates: matches }),
    source: async () => { throw new Error('not used'); },
  };
}

describe('viewSymbolTool', () => {
  it('formats one candidate as a single-line result', async () => {
    const c = clientWithFocus([
      { id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 12, endLine: 20 },
    ]);
    const r = await viewSymbolTool.run(c, { query: 'User' });
    const text = r.content[0]!.text;
    expect(text).toContain('class User');
    expect(text).toContain('r/src/u.ts:12');
  });

  it('formats multiple candidates as a numbered list (max 10)', async () => {
    const many = Array.from({ length: 15 }, (_, i): CodeSymbol => ({
      id: `id${i}`, repo: 'r', name: `User${i}`, kind: 'class', file: 'src/u.ts', line: i + 1, endLine: i + 2,
    }));
    const c = clientWithFocus(many);
    const r = await viewSymbolTool.run(c, { query: 'User' });
    const lines = r.content[0]!.text.split('\n');
    // Header line + 10 numbered lines + footer ("…N more")
    expect(lines.some((l) => l.includes('1.'))).toBe(true);
    expect(lines.some((l) => l.includes('10.'))).toBe(true);
    expect(lines.some((l) => l.includes('11.'))).toBe(false);
    expect(r.content[0]!.text).toContain('5 more');
  });

  it('reports zero matches plainly', async () => {
    const c = clientWithFocus([]);
    const r = await viewSymbolTool.run(c, { query: 'zzzzz' });
    expect(r.content[0]!.text).toContain('no symbol matched');
    expect(r.content[0]!.text).toContain('zzzzz');
  });

  it('exposes a JSON schema with `query: string`', () => {
    expect(viewSymbolTool.name).toBe('view_symbol');
    expect(viewSymbolTool.inputSchema.properties?.query?.type).toBe('string');
    expect(viewSymbolTool.inputSchema.required).toContain('query');
  });
});
