import { describe, it, expect, vi, afterEach } from 'vitest';
import { createDaemonClient } from '../client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init))));
}

describe('createDaemonClient', () => {
  it('POSTs /api/focus with json body and returns candidates', async () => {
    let captured: { url: string; init?: RequestInit } | null = null;
    mockFetch((url, init) => {
      captured = { url, init };
      return new Response(JSON.stringify({ query: 'User', candidates: [{ id: 'a', repo: 'r', name: 'User', kind: 'class', file: 'src/u.ts', line: 1, endLine: 5 }] }));
    });
    const c = createDaemonClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.focus('User');
    expect(r.candidates).toHaveLength(1);
    expect(captured!.url).toBe('http://127.0.0.1:7878/api/focus');
    expect(captured!.init?.method).toBe('POST');
    expect(JSON.parse(String(captured!.init?.body))).toEqual({ query: 'User' });
  });

  it('GETs /api/source?id=ID and returns source slice', async () => {
    mockFetch((url) => {
      expect(url).toBe('http://127.0.0.1:7878/api/source?id=abc');
      return new Response(JSON.stringify({ id: 'abc', file: 'src/u.ts', line: 1, endLine: 3, source: 'class X {}' }));
    });
    const c = createDaemonClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.source('abc');
    expect(r.source).toBe('class X {}');
  });

  it('throws DaemonError when daemon unreachable', async () => {
    mockFetch(() => { throw new TypeError('fetch failed'); });
    const c = createDaemonClient({ baseUrl: 'http://127.0.0.1:9999' });
    await expect(c.focus('x')).rejects.toThrow(/codemap daemon/);
  });
});
