import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { resolve, isAbsolute } from 'node:path';
import { homedir } from 'node:os';

const RepoConfigSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  lang: z.enum(['ts', 'kotlin']),
  include: z.array(z.string()).optional(),
  exclude: z.array(z.string()).optional(),
});

const CrossRepoConfigSchema = z.object({
  enabled: z.boolean().default(true),
  pairs: z.array(z.object({ fe: z.string(), be: z.string() })).optional(),
}).optional();

const ConfigSchema = z.object({
  workspace: z.string().min(1),
  port: z.number().int().positive().default(7878),
  repos: z.array(RepoConfigSchema).min(1),
  crossRepo: CrossRepoConfigSchema,
});

export type RepoConfig = z.infer<typeof RepoConfigSchema>;
export type Config = z.infer<typeof ConfigSchema>;

function expandHome(p: string): string {
  if (p.startsWith('~/')) return resolve(homedir(), p.slice(2));
  if (p === '~') return homedir();
  return p;
}

export async function loadConfig(configPath: string): Promise<Config> {
  const raw = await readFile(configPath, 'utf8');
  const parsed = ConfigSchema.parse(JSON.parse(raw));
  for (const r of parsed.repos) {
    r.path = expandHome(r.path);
    if (!isAbsolute(r.path)) {
      throw new Error(`repo "${r.name}": path must be absolute or start with ~/`);
    }
  }
  return parsed;
}
