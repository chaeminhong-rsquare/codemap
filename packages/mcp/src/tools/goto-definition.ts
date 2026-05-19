import type { DaemonClient } from '../client.js';
import type { Tool, ToolResult } from './view-symbol.js';

async function runGotoDefinition(client: DaemonClient, args: { query: string }): Promise<ToolResult> {
  const focus = await client.focus(args.query);
  if (focus.candidates.length === 0) {
    return { content: [{ type: 'text', text: `no symbol matched: ${args.query}` }] };
  }
  const top = focus.candidates[0]!;
  const source = await client.source(top.id);
  const header = `${top.kind} ${top.name} — ${top.repo}/${top.file}:${top.line}–${top.endLine}`;
  return { content: [{ type: 'text', text: `${header}\n\n${source.source}` }] };
}

export const gotoDefinitionTool: Tool<{ query: string }> = {
  name: 'goto_definition',
  description: 'Find the top symbol matching the query and return its source code (the line range of the definition). Also triggers the codemap viewer to focus the symbol.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Symbol name substring (case-insensitive). The top match is read from disk.' },
    },
    required: ['query'],
  },
  run: runGotoDefinition,
};
