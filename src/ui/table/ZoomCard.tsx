// The big version of a card, with its current stats and what its keywords mean.
import { getDef } from '../../engine/cards.ts';
import { isType, statsOf } from '../../engine/state.ts';
import { keywordsIn } from '../../engine/teach.ts';
import type { Face } from '../../engine/types.ts';
import { CardImage } from '../Card.tsx';
import { useTable } from './TableContext.ts';

export interface Zoom {
  card: number;
  side: 'left' | 'right';
}

const MOST_KEYWORDS = 5;

export function ZoomCard({ zoom, close }: { zoom: Zoom; close?: () => void }) {
  const { game } = useTable();
  const card = game.cards[zoom.card];
  const definition = getDef(card.def);
  const face = definition.faces[card.face] ?? definition.faces[0];
  const isCreatureInPlay = card.zone === 'battlefield' && isType(card, 'Creature');
  const stats = isCreatureInPlay ? statsOf(game, card) : null;

  const printed = keywordsIn(face.text).map(([keyword]) => keyword);
  const keywords = new Set([...printed, ...(stats?.keywords ?? [])]);
  const help = [...keywords].flatMap((keyword) => keywordsIn(keyword).slice(0, 1));
  const partlyByHand = needsHelp(face);
  return (
    <div className={`zoom ${zoom.side === 'left' ? 'l' : 'r'}`} onClick={close}>
      <CardImage def={definition} face={card.face} size="large" />
      {(stats || help.length > 0 || partlyByHand) && (
        <div className="zinfo">
          {stats && (
            <p>
              <b>
                Now {stats.power}/{stats.toughness}
              </b>
              {card.damage ? `, ${card.damage} damage this turn` : ''}
            </p>
          )}
          {help.slice(0, MOST_KEYWORDS).map(([keyword, meaning]) => (
            <p key={keyword}>
              <b>{keyword[0].toUpperCase() + keyword.slice(1)}:</b> {meaning}
            </p>
          ))}
          {partlyByHand && <p className="dim">Part of this card is applied by hand.</p>}
        </div>
      )}
    </div>
  );
}

/** Does this side have any text the game can't do by itself? */
const needsHelp = ({ script }: Face) =>
  script.unread.length > 0 || JSON.stringify(script).includes('"op":"manual"');
