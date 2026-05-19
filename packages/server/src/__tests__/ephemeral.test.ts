import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { EphemeralRegistry } from '../ephemeral.js';

async function setupTsRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-eph-ts-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');
  await writeFile(join(root, 'src', 'b.tsx'), 'export const b = 2;');
  return root;
}

async function setupKotlinRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'codemap-eph-kt-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src', 'Foo.kt'), 'fun foo() {}');
  await writeFile(join(root, 'src', 'Bar.kt'), 'fun bar() {}');
  return root;
}

describe('EphemeralRegistry', () => {
  it('attaches a TS path and returns a stable repo entry', async () => {
    const reg = new EphemeralRegistry();
    const path = await setupTsRepo();
    const entry = await reg.attach(path);
    expect(entry.path).toBe(path);
    expect(entry.lang).toBe('ts');
    expect(entry.name).toContain(basename(path));
  });

  it('detects Kotlin when .kt files dominate', async () => {
    const reg = new EphemeralRegistry();
    const path = await setupKotlinRepo();
    const entry = await reg.attach(path);
    expect(entry.lang).toBe('kotlin');
  });

  it('is idempotent: attaching the same path twice returns the same name', async () => {
    const reg = new EphemeralRegistry();
    const path = await setupTsRepo();
    const a = await reg.attach(path);
    const b = await reg.attach(path);
    expect(a.name).toBe(b.name);
    expect(reg.size()).toBe(1);
  });

  it('concurrent attaches of the same path resolve to a single entry', async () => {
    // Regression: callers like the viewer fire tree/symbols/crossRepo in
    // parallel — without an in-flight dedupe, the await inside attach() lets
    // two parallel calls both pass the "not registered yet" check and end
    // up with two different names for the same path.
    const reg = new EphemeralRegistry();
    const path = await setupTsRepo();
    const results = await Promise.all([
      reg.attach(path),
      reg.attach(path),
      reg.attach(path),
    ]);
    expect(new Set(results.map((r) => r.name)).size).toBe(1);
    expect(reg.size()).toBe(1);
  });

  it('disambiguates two different paths with the same basename', async () => {
    const reg = new EphemeralRegistry();
    const parent1 = await mkdtemp(join(tmpdir(), 'codemap-eph-p1-'));
    const parent2 = await mkdtemp(join(tmpdir(), 'codemap-eph-p2-'));
    const r1 = join(parent1, 'app');
    const r2 = join(parent2, 'app');
    await mkdir(join(r1, 'src'), { recursive: true });
    await mkdir(join(r2, 'src'), { recursive: true });
    await writeFile(join(r1, 'src', 'a.ts'), '1');
    await writeFile(join(r2, 'src', 'a.ts'), '2');
    const a = await reg.attach(r1);
    const b = await reg.attach(r2);
    expect(a.name).not.toBe(b.name);
    expect(a.name).toContain('app');
    expect(b.name).toContain('app');
  });

  it('falls back to TS for an empty directory', async () => {
    const reg = new EphemeralRegistry();
    const root = await mkdtemp(join(tmpdir(), 'codemap-eph-empty-'));
    const entry = await reg.attach(root);
    expect(entry.lang).toBe('ts');
  });
});
