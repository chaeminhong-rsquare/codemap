import { useEffect, useRef } from 'react';
import type { CodeSymbol, FileDiff, GraphPatch } from './api.js';

export interface PatchMessage {
  type: 'patch';
  patch: GraphPatch;
  diffs?: FileDiff[];
}

export interface FocusMessage {
  type: 'focus';
  candidates: CodeSymbol[];
}

type LiveMessage = PatchMessage | FocusMessage;

function isLiveMessage(x: unknown): x is LiveMessage {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  if (r.type === 'patch') return typeof r.patch === 'object' && r.patch !== null;
  if (r.type === 'focus') return Array.isArray(r.candidates);
  return false;
}

export interface LiveHandlers {
  onPatch: (patch: GraphPatch, diffs: FileDiff[]) => void;
  onFocus?: (candidates: CodeSymbol[]) => void;
}

export function useLivePatches(handlers: LiveHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let backoffMs = 500;

    function connect(): void {
      if (closed) return;
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      ws = new WebSocket(url);
      ws.onopen = () => { backoffMs = 500; };
      ws.onmessage = (ev) => {
        try {
          const parsed: unknown = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
          if (!isLiveMessage(parsed)) return;
          if (parsed.type === 'patch') ref.current.onPatch(parsed.patch, parsed.diffs ?? []);
          else if (parsed.type === 'focus') ref.current.onFocus?.(parsed.candidates);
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
      ws.onerror = () => { /* close handler runs */ };
    }

    connect();

    return () => {
      closed = true;
      if (ws) ws.close();
    };
  }, []);
}
