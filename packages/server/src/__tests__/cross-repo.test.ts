import { describe, it, expect } from 'vitest';
import { findCrossRepoEdges, type RawFile } from '../cross-repo.js';

const FE_FILE: RawFile = {
  repo: 'manage-fe',
  file: 'src/users.ts',
  lang: 'ts',
  source: `
import { http } from './http';
export async function loadUsers() {
  const res = await fetch('/api/users');
  return res.json();
}
export async function loadPets() {
  const res = await fetch("/api/pets");
  return res.json();
}
`,
};

const BE_FILE: RawFile = {
  repo: 'manage',
  file: 'src/main/kotlin/com/demo/UsersController.kt',
  lang: 'kotlin',
  source: `
package com.demo
import org.springframework.web.bind.annotation.*

@RestController
class UsersController {
    @GetMapping("/api/users")
    fun list(): List<String> = emptyList()

    @PostMapping("/api/pets")
    fun createPet(name: String): String = name
}
`,
};

describe('findCrossRepoEdges', () => {
  it('matches a single fetch call to its Kotlin endpoint', () => {
    const edges = findCrossRepoEdges([FE_FILE, BE_FILE]);
    const apiUsers = edges.find((e) => e.fe.path === '/api/users');
    expect(apiUsers).toBeDefined();
    expect(apiUsers!.fe.repo).toBe('manage-fe');
    expect(apiUsers!.be.repo).toBe('manage');
    expect(apiUsers!.be.method).toBe('GET');
    expect(apiUsers!.be.path).toBe('/api/users');
  });

  it('matches multiple paths across the same file pair', () => {
    const edges = findCrossRepoEdges([FE_FILE, BE_FILE]);
    expect(edges).toHaveLength(2);
    const paths = edges.map((e) => e.fe.path).sort();
    expect(paths).toEqual(['/api/pets', '/api/users']);
    const petsEdge = edges.find((e) => e.fe.path === '/api/pets')!;
    expect(petsEdge.be.method).toBe('POST');
  });

  it('returns empty when no FE call matches any BE endpoint', () => {
    const fe: RawFile = { ...FE_FILE, source: `fetch('/api/orders')` };
    const be: RawFile = { ...BE_FILE, source: `@GetMapping("/api/buildings") fun b() {}` };
    expect(findCrossRepoEdges([fe, be])).toEqual([]);
  });

  it('matches axios calls against Kotlin endpoints', () => {
    const fe: RawFile = {
      repo: 'manage-fe',
      file: 'src/api.ts',
      lang: 'ts',
      source: `
        import axios from 'axios';
        export const getUser = (id: number) => axios.get('/api/users');
        export const createPet = (name: string) => axios.post("/api/pets", { name });
      `,
    };
    const edges = findCrossRepoEdges([fe, BE_FILE]);
    const users = edges.find((e) => e.fe.path === '/api/users');
    const pets = edges.find((e) => e.fe.path === '/api/pets');
    expect(users).toBeDefined();
    expect(users!.be.method).toBe('GET');
    expect(pets).toBeDefined();
    expect(pets!.be.method).toBe('POST');
  });

  it('matches FE fetch to a nestjs TS controller', () => {
    const fe: RawFile = {
      repo: 'web',
      file: 'src/orders.ts',
      lang: 'ts',
      source: `fetch('/api/orders');`,
    };
    const be: RawFile = {
      repo: 'api',
      file: 'src/orders.controller.ts',
      lang: 'ts',
      source: `
        import { Controller, Get } from '@nestjs/common';
        @Controller()
        export class OrdersController {
          @Get('/api/orders')
          list() { return []; }
        }
      `,
    };
    const edges = findCrossRepoEdges([fe, be]);
    expect(edges).toHaveLength(1);
    expect(edges[0]!.fe.repo).toBe('web');
    expect(edges[0]!.be.repo).toBe('api');
    expect(edges[0]!.be.method).toBe('GET');
  });

  it('matches FE fetch to an express TS route', () => {
    const fe: RawFile = {
      repo: 'web', file: 'src/foo.ts', lang: 'ts',
      source: `fetch('/api/foo');`,
    };
    const be: RawFile = {
      repo: 'api', file: 'src/server.ts', lang: 'ts',
      source: `
        import express from 'express';
        const app = express();
        app.get('/api/foo', (req, res) => res.json({}));
        const router = express.Router();
        router.post("/api/bar", handler);
      `,
    };
    const edges = findCrossRepoEdges([fe, be]);
    expect(edges).toHaveLength(1);
    expect(edges[0]!.be.method).toBe('GET');
  });

  it('prefixes method paths with a class-level @RequestMapping base', () => {
    // FE uses the same `{id}` placeholder literal as the BE annotation so v1
    // (no path-parameter normalisation) still produces the edge.
    const fe: RawFile = {
      repo: 'manage-fe', file: 'src/buildings.ts', lang: 'ts',
      source: `
        fetch('/api/buildings/{id}');
        fetch('/api/buildings');
      `,
    };
    const be: RawFile = {
      repo: 'manage', file: 'BldController.kt', lang: 'kotlin',
      source: `
        @RestController
        @RequestMapping("/api/buildings")
        class BldController {
            @GetMapping("/{id}")
            fun get(@PathVariable id: Long) {}

            @PostMapping
            fun create() {}
        }
      `,
    };
    const edges = findCrossRepoEdges([fe, be]);

    // Class base + method path concat:
    const byId = edges.find((e) => e.fe.path === '/api/buildings/{id}');
    expect(byId).toBeDefined();
    expect(byId!.be.path).toBe('/api/buildings/{id}');
    expect(byId!.be.method).toBe('GET');

    // Bare `@PostMapping` expands to just the class base.
    const create = edges.find((e) => e.fe.path === '/api/buildings');
    expect(create).toBeDefined();
    expect(create!.be.path).toBe('/api/buildings');
    expect(create!.be.method).toBe('POST');

    // The class-level @RequestMapping itself should NOT have produced an
    // endpoint of its own — only the methods inside should.
    const annotations = edges.filter((e) => e.fe.path === '/api/buildings');
    expect(annotations).toHaveLength(1);
  });

  it('does not pair two FE-side files as an edge', () => {
    // Both files are FE: nothing should match (no BE endpoint defined).
    const a: RawFile = { repo: 'fe1', file: 'a.ts', lang: 'ts', source: `fetch('/x');` };
    const b: RawFile = { repo: 'fe2', file: 'b.ts', lang: 'ts', source: `fetch('/x');` };
    expect(findCrossRepoEdges([a, b])).toEqual([]);
  });

  it('ignores template literals and dynamic URLs (v1 limitation)', () => {
    const fe: RawFile = {
      repo: 'fe', file: 'src/u.ts', lang: 'ts',
      source: 'const id = 1; fetch(`/api/users/' + '${id}' + '`);',
    };
    const be: RawFile = {
      repo: 'be', file: 'src/U.kt', lang: 'kotlin',
      source: '@GetMapping("/api/users/{id}") fun f() {}',
    };
    expect(findCrossRepoEdges([fe, be])).toEqual([]);
  });
});
