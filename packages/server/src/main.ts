#!/usr/bin/env node
import { serve } from '@hono/node-server';
import pino from 'pino';
import type { Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import type { FileDiff } from '@codemap/core';
import { loadConfig } from './config.js';
import { SourceCache } from './source-cache.js';
import { computeFileDiff } from './diff-compute.js';
import { indexRepoBootstrap } from './indexer/index.js';
import { incrementalIndex } from './indexer/incremental.js';
import { walkRepo } from './indexer/walk.js';
import { findCrossRepoEdges, type RawFile } from './cross-repo.js';
import { buildApp } from './api.js';
import { Watcher } from './watcher.js';
import { createBroadcaster } from './ws.js';

const log = pino({ level: process.env.CODEMAP_LOG_LEVEL ?? 'info' });

const LANG_EXT: Record<'ts' | 'kotlin', RegExp> = {
  ts: /\.tsx?$/,
  kotlin: /\.kt$/,
};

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

async function loadRawFiles(config: Awaited<ReturnType<typeof loadConfig>>): Promise<RawFile[]> {
  const out: RawFile[] = [];
  for (const repo of config.repos) {
    const paths = await walkRepo(repo.path, repo.lang, { include: repo.include, exclude: repo.exclude });
    for (const rel of paths) {
      try {
        const source = await readFile(join(repo.path, rel), 'utf8');
        out.push({ repo: repo.name, file: rel, lang: repo.lang, source });
      } catch {
        // skip unreadable files
      }
    }
  }
  return out;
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

  // Always populate the SourceCache at bootstrap — diff display + cross-repo linker share it.
  const sourceCache = new SourceCache();
  const bootstrapRawFiles = await loadRawFiles(config);
  for (const f of bootstrapRawFiles) sourceCache.set(f.repo, f.file, f.source);
  log.info({ files: bootstrapRawFiles.length }, 'source cache populated');

  // Cross-repo linker — fold in BE↔FE edges. Honors `crossRepo.enabled: false`.
  const crossRepoEnabled = config.crossRepo?.enabled !== false;
  if (crossRepoEnabled) {
    const edges = findCrossRepoEdges(bootstrapRawFiles);
    store.setEdges(edges);
    log.info({ edges: edges.length }, 'cross-repo linker');
  } else {
    log.info('cross-repo disabled via config');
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
        // Compute file diffs by comparing new disk content against cache (old).
        const diffs: FileDiff[] = [];
        for (const rel of batch.changed) {
          let newSource: string;
          try {
            newSource = await readFile(join(repo.path, rel), 'utf8');
          } catch {
            continue;
          }
          const oldSource = sourceCache.get(repo.name, rel);
          const fd = computeFileDiff(repo.name, rel, oldSource, newSource);
          if (fd.hunks.length > 0) diffs.push(fd);
          sourceCache.set(repo.name, rel, newSource);
        }
        for (const rel of batch.removed) {
          sourceCache.delete(repo.name, rel);
        }

        // Diff computation runs on every changed file (loop above). Symbol
        // indexing is language-scoped — feed incrementalIndex only the files
        // whose extension matches this repo's lang.
        const langRe = LANG_EXT[repo.lang];
        const langChanged = batch.changed.filter((rel) => langRe.test(rel));
        const langRemoved = batch.removed.filter((rel) => langRe.test(rel));
        const patch = await incrementalIndex(repo, store, langChanged, langRemoved);
        store.applyPatch(patch);
        broadcaster.broadcast({ type: 'patch', patch, diffs });
        log.info({
          repo: batch.repo,
          changed: batch.changed.length,
          removed: batch.removed.length,
          addedSymbols: patch.addedOrUpdated.symbols.length,
          removedSymbols: patch.removed.symbols.length,
          diffs: diffs.length,
        }, 'incremental patch');

        // Recompute cross-repo edges from the cache (cheap — no fs re-walk).
        if (crossRepoEnabled) {
          const repoFiles = config.repos.flatMap((r) => sourceCache.rawFilesForRepo(r.name, r.lang));
          const refreshed = findCrossRepoEdges(repoFiles);
          store.setEdges(refreshed);
          log.info({ edges: refreshed.length }, 'cross-repo refresh');
        }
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
