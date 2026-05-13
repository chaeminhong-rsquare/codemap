import { Hono } from 'hono';
import { GraphStore } from '@codemap/core';

export interface AppDeps {
  store: GraphStore;
  workspace: string;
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

  return app;
}
