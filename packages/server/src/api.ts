import { Hono } from 'hono';
import type { Context } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GraphStore } from '@codemap/core';
import { computeFileDiff } from './diff-compute.js';

const execFileP = promisify(execFile);

/**
 * Content of `rel` at git HEAD, or null when not in a git repo / not
 * tracked at HEAD. `rel` is given relative to `repoRoot`, which may be a
 * subdirectory of the actual git work-tree (monorepo case), so we resolve
 * the top-level first and re-anchor the path there before `git show`.
 */
async function gitHeadSource(repoRoot: string, rel: string): Promise<string | null> {
  let top: string;
  try {
    const r = await execFileP('git', ['-C', repoRoot, 'rev-parse', '--show-toplevel']);
    top = r.stdout.trim();
  } catch {
    return null;
  }
  // git emits real paths; macOS /var → /private/var means the caller's
  // `repoRoot` may have a different symlink form. Normalize both sides.
  let absReal: string;
  try {
    absReal = await realpath(resolve(repoRoot, rel));
  } catch {
    return null;
  }
  const gitRel = relative(top, absReal);
  if (!gitRel || gitRel.startsWith('..')) return null;
  const posix = sep === '/' ? gitRel : gitRel.split(sep).join('/');
  try {
    const { stdout } = await execFileP(
      'git',
      ['-C', top, '--no-pager', 'show', `HEAD:${posix}`],
      { maxBuffer: 32 * 1024 * 1024 },
    );
    return stdout;
  } catch {
    return null;
  }
}

export interface AttachedRepo {
  name: string;
  path: string;
  lang: 'ts' | 'kotlin';
}

export interface AppDeps {
  store: GraphStore;
  workspace: string;
  broadcast?: (message: unknown) => void;
  getRepoPath?: (repo: string) => string | undefined;
  /**
   * Resolve a filesystem path to a repo entry, attaching it on-demand if
   * not yet registered. Enables `?path=/abs/x` as an alternative to
   * `?repo=name` on the read endpoints.
   */
  attachRepoByPath?: (path: string) => Promise<AttachedRepo>;
}

/** Join `rel` under `repoPath`, returning null if it escapes the root. */
function safeJoin(repoPath: string, rel: string): string | null {
  const root = resolve(repoPath);
  const target = resolve(join(root, rel));
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

async function resolveRepoName(c: Context, deps: AppDeps): Promise<string | Response> {
  const repo = c.req.query('repo');
  if (repo) return repo;
  const path = c.req.query('path');
  if (path) {
    if (!deps.attachRepoByPath) {
      return c.json({ error: 'path mode not available' }, 503);
    }
    const entry = await deps.attachRepoByPath(path);
    return entry.name;
  }
  return c.json({ error: 'missing query param: repo or path' }, 400);
}

export function buildApp(deps: AppDeps) {
  const app = new Hono();
  const startedAt = Date.now();

  app.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      workspace: deps.workspace,
      uptimeMs: Date.now() - startedAt,
      repos: deps.store.getAllRepos(),
    });
  });

  app.get('/api/tree', async (c) => {
    const resolved = await resolveRepoName(c, deps);
    if (typeof resolved !== 'string') return resolved;
    const files = deps.store.getTree(resolved);
    return c.json({ repo: resolved, files });
  });

  app.get('/api/symbols', async (c) => {
    const resolved = await resolveRepoName(c, deps);
    if (typeof resolved !== 'string') return resolved;
    const symbols = deps.store.getSymbolsByRepo(resolved);
    return c.json({ repo: resolved, symbols });
  });

  app.post('/api/focus', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'invalid json body' }, 400);
    }
    const query = (body as { query?: unknown }).query;
    if (typeof query !== 'string' || query.length === 0) {
      return c.json({ error: 'missing or empty body field: query' }, 400);
    }
    const candidates = deps.store.findByName(query, 50);
    if (candidates.length > 0 && deps.broadcast) {
      deps.broadcast({ type: 'focus', candidates });
    }
    return c.json({ query, candidates });
  });

  app.get('/api/source', async (c) => {
    const id = c.req.query('id');
    if (!id) return c.json({ error: 'missing query param: id' }, 400);
    const sym = deps.store.getSymbol(id);
    if (!sym) return c.json({ error: 'symbol not found' }, 404);
    const repoPath = deps.getRepoPath?.(sym.repo);
    if (!repoPath) return c.json({ error: 'repo path unavailable' }, 503);

    const target = safeJoin(repoPath, sym.file);
    if (!target) return c.json({ error: 'path escapes repo root' }, 400);

    let raw: string;
    try {
      raw = await readFile(target, 'utf8');
    } catch (err) {
      return c.json({ error: `failed to read source: ${(err as Error).message}` }, 500);
    }
    const lines = raw.split('\n');
    const slice = lines.slice(sym.line - 1, sym.endLine).join('\n');
    return c.json({ id: sym.id, file: sym.file, line: sym.line, endLine: sym.endLine, source: slice });
  });

  // Whole-file source (any repo file, not just symbol slices).
  app.get('/api/file', async (c) => {
    const resolved = await resolveRepoName(c, deps);
    if (typeof resolved !== 'string') return resolved;
    const file = c.req.query('file');
    if (!file) return c.json({ error: 'missing query param: file' }, 400);
    const repoPath = deps.getRepoPath?.(resolved);
    if (!repoPath) return c.json({ error: 'repo path unavailable' }, 503);
    const target = safeJoin(repoPath, file);
    if (!target) return c.json({ error: 'path escapes repo root' }, 400);
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch (err) {
      return c.json({ error: `failed to read source: ${(err as Error).message}` }, 500);
    }
    return c.json({ repo: resolved, file, source });
  });

  // Working-tree diff for one file: git HEAD (baseline) vs disk. When the
  // repo isn't under git or the file is untracked at HEAD there is no
  // baseline — the client then falls back to plain whole-file source.
  app.get('/api/file-diff', async (c) => {
    const resolved = await resolveRepoName(c, deps);
    if (typeof resolved !== 'string') return resolved;
    const file = c.req.query('file');
    if (!file) return c.json({ error: 'missing query param: file' }, 400);
    const repoPath = deps.getRepoPath?.(resolved);
    if (!repoPath) return c.json({ error: 'repo path unavailable' }, 503);
    const target = safeJoin(repoPath, file);
    if (!target) return c.json({ error: 'path escapes repo root' }, 400);
    let disk: string;
    try {
      disk = await readFile(target, 'utf8');
    } catch (err) {
      return c.json({ error: `failed to read source: ${(err as Error).message}` }, 500);
    }
    const root = resolve(repoPath);
    const baseline = await gitHeadSource(root, relative(root, target));
    if (baseline === null) {
      return c.json({ repo: resolved, file, hunks: [], hasBaseline: false });
    }
    const fd = computeFileDiff(resolved, file, baseline, disk);
    return c.json({ repo: resolved, file, hunks: fd.hunks, hasBaseline: true });
  });

  app.get('/api/cross-repo', async (c) => {
    const paths = c.req.queries('path') ?? [];
    let repoFilter: Set<string> | null = null;
    if (paths.length > 0) {
      if (!deps.attachRepoByPath) {
        return c.json({ error: 'path mode not available' }, 503);
      }
      const entries = await Promise.all(paths.map((p) => deps.attachRepoByPath!(p)));
      repoFilter = new Set(entries.map((e) => e.name));
    } else {
      const repo = c.req.query('repo');
      if (repo) repoFilter = new Set([repo]);
    }

    const all = deps.store.getEdges();
    const edges = repoFilter
      ? all.filter((e) => repoFilter!.has(e.fe.repo) || repoFilter!.has(e.be.repo))
      : all;
    return c.json({ edges });
  });

  app.get('/viewer', (c) => c.redirect('/viewer/'));
  const here = dirname(fileURLToPath(import.meta.url));
  const viewerRoot = resolve(here, '..', '..', 'viewer', 'dist');
  app.use(
    '/viewer/*',
    serveStatic({ root: viewerRoot, rewriteRequestPath: (p) => p.replace(/^\/viewer/, '') }),
  );

  return app;
}
