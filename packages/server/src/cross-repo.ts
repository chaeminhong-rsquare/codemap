import type { CrossRepoEdge } from '@codemap/core';

export interface RawFile {
  repo: string;
  file: string;
  lang: 'ts' | 'kotlin';
  source: string;
}

interface FeCall {
  repo: string;
  file: string;
  line: number;
  path: string;
}

interface BeEndpoint {
  repo: string;
  file: string;
  line: number;
  path: string;
  method: string;
}

// Only match `fetch('LITERAL')` or `fetch("LITERAL")` — skip template literals + variables.
const FETCH_RE = /\bfetch\s*\(\s*(['"])([^'"`\n]+)\1/g;
const MAPPING_RE = /@(Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*(['"])([^'"`\n]+)\2/g;
const ANNOTATION_TO_METHOD: Record<string, string> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Delete: 'DELETE',
  Patch: 'PATCH',
  Request: 'ANY',
};

function lineOf(source: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < source.length; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

function collectFeCalls(file: RawFile): FeCall[] {
  if (file.lang !== 'ts') return [];
  const out: FeCall[] = [];
  FETCH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FETCH_RE.exec(file.source)) !== null) {
    out.push({ repo: file.repo, file: file.file, line: lineOf(file.source, m.index), path: m[2]! });
  }
  return out;
}

function collectBeEndpoints(file: RawFile): BeEndpoint[] {
  if (file.lang !== 'kotlin') return [];
  const out: BeEndpoint[] = [];
  MAPPING_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MAPPING_RE.exec(file.source)) !== null) {
    const annotation = m[1]!;
    const path = m[3]!;
    out.push({
      repo: file.repo, file: file.file,
      line: lineOf(file.source, m.index),
      path,
      method: ANNOTATION_TO_METHOD[annotation] ?? 'ANY',
    });
  }
  return out;
}

export function findCrossRepoEdges(files: readonly RawFile[]): CrossRepoEdge[] {
  const feCalls: FeCall[] = [];
  const beEndpoints: BeEndpoint[] = [];
  for (const f of files) {
    feCalls.push(...collectFeCalls(f));
    beEndpoints.push(...collectBeEndpoints(f));
  }
  const byPath = new Map<string, BeEndpoint[]>();
  for (const e of beEndpoints) {
    const list = byPath.get(e.path);
    if (list) list.push(e);
    else byPath.set(e.path, [e]);
  }
  const edges: CrossRepoEdge[] = [];
  for (const call of feCalls) {
    const matches = byPath.get(call.path);
    if (!matches) continue;
    for (const be of matches) {
      edges.push({
        fe: { repo: call.repo, file: call.file, line: call.line, path: call.path },
        be: { repo: be.repo, file: be.file, line: be.line, path: be.path, method: be.method },
      });
    }
  }
  return edges;
}
