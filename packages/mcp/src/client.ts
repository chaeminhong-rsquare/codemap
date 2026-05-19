export interface CodeSymbol {
  id: string;
  repo: string;
  name: string;
  kind: 'class' | 'function' | 'method' | 'interface' | 'enum';
  file: string;
  line: number;
  endLine: number;
}

export interface FocusResponse {
  query: string;
  candidates: CodeSymbol[];
}

export interface SourceResponse {
  id: string;
  file: string;
  line: number;
  endLine: number;
  source: string;
}

export class DaemonError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'DaemonError';
  }
}

export interface DaemonClient {
  focus(query: string): Promise<FocusResponse>;
  source(id: string): Promise<SourceResponse>;
}

export interface DaemonClientOptions {
  baseUrl: string;
}

async function call<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, init);
  } catch (err) {
    throw new DaemonError(`could not reach codemap daemon at ${baseUrl} (${(err as Error).message ?? err})`, err);
  }
  if (!res.ok) {
    throw new DaemonError(`${baseUrl}${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export function createDaemonClient(opts: DaemonClientOptions): DaemonClient {
  return {
    focus: (query) => call(opts.baseUrl, '/api/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    }),
    source: (id) => call(opts.baseUrl, `/api/source?id=${encodeURIComponent(id)}`),
  };
}
