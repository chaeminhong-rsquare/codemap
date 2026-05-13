import { WebSocketServer, type WebSocket } from 'ws';
import type { Server } from 'node:http';

export interface Broadcaster {
  attachTo(server: Server, path: string): void;
  broadcast(message: unknown): void;
  close(): Promise<void>;
}

export function createBroadcaster(): Broadcaster {
  const clients = new Set<WebSocket>();
  let wss: WebSocketServer | null = null;

  function attachTo(server: Server, path: string): void {
    wss = new WebSocketServer({ server, path });
    wss.on('connection', (ws) => {
      clients.add(ws);
      ws.once('close', () => clients.delete(ws));
      ws.on('error', () => clients.delete(ws));
    });
  }

  function broadcast(message: unknown): void {
    const data = JSON.stringify(message);
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(data);
        } catch {
          clients.delete(ws);
        }
      }
    }
  }

  async function close(): Promise<void> {
    for (const ws of clients) {
      try { ws.close(); } catch { /* ignore */ }
    }
    clients.clear();
    if (wss) {
      await new Promise<void>((resolve) => wss!.close(() => resolve()));
      wss = null;
    }
  }

  return { attachTo, broadcast, close };
}
