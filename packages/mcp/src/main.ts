#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createDaemonClient, DaemonError } from './client.js';
import { viewSymbolTool } from './tools/view-symbol.js';
import { gotoDefinitionTool } from './tools/goto-definition.js';
import type { Tool } from './tools/view-symbol.js';

function resolvePort(argv: readonly string[]): number {
  const i = argv.indexOf('--port');
  if (i >= 0 && argv[i + 1]) {
    const n = Number(argv[i + 1]);
    if (Number.isFinite(n)) return n;
  }
  const env = process.env.CODEMAP_PORT;
  if (env && Number.isFinite(Number(env))) return Number(env);
  return 7878;
}

async function main(): Promise<void> {
  const port = resolvePort(process.argv.slice(2));
  const client = createDaemonClient({ baseUrl: `http://127.0.0.1:${port}` });

  const tools: Array<Tool<{ query: string }>> = [viewSymbolTool, gotoDefinitionTool];
  const toolByName = new Map(tools.map((t) => [t.name, t]));

  const server = new Server({ name: 'codemap', version: '0.0.0' }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const tool = toolByName.get(req.params.name);
    if (!tool) {
      return { content: [{ type: 'text', text: `unknown tool: ${req.params.name}` }], isError: true };
    }
    const args = (req.params.arguments ?? {}) as { query?: unknown };
    if (typeof args.query !== 'string' || args.query.length === 0) {
      return { content: [{ type: 'text', text: `missing or empty argument: query` }], isError: true };
    }
    try {
      return (await tool.run(client, { query: args.query })) as unknown as CallToolResult;
    } catch (err) {
      const msg = err instanceof DaemonError ? err.message : err instanceof Error ? err.message : String(err);
      return { content: [{ type: 'text', text: `error: ${msg}` }], isError: true };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err: unknown) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
