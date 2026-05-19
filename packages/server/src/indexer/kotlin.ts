import Parser from 'tree-sitter';
import Kotlin from 'tree-sitter-kotlin';
import type { CodeSymbol, RepoId, SymbolKind } from '@codemap/core';

const parser = new Parser();
parser.setLanguage(Kotlin);

// tree-sitter-kotlin emits the following node types we care about:
//   class_declaration         -> class
//   function_declaration      -> function (top-level) OR method (inside class_body)
//   object_declaration        -> class (object singletons; treat as class for v1)
//
// AST shape notes (verified against tree-sitter-kotlin@0.3.8):
//   - childForFieldName('name') returns undefined for this grammar version.
//   - class_declaration: name is the first namedChild of type `type_identifier`
//   - function_declaration: name is the first namedChild of type `simple_identifier`
const PARSE_BUFFER_BYTES = 32 * 1024 * 1024;

function symId(repo: RepoId, file: string, kind: SymbolKind, name: string, line: number): string {
  return `${repo}#${file}#${kind}#${name}@${line}`;
}

function isInsideClassBody(node: Parser.SyntaxNode): boolean {
  let p: Parser.SyntaxNode | null = node.parent;
  while (p) {
    if (p.type === 'class_body') return true;
    p = p.parent;
  }
  return false;
}

export function indexKotlin(repo: RepoId, file: string, source: string): CodeSymbol[] {
  if (source.length === 0) return [];
  let tree: Parser.Tree;
  try {
    tree = parser.parse(source, undefined, { bufferSize: PARSE_BUFFER_BYTES });
  } catch {
    return [];
  }
  const out: CodeSymbol[] = [];

  function visit(node: Parser.SyntaxNode): void {
    let kind: SymbolKind | undefined;
    if (node.type === 'class_declaration' || node.type === 'object_declaration') kind = 'class';
    else if (node.type === 'function_declaration') {
      kind = isInsideClassBody(node) ? 'method' : 'function';
    }
    if (kind) {
      // childForFieldName('name') is not available in tree-sitter-kotlin@0.3.x.
      // Scan namedChildren for the name identifier instead:
      //   class_declaration / object_declaration -> type_identifier
      //   function_declaration                   -> simple_identifier
      const nameNode =
        node.childForFieldName('name') ??
        node.namedChildren.find(
          (c) => c.type === 'type_identifier' || c.type === 'simple_identifier' || c.type === 'identifier',
        );
      if (nameNode) {
        const name = nameNode.text;
        const line = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        out.push({ id: symId(repo, file, kind, name, line), repo, file, name, kind, line, endLine });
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
