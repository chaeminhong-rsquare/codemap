import { useEffect, useRef } from 'react';
import type { GraphPatch } from './api.js';

export interface LiveMessage {
  type: 'patch';
  patch: GraphPatch;
}

function isLiveMessage(x: unknown): x is LiveMessage {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  return r.type === 'patch' && typeof r.patch === 'object' && r.patch !== null;
}

export function useLivePatches(onPatch: (patch: GraphPatch) => void): void {
  const onPatchRef = useRef(onPatch);
  onPatchRef.current = onPatch;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let backoffMs = 500;

    function connect(): void {
      if (closed) return;
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      ws = new WebSocket(url);
      ws.onopen = () => {
        backoffMs = 500;
      };
      ws.onmessage = (ev) => {
        try {
          const parsed: unknown = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
          if (isLiveMessage(parsed)) onPatchRef.current(parsed.patch);
        } catch {
          // ignore malformed message
        }
      };
      ws.onclose = () => {
        if (closed) return;
        const next = Math.min(backoffMs, 10000);
        backoffMs = Math.min(backoffMs * 2, 10000);
        setTimeout(connect, next);
      };
      ws.onerror = () => {
        // close handler will run; nothing to do here.
      };
    }

    connect();

    return () => {
      closed = true;
      if (ws) ws.close();
    };
  }, []);
}
