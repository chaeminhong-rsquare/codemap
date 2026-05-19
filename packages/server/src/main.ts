#!/usr/bin/env node
import { serve } from '@hono/node-server';
import pino from 'pino';
import type { Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GraphStore } from '@codemap/core';
import type { FileDiff } from '@codemap/core';
import { loadConfig, type RepoConfig } from './config.js';
import { SourceCache } from './source-cache.js';
import { computeFileDiff } from './diff-compute.js';
import { indexRepoBootstrap } from './indexer/index.js';
import { incrementalIndex } from './indexer/incremental.js';
import { walkRepo } from './indexer/walk.js';
import { findCrossRepoEdges, type RawFile } from './cross-repo.js';
import { buildApp, type AttachedRepo } from './api.js';
import { Watcher } from './watcher.js';
import { createBroadcaster } from './ws.js';
import { EphemeralRegistry } from './ephemeral.js';
import { LANG_EXT } from './lang.js';

const log = pino({ level: process.env.CODEMAP_LOG_LEVEL ?? 'info' });

function parseArgs(argv: string[]): { workspace?: string; port?: number } {
  const out: { workspace?: string; port?: number } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--port') out.port = Number(argv[++i]);
  }
  return out;
}

interface ManagedRepo extends RepoConfig {
  /**
   * Distinguishes ephemeral (path-mode) repos from config-declared ones for
   * logging and future eviction policies. Behavior is identical otherwise.
   */
  ephemeral?: boolean;
}

async function loadRawFiles(repo: ManagedRepo): Promise<RawFile[]> {
  const paths = await walkRepo(repo.path, repo.lang, {
    include: repo.include,
    exclude: repo.exclude,
    gitignore: repo.ephemeral === true,
  });
  const out: RawFile[] = [];
  for (const rel of paths) {
    try {
      const source = await readFile(join(repo.path, rel), 'utf8');
      out.push({ repo: repo.name, file: rel, lang: repo.lang, source });
    } catch {
      // skip unreadable
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // Workspace config is optional — when omitted, the daemon boots empty and
  // relies entirely on path-mode (`?path=/abs/...`) for attaches.
  const config = args.workspace ? await loadConfig(args.workspace) : null;
  const port = args.port ?? config?.port ?? 7878;
  const workspaceLabel = config?.workspace ?? 'ad-hoc';
  const crossRepoEnabled = config?.crossRepo?.enabled !== false;

  const store = new GraphStore();
  const sourceCache = new SourceCache();
  const ephemeralRegistry = new EphemeralRegistry();
  // All repos currently managed by the daemon — config + ephemeral. Keyed
  // by repo name. Used for diff routing, watcher batches, edge recompute.
  const repos = new Map<string, ManagedRepo>();
  const broadcaster = createBroadcaster();

  const recomputeEdges = (): void => {
    if (!crossRepoEnabled) return;
    const raw = [...repos.values()].flatMap((r) =>
      sourceCache.rawFilesForRepo(r.name, r.lang),
    );
    const edges = findCrossRepoEdges(raw);
    store.setEdges(edges);
  };

  // Concurrent attaches for the same repo name dedupe via the in-flight map
  // so a burst of `?path=` requests triggers exactly one walk+index.
  const inflight = new Map<string, Promise<ManagedRepo>>();
  const attachRepo = async (repo: ManagedRepo): Promise<ManagedRepo> => {
    const existing = repos.get(repo.name);
    if (existing) return existing;
    const cached = inflight.get(repo.name);
    if (cached) return cached;

    const p = (async () => {
      const t0 = Date.now();
      const patch = await indexRepoBootstrap(repo);
      store.applyPatch(patch);

      const rawFiles = await loadRawFiles(repo);
      for (const f of rawFiles) sourceCache.set(f.repo, f.file, f.source);

      await watcher.add({
        name: repo.name,
        path: repo.path,
        lang: repo.lang,
        exclude: repo.exclude,
        gitignore: repo.ephemeral === true,
      });

      repos.set(repo.name, repo);
      recomputeEdges();

      log.info({
        repo: repo.name,
        path: repo.path,
        files: patch.addedOrUpdated.files.length,
        symbols: patch.addedOrUpdated.symbols.length,
        ms: Date.now() - t0,
        ephemeral: repo.ephemeral === true,
      }, 'attached repo');
      return repo;
    })();
    inflight.set(repo.name, p);
    try {
      return await p;
    } finally {
      inflight.delete(repo.name);
    }
  };

  const watcher = new Watcher({
    debounceMs: 200,
    onBatch: async (batch) => {
      const repo = repos.get(batch.repo);
      if (!repo) return;
      try {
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

        // Edges derive purely from source of lang files; a non-code change
        // (README, config) can't alter them, so skip the full re-scan.
        if (langChanged.length > 0 || langRemoved.length > 0) recomputeEdges();
      } catch (err) {
        log.error({ err, repo: batch.repo }, 'incremental index failed');
      }
    },
  });

  const attachRepoByPath = async (path: string): Promise<AttachedRepo> => {
    const entry = await ephemeralRegistry.attach(path);
    await attachRepo({
      name: entry.name,
      path: entry.path,
      lang: entry.lang,
      ephemeral: true,
    });
    return { name: entry.name, path: entry.path, lang: entry.lang };
  };

  const app = buildApp({
    store,
    workspace: workspaceLabel,
    broadcast: (msg) => broadcaster.broadcast(msg),
    getRepoPath: (name) => repos.get(name)?.path,
    attachRepoByPath,
  });

  // Bring up any config-declared repos eagerly.
  if (config) {
    for (const r of config.repos) {
      await attachRepo({ ...r, ephemeral: false });
    }
  }

  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    log.info({ port: info.port, mode: config ? 'config' : 'path-only' }, 'ready');
    console.log('ready');
  }) as Server;
  broadcaster.attachTo(server, '/ws');
}

main().catch((err) => {
  log.error({ err }, 'fatal');
  process.exit(1);
});
