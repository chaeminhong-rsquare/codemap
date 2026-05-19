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

// `fetch('LITERAL')` — string literal only; template literals stay out of v1.
const FETCH_RE = /\bfetch\s*\(\s*(['"])([^'"`\n]+)\1/g;

// `axios.get('LITERAL')` / `axios.post("LITERAL", body)` — the URL is the
// first positional argument; subsequent args are ignored.
const AXIOS_RE = /\baxios\s*\.\s*(get|post|put|delete|patch|request|head|options)\s*\(\s*(['"])([^'"`\n]+)\2/gi;

// Spring/Kotlin annotations on a method. The argument is optional — a bare
// `@PostMapping` is valid (inherits the class-level @RequestMapping path).
// When present, only literal string arguments are captured. The optional
// path is in group 3; `null` when the annotation has no argument.
const MAPPING_RE = /@(Get|Post|Put|Delete|Patch|Request)Mapping(?:\s*\(\s*(?:(['"])([^'"`\n]+)\2)?[^)]*\))?/g;

// NestJS controller method decorators: `@Get('/path')`, `@Post("/path")`.
const NEST_RE = /@(Get|Post|Put|Delete|Patch|Options|Head|All)\s*\(\s*(['"])([^'"`\n]+)\2/g;

// Express-style routes: `app.get('/path', ...)`, `router.post("/path", ...)`.
// Match against any identifier-looking receiver to cover renamed instances
// (`api.get(...)`, `v1.post(...)`); a follow-up `(` keeps it from matching
// bare property reads.
const EXPRESS_RE = /\b([A-Za-z_$][\w$]*)\.(get|post|put|delete|patch|all|options|head)\s*\(\s*(['"])([^'"`\n]+)\3/g;
const EXPRESS_RECEIVER_DENY = new Set(['axios', 'fetch']);

const ANNOTATION_TO_METHOD: Record<string, string> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Delete: 'DELETE',
  Patch: 'PATCH',
  Request: 'ANY',
  Options: 'OPTIONS',
  Head: 'HEAD',
  All: 'ANY',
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

  AXIOS_RE.lastIndex = 0;
  while ((m = AXIOS_RE.exec(file.source)) !== null) {
    out.push({ repo: file.repo, file: file.file, line: lineOf(file.source, m.index), path: m[3]! });
  }

  return out;
}

/**
 * Detect a class-level `@RequestMapping("base")` prefix. Pattern: an
 * `@RequestMapping` annotation immediately followed (across a handful of
 * annotation lines) by a `class X` declaration. Only the first such
 * annotation per file is recognised — Spring controllers typically ship one
 * class per file, and a heavier scan would need a real parser.
 *
 * Returns the base path and the source index where the class-level
 * annotation starts (so the caller can skip emitting it as its own
 * endpoint).
 */
// Char budget between the class-level @RequestMapping and `class X` — wide
// enough for stacked annotations (@RestController, @Validated, KDoc) but
// short enough not to bind across an unrelated later class.
const CLASS_BASE_GAP = 400;
const CLASS_BASE_RE = new RegExp(
  `@RequestMapping\\s*\\(\\s*(['"])([^'"\`\\n]+)\\1\\s*\\)[\\s\\S]{0,${CLASS_BASE_GAP}}?\\bclass\\s+\\w+`,
);

function detectKotlinClassBase(source: string): { base: string; start: number } | null {
  const m = CLASS_BASE_RE.exec(source);
  if (!m) return null;
  return { base: m[2]!, start: m.index };
}

function joinRoutePath(base: string | null, path: string | null): string {
  const p = path && path.length > 0 ? (path.startsWith('/') ? path : '/' + path) : '';
  if (!base) return p || '/';
  const b = base.endsWith('/') ? base.slice(0, -1) : base;
  return b + p;
}

function collectBeEndpoints(file: RawFile): BeEndpoint[] {
  const out: BeEndpoint[] = [];
  let m: RegExpExecArray | null;

  if (file.lang === 'kotlin') {
    const classBase = detectKotlinClassBase(file.source);
    MAPPING_RE.lastIndex = 0;
    while ((m = MAPPING_RE.exec(file.source)) !== null) {
      // The class-level @RequestMapping is the prefix, not its own endpoint.
      if (classBase && m.index === classBase.start) continue;
      const annotation = m[1]!;
      const rawPath = m[3] ?? null;
      out.push({
        repo: file.repo,
        file: file.file,
        line: lineOf(file.source, m.index),
        path: joinRoutePath(classBase?.base ?? null, rawPath),
        method: ANNOTATION_TO_METHOD[annotation] ?? 'ANY',
      });
    }
    return out;
  }

  if (file.lang === 'ts') {
    NEST_RE.lastIndex = 0;
    while ((m = NEST_RE.exec(file.source)) !== null) {
      out.push({
        repo: file.repo,
        file: file.file,
        line: lineOf(file.source, m.index),
        path: m[3]!,
        method: ANNOTATION_TO_METHOD[m[1]!] ?? 'ANY',
      });
    }

    EXPRESS_RE.lastIndex = 0;
    while ((m = EXPRESS_RE.exec(file.source)) !== null) {
      const receiver = m[1]!.toLowerCase();
      if (EXPRESS_RECEIVER_DENY.has(receiver)) continue;
      const verb = m[2]!.toLowerCase();
      out.push({
        repo: file.repo,
        file: file.file,
        line: lineOf(file.source, m.index),
        path: m[4]!,
        method: verb.toUpperCase(),
      });
    }
    return out;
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
      // Don't link a file to itself: an FE call and a BE route on the same
      // file/repo would just be local routing, not a cross-repo edge.
      if (be.repo === call.repo && be.file === call.file) continue;
      edges.push({
        fe: { repo: call.repo, file: call.file, line: call.line, path: call.path },
        be: { repo: be.repo, file: be.file, line: be.line, path: be.path, method: be.method },
      });
    }
  }
  return edges;
}
