#!/usr/bin/env node
import { createClient, type Client } from './client.js';
import { statusCommand } from './commands/status.js';
import { lsCommand } from './commands/ls.js';
import { gotoCommand } from './commands/goto.js';
import type { CommandResult } from './commands/status.js';

const HELP = `\
codemap — multi-repo code map CLI

Usage:
  codemap status                 Show daemon health
  codemap ls [--repo NAME] [--kind class|function|method|interface|enum]
  codemap goto <symbol> [--json] Find symbol by name; pushes focus to viewer
  codemap --help                 This message

Options:
  --port N           Override daemon port (default: 7878, env: CODEMAP_PORT)
  --json             Emit raw JSON instead of human output (where supported)
`;

function resolvePort(args: readonly string[]): number {
  const i = args.indexOf('--port');
  if (i >= 0 && args[i + 1]) {
    const n = Number(args[i + 1]);
    if (Number.isFinite(n)) return n;
  }
  const env = process.env.CODEMAP_PORT;
  if (env && Number.isFinite(Number(env))) return Number(env);
  return 7878;
}

function stripGlobalArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') { i++; continue; }
    out.push(args[i]!);
  }
  return out;
}

export async function runCli(argv: readonly string[], client?: Client): Promise<CommandResult> {
  // Global flags (--port) may appear anywhere — strip them before dispatch so
  // `codemap --port 9999 status` and `codemap status --port 9999` are equivalent.
  const port = resolvePort(argv);
  const cleaned = stripGlobalArgs(argv);
  const [first, ...rest] = cleaned;
  if (!first || first === '--help' || first === '-h') {
    return { stdout: HELP, code: 0 };
  }
  const c = client ?? createClient({ baseUrl: `http://127.0.0.1:${port}` });
  switch (first) {
    case 'status': return statusCommand(c, rest);
    case 'ls':     return lsCommand(c, rest);
    case 'goto':   return gotoCommand(c, rest);
    default:
      return { stdout: '', stderr: `unknown command: ${first}\n${HELP}`, code: 2 };
  }
}

// Bin entry. Only runs when this file is the program entry, not when imported in tests.
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  runCli(process.argv.slice(2)).then((r) => {
    if (r.stdout) process.stdout.write(r.stdout.endsWith('\n') ? r.stdout : r.stdout + '\n');
    if (r.stderr) process.stderr.write(r.stderr.endsWith('\n') ? r.stderr : r.stderr + '\n');
    process.exit(r.code);
  }).catch((err: unknown) => {
    process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(2);
  });
}
