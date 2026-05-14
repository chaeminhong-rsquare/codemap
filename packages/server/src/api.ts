import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { GraphStore } from '@codemap/core';

export interface AppDeps {
  store: GraphStore;
  workspace: string;
  broadcast?: (message: unknown) => void;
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

  app.get('/viewer', (c) => c.redirect('/viewer/'));
  const here = dirname(fileURLToPath(import.meta.url));
  const viewerRoot = resolve(here, '..', '..', 'viewer', 'dist');
  app.use(
    '/viewer/*',
    serveStatic({ root: viewerRoot, rewriteRequestPath: (p) => p.replace(/^\/viewer/, '') }),
  );

  return app;
}
