import { useEffect, useRef, useState } from 'react';
import { guessLang, tokenizeLines, type Token } from '../highlight.js';

interface Props {
  source: string;
  file: string;
  /** 1-based highlight range (selected symbol). */
  hiStart?: number;
  hiEnd?: number;
}

export function SourceView({ source, file, hiStart, hiEnd }: Props) {
  const lang = guessLang(file);
  const [tokens, setTokens] = useState<Token[][] | null>(null);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    if (!lang) {
      setTokens(null);
      return;
    }
    tokenizeLines(source, lang).then((r) => { if (!cancelled) setTokens(r); });
    return () => { cancelled = true; };
  }, [source, lang]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [hiStart, tokens]);

  const lines = source.split('\n');
  return (
    <div className="source-view">
      {lines.map((raw, i) => {
        const no = i + 1;
        const hot = hiStart !== undefined && hiEnd !== undefined && no >= hiStart && no <= hiEnd;
        const tok = tokens?.[i];
        return (
          <div
            className={`sv-line${hot ? ' hot' : ''}`}
            key={i}
            ref={hot && no === hiStart ? activeRef : undefined}
          >
            <span className="sv-no">{no}</span>
            <span className="sv-code">
              {tok
                ? tok.map((t, ti) => (
                    <span key={ti} style={t.color ? { color: t.color } : undefined}>{t.content}</span>
                  ))
                : raw}
            </span>
          </div>
        );
      })}
    </div>
  );
}
