// The cards in your hand.
import type { CSSProperties } from 'react';
import { usableElsewhere } from '../../engine/game.ts';
import { nameOf } from '../../engine/state.ts';
import type { Player } from '../../engine/types.ts';
import { CardImage } from '../Card.tsx';
import { Tile } from './Tile.tsx';
import { classes, useCardEvents, useTable } from './TableContext.ts';

export function Hand({ player }: { player: Player }) {
  const { game, phone } = useTable();
  const waiting = player.exile.filter((id) => game.cards[id].suspended);
  const elsewhere = player.lost ? [] : [...new Set([...usableElsewhere(game, player.id), ...waiting])];
  // There's no room for the command zone on a phone, so your commander sits next to your hand.
  const commanders = phone && !player.lost ? player.command : [];
  return (
    <section className="hand" style={{ '--n': player.hand.length + elsewhere.length } as CSSProperties}>
      {commanders.map((id) => (
        <CommanderInHand key={id} id={id} tax={2 * (player.timesCast[id] ?? 0)} />
      ))}
      {player.hand.map((id) => (
        <CardInHand key={id} id={id} />
      ))}
      {elsewhere.map((id) => (
        <CardElsewhere key={id} id={id} />
      ))}
      {!player.hand.length && !elsewhere.length && <p className="dim">Your hand is empty.</p>}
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
      <Tile def={game.cards[id].def} inHand />
      {tax > 0 && <em>Costs {tax} more</em>}
    </button>
  );
}

/** A card in your graveyard or in exile that you're allowed to use. It sits next to your hand. */
function CardElsewhere({ id }: { id: number }) {
  const { game, phone, highlighted, isOutlined } = useTable();
  const events = useCardEvents()(id);
  const { zone, suspended, counters } = game.cards[id];
  const where = suspended ? `Time ${counters.time}` : zone === 'exile' ? 'Exile' : 'Graveyard';
  return (
    <button
      data-ids={`c${id}`}
      className={classes('hc elsewhere', isOutlined(id) && 'can', highlighted.has(id) && 'hint')}
      {...events}
      aria-label={`${where}: ${nameOf(game, id)}`}
    >
      {phone ? <Tile def={game.cards[id].def} inHand /> : <CardImage def={game.cards[id].def} />}
      <em>{where}</em>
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
      {phone ? <Tile def={game.cards[id].def} inHand /> : <CardImage def={game.cards[id].def} />}
    </button>
  );
}
