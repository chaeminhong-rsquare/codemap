import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { GraphStore } from '@codemap/core';

export interface AppDeps {
  store: GraphStore;
  workspace: string;
  broadcast?: (message: unknown) => void;
  getRepoPath?: (repo: string) => string | undefined;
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

  app.get('/api/tree', (c) => {
    const repo = c.req.query('repo');
    if (!repo) return c.json({ error: 'missing query param: repo' }, 400);
    const files = deps.store.getTree(repo);
    return c.json({ repo, files });
  });

  app.get('/api/symbols', (c) => {
    const repo = c.req.query('repo');
    if (!repo) return c.json({ error: 'missing query param: repo' }, 400);
    const symbols = deps.store.getSymbolsByRepo(repo);
    return c.json({ repo, symbols });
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

    // Resolve target file path, then ensure it stays within the repo root.
    const repoRoot = resolve(repoPath);
    const target = resolve(join(repoRoot, sym.file));
    if (!target.startsWith(repoRoot + '/') && target !== repoRoot) {
      return c.json({ error: 'path escapes repo root' }, 400);
    }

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

  app.get('/api/cross-repo', (c) => {
    const repo = c.req.query('repo');
    const all = deps.store.getEdges();
    const edges = repo
      ? all.filter((e) => e.fe.repo === repo || e.be.repo === repo)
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
