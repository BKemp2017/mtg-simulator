// Card pictures and mana symbols.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getDef } from '../engine/cards.ts';
import type { CardDef, Face } from '../engine/types.ts';
import { imageUrl, onTokenImages, tokenImageCount, wantTokenImage } from './images.ts';

const COLORLESS = '#c3bfb8';
const PIP_COLORS: Record<string, string> = {
  W: '#f3ecd2',
  U: '#7db7e8',
  B: '#a99bb0',
  R: '#ee8467',
  G: '#79b98a',
  C: COLORLESS,
};

/** Mana symbols, such as {2}{R}. */
export function Pips({ cost }: { cost: string[] }) {
  const symbols = cost.length === 1 ? cost : cost.filter((symbol) => symbol !== '0');
  return (
    <span className="pips">
      {symbols.map((symbol, i) => (
        <i key={i} style={{ background: PIP_COLORS[symbol.split('/')[0]] ?? COLORLESS }}>
          {symbol}
        </i>
      ))}
    </span>
  );
}

/** The card as plain text, for when there's no image yet. */
function TextCard({ face }: { face: Face }) {
  const { colors } = face;
  const style = { '--c': PIP_COLORS[colors[0] ?? 'C'], '--c2': PIP_COLORS[colors.at(-1) ?? 'C'] };
  return (
    <span className="proxy" style={style as React.CSSProperties}>
      <span className="ph">
        <b>{face.name}</b>
        <Pips cost={face.cost} />
      </span>
      <span className="pt">{face.typeLine}</span>
      <span className="px">{face.text}</span>
      {face.powerToughness && <span className="pp">{face.powerToughness}</span>}
    </span>
  );
}

/** Where to find a picture of this side of the card. It changes once a token's picture turns up. */
export function usePictureOf(card: CardDef, face: number, size?: 'normal' | 'large') {
  useSyncExternalStore(onTokenImages, tokenImageCount);
  useEffect(() => void wantTokenImage(card.id), [card.id]);
  return imageUrl(card, face, size);
}

interface CardImageProps {
  def: string | CardDef;
  face?: number;
  size?: 'normal' | 'large';
}

/** A real card scan. Until it loads, or when offline, the same information is drawn as plain text. */
export function CardImage({ def, face: faceIndex = 0, size = 'normal' }: CardImageProps) {
  const card = typeof def === 'string' ? getDef(def) : def;
  const face = card.faces[faceIndex] ?? card.faces[0];
  const url = usePictureOf(card, faceIndex, size);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const isLoaded = url !== null && loadedUrl === url;
  return (
    <span className="ci" data-colors={face.colors.join('') || 'C'}>
      {!isLoaded && <TextCard face={face} />}
      {url && failedUrl !== url && (
        <img
          src={url}
          alt={face.name}
          draggable={false}
          onLoad={() => setLoadedUrl(url)}
          onError={() => setFailedUrl(url)}
          style={{ opacity: isLoaded ? 1 : 0 }}
        />
      )}
    </span>
  );
}
