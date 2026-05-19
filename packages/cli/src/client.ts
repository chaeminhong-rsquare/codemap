export interface CodeSymbol {
  id: string;
  repo: string;
  name: string;
  kind: 'class' | 'function' | 'method' | 'interface' | 'enum';
  file: string;
  line: number;
  endLine: number;
}

export interface FileNode {
  repo: string;
  path: string;
  symbols: string[];
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  workspace: string;
  uptimeMs: number;
  repos: string[];
}

export interface TreeResponse {
  repo: string;
  files: FileNode[];
}

export interface SymbolsResponse {
  repo: string;
  symbols: CodeSymbol[];
}

export interface FocusResponse {
  query: string;
  candidates: CodeSymbol[];
}

export class ClientError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'ClientError';
  }
}

export interface Client {
  health(): Promise<HealthResponse>;
  tree(repo: string): Promise<TreeResponse>;
  symbols(repo: string): Promise<SymbolsResponse>;
  focus(query: string): Promise<FocusResponse>;
}

export interface ClientOptions {
  baseUrl: string;
}

async function getJson<T>(baseUrl: string, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`);
  } catch (err) {
    throw new ClientError(`could not reach codemap daemon at ${baseUrl} (${(err as Error).message ?? err})`, err);
  }
  if (!res.ok) {
    throw new ClientError(`${baseUrl}${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function postJson<T>(baseUrl: string, path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new ClientError(`could not reach codemap daemon at ${baseUrl} (${(err as Error).message ?? err})`, err);
  }
  if (!res.ok) {
    throw new ClientError(`${baseUrl}${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export function createClient(opts: ClientOptions): Client {
  return {
    health: () => getJson(opts.baseUrl, '/healthz'),
    tree: (repo) => getJson(opts.baseUrl, `/api/tree?repo=${encodeURIComponent(repo)}`),
    symbols: (repo) => getJson(opts.baseUrl, `/api/symbols?repo=${encodeURIComponent(repo)}`),
    focus: (query) => postJson(opts.baseUrl, '/api/focus', { query }),
  };
}
