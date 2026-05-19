import { describe, it, expect } from 'vitest';
import { gotoDefinitionTool } from '../tools/goto-definition.js';
import { DaemonError } from '../client.js';
import type { CodeSymbol, DaemonClient, SourceResponse } from '../client.js';

function client({
  candidates,
  source,
}: { candidates: CodeSymbol[]; source?: SourceResponse }): DaemonClient {
  return {
    focus: async (query) => ({ query, candidates }),
    source: async () => {
      if (!source) throw new Error('no source provided');
      return source;
    },
  };
}

describe('gotoDefinitionTool', () => {
  it('returns formatted location + source for the top match', async () => {
    const c = client({
      candidates: [{ id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 1, endLine: 5 }],
      source: { id: 'a', file: 'src/u.ts', line: 1, endLine: 5, source: 'export class User {\n  constructor() {}\n}' },
    });
    const r = await gotoDefinitionTool.run(c, { query: 'User' });
    const text = r.content[0]!.text;
    expect(text).toContain('r/src/u.ts:1');
    expect(text).toContain('class User');
    expect(text).toContain('constructor');
  });

  it('reports zero matches plainly', async () => {
    const c = client({ candidates: [] });
    const r = await gotoDefinitionTool.run(c, { query: 'zzzz' });
    expect(r.content[0]!.text).toContain('no symbol matched');
  });

  it('exposes a JSON schema with `query: string`', () => {
    expect(gotoDefinitionTool.name).toBe('goto_definition');
    expect(gotoDefinitionTool.inputSchema.properties?.query?.type).toBe('string');
    expect(gotoDefinitionTool.inputSchema.required).toContain('query');
  });

  it('propagates DaemonError when source fetch fails after a successful focus', async () => {
    const failing: DaemonClient = {
      focus: async (query) => ({
        query,
        candidates: [{ id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 1, endLine: 5 }],
      }),
      source: async () => { throw new DaemonError('boom — daemon vanished'); },
    };
    await expect(gotoDefinitionTool.run(failing, { query: 'User' })).rejects.toBeInstanceOf(DaemonError);
  });
});
