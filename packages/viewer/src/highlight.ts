import { createHighlighterCore, type HighlighterCore } from 'shiki/core';
import { createOnigurumaEngine } from 'shiki/engine/oniguruma';

export type Lang = 'typescript' | 'tsx' | 'kotlin' | 'json' | 'markdown' | 'css' | 'html' | 'yaml';

let _hl: Promise<HighlighterCore> | null = null;

function loader(): Promise<HighlighterCore> {
  if (!_hl) {
    _hl = createHighlighterCore({
      themes: [import('shiki/themes/github-light.mjs')],
      langs: [
        import('shiki/langs/typescript.mjs'),
        import('shiki/langs/tsx.mjs'),
        import('shiki/langs/kotlin.mjs'),
        import('shiki/langs/json.mjs'),
        import('shiki/langs/markdown.mjs'),
        import('shiki/langs/css.mjs'),
        import('shiki/langs/html.mjs'),
        import('shiki/langs/yaml.mjs'),
      ],
      engine: createOnigurumaEngine(import('shiki/wasm')),
    });
  }
  return _hl;
}

export function guessLang(file: string): Lang | null {
  if (file.endsWith('.tsx')) return 'tsx';
  if (file.endsWith('.ts')) return 'typescript';
  if (file.endsWith('.kt') || file.endsWith('.kts')) return 'kotlin';
  if (file.endsWith('.json')) return 'json';
  if (file.endsWith('.md') || file.endsWith('.mdx')) return 'markdown';
  if (file.endsWith('.css')) return 'css';
  if (file.endsWith('.html') || file.endsWith('.htm')) return 'html';
  if (file.endsWith('.yaml') || file.endsWith('.yml')) return 'yaml';
  return null;
}

export interface Token {
  content: string;
  color?: string;
}

export async function tokenizeLines(code: string, lang: Lang | null): Promise<Token[][] | null> {
  if (!lang) return null;
  try {
    const hl = await loader();
    const result = hl.codeToTokens(code, { lang, theme: 'github-light' });
    return result.tokens.map((line) => line.map((t) => ({ content: t.content, color: t.color })));
  } catch {
    return null;
  }
}
