import type { Client } from '../client.js';
import { ClientError } from '../client.js';

export interface CommandResult {
  stdout: string;
  stderr?: string;
  code: number;
}

export async function statusCommand(client: Client, args: readonly string[]): Promise<CommandResult> {
  const json = args.includes('--json');
  try {
    const health = await client.health();
    if (json) {
      return { stdout: JSON.stringify(health), code: 0 };
    }
    const uptimeSec = Math.floor(health.uptimeMs / 1000);
    const line = `${health.status} · workspace=${health.workspace} · repos=${health.repos.length} · uptime=${uptimeSec}s`;
    return { stdout: line, code: 0 };
  } catch (err) {
    const msg = err instanceof ClientError ? err.message : String(err);
    return { stdout: '', stderr: msg, code: 2 };
  }
}
