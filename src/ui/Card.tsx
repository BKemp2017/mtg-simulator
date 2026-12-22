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
  const definition = typeof def === 'string' ? getDef(def) : def;
  useSyncExternalStore(onTokens, tokenCount);
  useEffect(() => {
    if (definition.id.startsWith('tok:')) wantToken(definition.id);
  }, [definition.id]);
  const url = imageUrl(definition, face, size);
  const [bad, setBad] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const cardFace = definition.faces[face] ?? definition.faces[0];
  return (
    <span className="ci" data-colors={cardFace.colors.join('') || 'C'}>
      {(!url || ok !== url) && (
        <span
          className="proxy"
          style={
            {
              '--c': PIP[cardFace.colors[0] ?? 'C'],
              '--c2': PIP[cardFace.colors.at(-1) ?? 'C'],
            } as React.CSSProperties
          }
        >
          <span className="ph">
            <b>{cardFace.name}</b>
            <Pips cost={cardFace.cost} />
          </span>
          <span className="pt">{cardFace.typeLine}</span>
          <span className="px">{cardFace.text}</span>
          {cardFace.powerToughness && <span className="pp">{cardFace.powerToughness}</span>}
        </span>
      )}
      {url && bad !== url && (
        <img
          src={url}
          alt={cardFace.name}
          draggable={false}
          onLoad={() => setOk(url)}
          onError={() => setBad(url)}
          style={{ opacity: ok === url ? 1 : 0 }}
        />
      )}
    </span>
  );
}
