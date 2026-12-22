import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CardDef } from '../engine/types.ts';
import { getDef } from '../engine/cards.ts';
import { imageUrl, onTokens, tokenCount, wantToken } from './data.ts';

const PIP: Record<string, string> = {
  W: '#f3ecd2',
  U: '#7db7e8',
  B: '#a99bb0',
  R: '#ee8467',
  G: '#79b98a',
  C: '#c3bfb8',
};
export function Pips({ cost }: { cost: string[] }) {
  return (
    <span className="pips">
      {cost
        .filter((s) => s !== '0' || cost.length === 1)
        .map((s, i) => (
          <i key={i} style={{ background: PIP[s.split('/')[0]] ?? '#c3bfb8' }}>
            {s}
          </i>
        ))}
    </span>
  );
}

/** A real card scan. Until it loads, or when offline, the same information is drawn as plain text. */
export function CardImage({
  def,
  face = 0,
  size = 'normal',
}: {
  def: string | CardDef;
  face?: number;
  size?: 'normal' | 'large';
}) {
  const d = typeof def === 'string' ? getDef(def) : def;
  useSyncExternalStore(onTokens, tokenCount);
  useEffect(() => {
    if (d.id.startsWith('tok:')) wantToken(d.id);
  }, [d.id]);
  const url = imageUrl(d, face, size);
  const [bad, setBad] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const f = d.faces[face] ?? d.faces[0];
  return (
    <span className="ci" data-colors={f.colors.join('') || 'C'}>
      {(!url || ok !== url) && (
        <span
          className="proxy"
          style={
            { '--c': PIP[f.colors[0] ?? 'C'], '--c2': PIP[f.colors.at(-1) ?? 'C'] } as React.CSSProperties
          }
        >
          <span className="ph">
            <b>{f.name}</b>
            <Pips cost={f.cost} />
          </span>
          <span className="pt">{f.typeLine}</span>
          <span className="px">{f.text}</span>
          {f.ptText && <span className="pp">{f.ptText}</span>}
        </span>
      )}
      {url && bad !== url && (
        <img
          src={url}
          alt={f.name}
          draggable={false}
          onLoad={() => setOk(url)}
          onError={() => setBad(url)}
          style={{ opacity: ok === url ? 1 : 0 }}
        />
      )}
    </span>
  );
}
