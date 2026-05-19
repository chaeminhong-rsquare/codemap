import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import WebSocket from 'ws';
import { createBroadcaster } from '../ws.js';

async function startHttp(): Promise<{ server: Server; port: number }> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (typeof addr !== 'object' || addr === null) throw new Error('no address');
  return { server, port: addr.port };
}

describe('createBroadcaster', () => {
  let cleanup: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const fn of cleanup) await fn();
    cleanup = [];
  });

  it('broadcasts a message to a connected client', async () => {
    const { server, port } = await startHttp();
    const bcast = createBroadcaster();
    bcast.attachTo(server, '/ws');
    cleanup.push(() => new Promise<void>((r) => server.close(() => r())));
    cleanup.push(() => bcast.close());

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    const received = new Promise<unknown>((resolve) => {
      ws.once('message', (data) => resolve(JSON.parse(data.toString())));
    });

    bcast.broadcast({ type: 'patch', payload: { hello: 'world' } });
    const msg = await received;
    expect(msg).toEqual({ type: 'patch', payload: { hello: 'world' } });
    ws.close();
  });

  it('drops disconnected clients silently', async () => {
    const { server, port } = await startHttp();
    const bcast = createBroadcaster();
    bcast.attachTo(server, '/ws');
    cleanup.push(() => new Promise<void>((r) => server.close(() => r())));
    cleanup.push(() => bcast.close());

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    ws.close();
    await new Promise<void>((resolve) => ws.once('close', () => resolve()));

    // After close, broadcast must not throw.
    expect(() => bcast.broadcast({ type: 'patch', payload: {} })).not.toThrow();
  });
});
