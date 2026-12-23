// A card as phones show it: its name in letters you can read, its art, and what it is.
// The full card is one tap away.
import { useState } from 'react';
import { getDef } from '../../engine/cards.ts';
import type { Face } from '../../engine/types.ts';
import { Pips, usePictureOf } from '../Card.tsx';

/** "Kang, Temporal Tyrant" is plenty as "Kang". */
const shortName = ({ name }: Face) => name.split(',')[0];

function kindOf({ types, powerToughness }: Face): string {
  const kind = types.at(-1) ?? '';
  return powerToughness ? `${kind} ${powerToughness}` : kind;
}

interface TileProps {
  def: string;
  face?: number;
  /** In your hand it also shows the cost and the kind of card. */
  inHand?: boolean;
}

export function Tile({ def, face: faceIndex = 0, inHand }: TileProps) {
  const card = getDef(def);
  const face = card.faces[faceIndex] ?? card.faces[0];
  const url = usePictureOf(card, faceIndex);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className="tile" data-colors={face.colors.join('') || 'C'}>
      <span className="tname">
        <b>{shortName(face)}</b>
        {inHand && face.cost.length > 0 && <Pips cost={face.cost} />}
      </span>
      <span className="tpic">
        {url && failedUrl !== url && (
          <img src={url} alt="" draggable={false} onError={() => setFailedUrl(url)} />
        )}
      </span>
      {inHand && <small>{kindOf(face)}</small>}
    </span>
  );
}
