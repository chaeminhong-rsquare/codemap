import type { Client, CodeSymbol } from '../client.js';
import type { CommandResult } from './status.js';
import { ClientError } from '../client.js';

const VALID_KINDS = new Set<CodeSymbol['kind']>(['class', 'function', 'method', 'interface', 'enum']);

function getFlag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return args[i + 1];
}

export async function lsCommand(client: Client, args: readonly string[]): Promise<CommandResult> {
  const kind = getFlag(args, '--kind');
  if (kind !== undefined && !VALID_KINDS.has(kind as CodeSymbol['kind'])) {
    return { stdout: '', stderr: `invalid --kind value: ${kind} (expected one of ${[...VALID_KINDS].join(', ')})`, code: 2 };
  }

  try {
    const health = await client.health();
    const repoArg = getFlag(args, '--repo');
    let repos: string[];
    if (repoArg) {
      repos = [repoArg];
    } else if (health.repos.length === 1) {
      repos = health.repos;
    } else if (health.repos.length === 0) {
      return { stdout: '', stderr: 'no repos in workspace', code: 2 };
    } else {
      return { stdout: '', stderr: `workspace has ${health.repos.length} repos — pass --repo NAME`, code: 2 };
    }

    const lines: string[] = [];
    for (const repo of repos) {
      const resp = await client.symbols(repo);
      for (const s of resp.symbols) {
        if (kind && s.kind !== kind) continue;
        lines.push(`${s.kind}\t${s.name}\t${s.repo}/${s.file}:${s.line}`);
      }
    }
    return { stdout: lines.join('\n'), code: 0 };
  } catch (err) {
    const msg = err instanceof ClientError ? err.message : String(err);
    return { stdout: '', stderr: msg, code: 2 };
  }
}
