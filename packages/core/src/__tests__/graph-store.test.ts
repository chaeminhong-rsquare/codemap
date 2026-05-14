import { describe, it, expect } from 'vitest';
import { GraphStore } from '../graph-store.js';
import type { GraphPatch } from '../types.js';

const samplePatch: GraphPatch = {
  repo: 'manage',
  addedOrUpdated: {
    files: [{ repo: 'manage', path: 'src/user.ts', symbols: ['s1'] }],
    symbols: [{
      id: 's1', repo: 'manage', name: 'User', kind: 'class',
      file: 'src/user.ts', line: 1, endLine: 10,
    }],
  },
  removed: { files: [], symbols: [] },
};

describe('GraphStore', () => {
  it('applies patch and returns symbol by id', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    expect(store.getSymbol('s1')?.name).toBe('User');
    expect(store.getTree('manage')).toHaveLength(1);
    expect(store.getTree('manage')[0]?.path).toBe('src/user.ts');
  });

  it('returns empty tree for unknown repo and undefined for unknown symbol', () => {
    const store = new GraphStore();
    expect(store.getTree('unknown')).toEqual([]);
    expect(store.getSymbol('nope')).toBeUndefined();
    expect(store.getAllRepos()).toEqual([]);
  });

  it('removes files and symbols on subsequent patch', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    store.applyPatch({
      repo: 'manage',
      addedOrUpdated: { files: [], symbols: [] },
      removed: { files: ['src/user.ts'], symbols: ['s1'] },
    });
    expect(store.getSymbol('s1')).toBeUndefined();
    expect(store.getTree('manage')).toEqual([]);
  });

  it('returns all symbols for a repo via getSymbolsByRepo', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    store.applyPatch({
      repo: 'manage',
      addedOrUpdated: {
        files: [{ repo: 'manage', path: 'src/order.ts', symbols: ['s2'] }],
        symbols: [{
          id: 's2', repo: 'manage', name: 'Order', kind: 'class',
          file: 'src/order.ts', line: 1, endLine: 5,
        }],
      },
      removed: { files: [], symbols: [] },
    });
    const symbols = store.getSymbolsByRepo('manage');
    const ids = symbols.map((s) => s.id).sort();
    expect(ids).toEqual(['s1', 's2']);
    expect(store.getSymbolsByRepo('unknown')).toEqual([]);
  });

  it('returns symbol ids for a file via getSymbolIdsForFile', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    expect(store.getSymbolIdsForFile('manage', 'src/user.ts')).toEqual(['s1']);
    expect(store.getSymbolIdsForFile('manage', 'nope.ts')).toEqual([]);
    expect(store.getSymbolIdsForFile('unknown', 'whatever.ts')).toEqual([]);
  });

  it('findByName matches case-insensitive substring across repos', () => {
    const store = new GraphStore();
    store.applyPatch(samplePatch);
    store.applyPatch({
      repo: 'mvn',
      addedOrUpdated: {
        files: [{ repo: 'mvn', path: 'src/order.ts', symbols: ['s2'] }],
        symbols: [{ id: 's2', repo: 'mvn', name: 'OrderUser', kind: 'class', file: 'src/order.ts', line: 1, endLine: 2 }],
      },
      removed: { files: [], symbols: [] },
    });
    const found = store.findByName('user', 10);
    expect(found.map((s) => s.name).sort()).toEqual(['OrderUser', 'User']);
    expect(store.findByName('nope', 10)).toEqual([]);
    // limit caps results
    const limited = store.findByName('user', 1);
    expect(limited.length).toBe(1);
  });

  it('stores and returns cross-repo edges via setEdges/getEdges', () => {
    const store = new GraphStore();
    expect(store.getEdges()).toEqual([]);
    const edges = [
      {
        fe: { repo: 'fe', file: 'src/u.ts', line: 1, path: '/api/users' },
        be: { repo: 'be', file: 'src/U.kt', line: 4, path: '/api/users', method: 'GET' },
      },
    ];
    store.setEdges(edges);
    expect(store.getEdges()).toHaveLength(1);
    expect(store.getEdges()[0]?.be.method).toBe('GET');
    store.setEdges([]);
    expect(store.getEdges()).toEqual([]);
  });
});
