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
