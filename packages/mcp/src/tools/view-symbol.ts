import type { DaemonClient, CodeSymbol } from '../client.js';

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
}

export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, { type: 'string'; description?: string }>;
  required: string[];
}

export interface Tool<TArgs> {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
  run(client: DaemonClient, args: TArgs): Promise<ToolResult>;
}

const MAX_RESULTS = 10;

function formatLine(idx: number, s: CodeSymbol): string {
  return `${idx}. ${s.kind} ${s.name} — ${s.repo}/${s.file}:${s.line}`;
}

async function runViewSymbol(client: DaemonClient, args: { query: string }): Promise<ToolResult> {
  const resp = await client.focus(args.query);
  if (resp.candidates.length === 0) {
    return { content: [{ type: 'text', text: `no symbol matched: ${args.query}` }] };
  }
  if (resp.candidates.length === 1) {
    const s = resp.candidates[0]!;
    return { content: [{ type: 'text', text: formatLine(1, s) }] };
  }
  const shown = resp.candidates.slice(0, MAX_RESULTS);
  const lines = shown.map((s, i) => formatLine(i + 1, s));
  const more = resp.candidates.length - shown.length;
  if (more > 0) lines.push(`… ${more} more`);
  return { content: [{ type: 'text', text: lines.join('\n') }] };
}

export const viewSymbolTool: Tool<{ query: string }> = {
  name: 'view_symbol',
  description: 'Find symbols by case-insensitive substring name; triggers the codemap viewer to focus the first match. Returns up to 10 matches formatted as `N. kind name — repo/file:line`.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Symbol name substring (case-insensitive).' },
    },
    required: ['query'],
  },
  run: runViewSymbol,
};
