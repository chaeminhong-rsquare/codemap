import { describe, it, expect, vi, afterEach } from 'vitest';
import { createClient } from '../client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init))));
}

describe('createClient', () => {
  it('GETs /healthz and parses ok response', async () => {
    mockFetch((url) => {
      expect(url).toBe('http://127.0.0.1:7878/healthz');
      return new Response(JSON.stringify({ status: 'ok', workspace: 'demo', uptimeMs: 1, repos: ['r'] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    const c = createClient({ baseUrl: 'http://127.0.0.1:7878' });
    const h = await c.health();
    expect(h.status).toBe('ok');
    expect(h.repos).toEqual(['r']);
  });

  it('GETs /api/symbols?repo=NAME', async () => {
    mockFetch((url) => {
      expect(url).toBe('http://127.0.0.1:7878/api/symbols?repo=manage');
      return new Response(JSON.stringify({ repo: 'manage', symbols: [] }), { status: 200 });
    });
    const c = createClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.symbols('manage');
    expect(r.repo).toBe('manage');
  });

  it('POSTs /api/focus with json body', async () => {
    let captured: { url: string; init?: RequestInit } | null = null;
    mockFetch((url, init) => {
      captured = { url, init };
      return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    });
    const c = createClient({ baseUrl: 'http://127.0.0.1:7878' });
    const r = await c.focus('User');
    expect(r.candidates).toEqual([]);
    expect(captured!.url).toBe('http://127.0.0.1:7878/api/focus');
    expect(captured!.init?.method).toBe('POST');
    expect(JSON.parse(String(captured!.init?.body))).toEqual({ query: 'User' });
    expect(String(captured!.init?.headers && (captured!.init.headers as Record<string,string>)['content-type'])).toContain('json');
  });

  it('throws ClientError when daemon is unreachable', async () => {
    mockFetch(() => { throw new TypeError('fetch failed'); });
    const c = createClient({ baseUrl: 'http://127.0.0.1:9999' });
    await expect(c.health()).rejects.toThrow(/codemap daemon/);
  });
});
