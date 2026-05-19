import Parser from 'tree-sitter';
import TS from 'tree-sitter-typescript';
import type { CodeSymbol, RepoId, SymbolKind } from '@codemap/core';

const tsParser = new Parser();
tsParser.setLanguage(TS.typescript);

const tsxParser = new Parser();
tsxParser.setLanguage(TS.tsx);

const NODE_KIND: Record<string, SymbolKind> = {
  class_declaration: 'class',
  function_declaration: 'function',
  method_definition: 'method',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
};

function symId(repo: RepoId, file: string, kind: SymbolKind, name: string, line: number): string {
  return `${repo}#${file}#${kind}#${name}@${line}`;
}

// tree-sitter's default buffer is too small for many real-world TS files.
// 32 MiB safely covers anything we expect to parse; failures fall back to [].
const PARSE_BUFFER_BYTES = 32 * 1024 * 1024;

export function indexTypeScript(repo: RepoId, file: string, source: string): CodeSymbol[] {
  if (source.length === 0) return [];
  const parser = file.endsWith('.tsx') ? tsxParser : tsParser;
  let tree: Parser.Tree;
  try {
    tree = parser.parse(source, undefined, { bufferSize: PARSE_BUFFER_BYTES });
  } catch {
    return [];
  }
  const out: CodeSymbol[] = [];

  function visit(node: Parser.SyntaxNode): void {
    const kind = NODE_KIND[node.type];
    if (kind) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const name = nameNode.text;
        const line = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        out.push({
          id: symId(repo, file, kind, name, line),
          repo, file, name, kind, line, endLine,
        });
      }
    }
    for (let i = 0; i < node.namedChildCount; i++) {
      const child = node.namedChild(i);
      if (child) visit(child);
    }
  }

  visit(tree.rootNode);
  return out;
}
