// The cards in your hand.
import type { CSSProperties } from 'react';
import { nameOf } from '../../engine/state.ts';
import type { Player } from '../../engine/types.ts';
import { CardImage } from '../Card.tsx';
import { classes, useCardEvents, useTable } from './TableContext.ts';

export function Hand({ player }: { player: Player }) {
  const { phone } = useTable();
  // There's no room for the command zone on a phone, so your commander sits next to your hand.
  const commanders = phone && !player.lost ? player.command : [];
  return (
    <section className="hand" style={{ '--n': player.hand.length } as CSSProperties}>
      {commanders.map((id) => (
        <CommanderInHand key={id} id={id} tax={2 * (player.timesCast[id] ?? 0)} />
      ))}
      {player.hand.map((id) => (
        <CardInHand key={id} id={id} />
      ))}
      {!player.hand.length && <p className="dim">Your hand is empty.</p>}
    </section>
  );
}

function CommanderInHand({ id, tax }: { id: number; tax: number }) {
  const { game, highlighted, isOutlined } = useTable();
  const { onClick } = useCardEvents()(id);
  return (
    <button
      data-ids={`c${id}`}
      className={classes('hc cmdh', isOutlined(id) && 'can', highlighted.has(id) && 'hint')}
      onClick={onClick}
      aria-label={`Commander: ${nameOf(game, id)}`}
    >
      <CardImage def={game.cards[id].def} />
      <em>Commander{tax > 0 ? ` +${tax}` : ''}</em>
    </button>
  );
}

function CardInHand({ id }: { id: number }) {
  const { game, phone, effects, highlighted, isOutlined, isPlayable, hideCard } = useTable();
  const events = useCardEvents()(id);
  const arrival = effects.arrivals.get(id);
  return (
    <button
      data-ids={`c${id}`}
      style={{ '--i': arrival?.order ?? 0 } as CSSProperties}
      className={classes('hc', isOutlined(id) && 'can', highlighted.has(id) && 'hint', arrival && 'drawn')}
      draggable={!phone}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', String(id));
        hideCard();
      }}
      {...events}
      aria-label={`${nameOf(game, id)}${isPlayable(id) ? ', playable' : ''}`}
    >
      <CardImage def={game.cards[id].def} />
    </button>
  );
}
