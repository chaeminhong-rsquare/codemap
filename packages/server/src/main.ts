#!/usr/bin/env node
import { serve } from '@hono/node-server';
import pino from 'pino';
import type { Server } from 'node:http';
import { GraphStore } from '@codemap/core';
import { loadConfig } from './config.js';
import { indexRepoBootstrap } from './indexer/index.js';
import { incrementalIndex } from './indexer/incremental.js';
import { buildApp } from './api.js';
import { Watcher } from './watcher.js';
import { createBroadcaster } from './ws.js';

const log = pino({ level: process.env.CODEMAP_LOG_LEVEL ?? 'info' });

function parseArgs(argv: string[]): { workspace: string; port?: number } {
  const out: { workspace?: string; port?: number } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--port') out.port = Number(argv[++i]);
  }
  if (!out.workspace) {
    console.error('usage: codemap-server --workspace <path-to-codemap.config.json> [--port N]');
    process.exit(2);
  }
  return out as { workspace: string; port?: number };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = await loadConfig(args.workspace);
  const port = args.port ?? config.port;

  const store = new GraphStore();
  for (const repo of config.repos) {
    const t0 = Date.now();
    const patch = await indexRepoBootstrap(repo);
    store.applyPatch(patch);
    log.info({
      repo: repo.name,
      files: patch.addedOrUpdated.files.length,
      symbols: patch.addedOrUpdated.symbols.length,
      ms: Date.now() - t0,
    }, 'indexed repo');
  }

  const broadcaster = createBroadcaster();
  const app = buildApp({
    store,
    workspace: config.workspace,
    broadcast: (msg) => broadcaster.broadcast(msg),
    getRepoPath: (name) => config.repos.find((r) => r.name === name)?.path,
  });

  const watcher = new Watcher({
    debounceMs: 200,
    onBatch: async (batch) => {
      const repo = config.repos.find((r) => r.name === batch.repo);
      if (!repo) return;
      try {
        const patch = await incrementalIndex(repo, store, batch.changed, batch.removed);
        store.applyPatch(patch);
        broadcaster.broadcast({ type: 'patch', patch });
        log.info({
          repo: batch.repo,
          changed: batch.changed.length,
          removed: batch.removed.length,
          addedSymbols: patch.addedOrUpdated.symbols.length,
          removedSymbols: patch.removed.symbols.length,
        }, 'incremental patch');
      } catch (err) {
        log.error({ err, repo: batch.repo }, 'incremental index failed');
      }
    },
  });
  for (const repo of config.repos) {
    await watcher.add({ name: repo.name, path: repo.path, lang: repo.lang, exclude: repo.exclude });
  }

  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    log.info({ port: info.port }, 'ready');
    console.log('ready');
  }) as Server;
  broadcaster.attachTo(server, '/ws');
}

main().catch((err) => {
  log.error({ err }, 'fatal');
  process.exit(1);
});
