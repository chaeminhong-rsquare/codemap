import type { Client } from '../client.js';
import type { CommandResult } from './status.js';
import { ClientError } from '../client.js';

export async function gotoCommand(client: Client, args: readonly string[]): Promise<CommandResult> {
  const json = args.includes('--json');
  const positional = args.filter((a) => !a.startsWith('--'));
  const query = positional[0];
  if (!query) {
    return { stdout: '', stderr: 'usage: codemap goto <symbol>', code: 2 };
  }

  try {
    const resp = await client.focus(query);
    if (json) {
      return { stdout: JSON.stringify(resp), code: 0 };
    }
    if (resp.candidates.length === 0) {
      return { stdout: '', stderr: `no symbol matched: ${query}`, code: 1 };
    }
    if (resp.candidates.length === 1) {
      const s = resp.candidates[0]!;
      return { stdout: `${s.repo}/${s.file}:${s.line}`, code: 0 };
    }
    const lines = resp.candidates.map((s) => `${s.repo}/${s.file}:${s.line}\t${s.kind}\t${s.name}`);
    return { stdout: lines.join('\n'), code: 0 };
  } catch (err) {
    const msg = err instanceof ClientError ? err.message : String(err);
    return { stdout: '', stderr: msg, code: 2 };
  }
}
