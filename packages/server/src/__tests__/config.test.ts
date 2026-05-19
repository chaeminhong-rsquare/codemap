import { describe, it, expect } from 'vitest';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.js';

async function writeTmpConfig(obj: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'codemap-cfg-'));
  const path = join(dir, 'codemap.config.json');
  await writeFile(path, JSON.stringify(obj));
  return path;
}

describe('loadConfig', () => {
  it('parses a minimal valid config and applies defaults', async () => {
    const path = await writeTmpConfig({
      workspace: 'demo',
      repos: [{ name: 'r1', path: '/tmp/repo', lang: 'ts' }],
    });
    const cfg = await loadConfig(path);
    expect(cfg.workspace).toBe('demo');
    expect(cfg.port).toBe(7878);
    expect(cfg.repos[0]?.path).toBe('/tmp/repo');
  });

  it('rejects relative repo path', async () => {
    const path = await writeTmpConfig({
      workspace: 'demo',
      repos: [{ name: 'r1', path: 'relative/path', lang: 'ts' }],
    });
    await expect(loadConfig(path)).rejects.toThrow(/absolute or start with/);
  });

  it('rejects invalid lang via Zod', async () => {
    const path = await writeTmpConfig({
      workspace: 'demo',
      repos: [{ name: 'r1', path: '/tmp/repo', lang: 'python' }],
    });
    await expect(loadConfig(path)).rejects.toThrow();
  });
});
