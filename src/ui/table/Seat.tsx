// One player's part of the table: their life and zones on the left, their cards on the right.
import type { CSSProperties, DragEvent, ReactNode } from 'react';
import { useState } from 'react';
import { manaAvailable } from '../../engine/mana.ts';
import { isType, nameOf, permanents } from '../../engine/state.ts';
import type { Card, Player } from '../../engine/types.ts';
import { CardImage, Pips } from '../Card.tsx';
import { CardRow } from './CardRow.tsx';
import { classes, useCardEvents, useTable } from './TableContext.ts';
import { artifactToken } from './tokens.ts';
import { ME } from './useGame.ts';

const MAT_COLORS: Record<string, string> = {
  W: '#8d8462',
  U: '#2f5d83',
  B: '#4b3f55',
  R: '#8a3b2c',
  G: '#2f6446',
};

/** The play mat takes its colors from the commander. */
function matFor({ identity, seat }: Player): string {
  let colors = identity.map((color) => MAT_COLORS[color]);
  if (!colors.length) colors = seat === 'horde' ? ['#45503a', '#3d3346'] : ['#44474a'];
  if (colors.length === 1) colors = [colors[0], colors[0]];
  return `linear-gradient(100deg, ${colors.join(', ')})`;
}

/** How much of the back row a group needs, by how many different piles it holds. */
const shareOfRow = (cards: Card[]) =>
  Math.max(2, new Set(cards.map((card) => `${card.def}${card.tapped}`)).size);

/** Creatures and planeswalkers up front, lands at the back left, everything else at the back right. */
function sortIntoRows(cards: Card[]) {
  const front = cards.filter((card) => isType(card, 'Creature') || isType(card, 'Planeswalker'));
  const back = cards.filter((card) => !front.includes(card));
  return {
    front,
    lands: back.filter((card) => isType(card, 'Land')),
    others: back.filter((card) => !isType(card, 'Land')),
  };
}

export function Seat({ player }: { player: Player }) {
  const { game, phone, isOption } = useTable();
  const isMe = player.id === ME;
  const { front, lands, others } = sortIntoRows(player.battlefield.map((id) => game.cards[id]));
  const columns = `${shareOfRow(lands)}fr ${shareOfRow(others)}fr`;
  // A phone counts opponents' lands to leave room for the rest, unless you have to pick one.
  const countLands = phone && !isMe && !lands.some(({ id }) => isOption({ kind: 'card', id }));
  const shownLands = countLands ? [] : lands;
  const backIsEmpty = !shownLands.length && !others.length;
  return (
    <SeatFrame player={player}>
      <div className="info">
        <LifeTotal player={player} />
        {isMe && <LibraryControls player={player} />}
        {countLands && lands.length > 0 && <LandCount player={player} lands={lands} />}
        {player.seat !== 'dummy' && <ZoneCounts player={player} />}
        {isMe && <ManaCount player={player} />}
        <PlayerCounters player={player} />
        {player.command.length > 0 && (
          <div className="cz">
            {player.command.map((id) => (
              <CommanderButton key={id} id={id} player={player} />
            ))}
          </div>
        )}
      </div>
      <div className={classes('field2', !front.length && 'nofront', backIsEmpty && 'noback')}>
        <CardRow cards={front} />
        <div
          className={classes('back', !shownLands.length && 'nolands', !others.length && 'noothers')}
          style={{ gridTemplateColumns: columns }}
        >
          <CardRow cards={shownLands} />
          <CardRow cards={others} />
        </div>
      </div>
    </SeatFrame>
  );
}

/** The mat itself. Yours also accepts cards dragged from your hand. */
function SeatFrame({ player, children }: { player: Player; children: ReactNode }) {
  const { game, playCard } = useTable();
  const [isDropTarget, setIsDropTarget] = useState(false);
  const isMe = player.id === ME;
  const dropEvents = isMe && {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setIsDropTarget(true);
    },
    onDragLeave: () => setIsDropTarget(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setIsDropTarget(false);
      const id = +event.dataTransfer.getData('text/plain');
      if (player.hand.includes(id) || player.command.includes(id)) playCard(id);
    },
  };
  const className = classes(
    'seat',
    isMe && 'mine',
    player.lost && 'lost',
    game.active === player.id && !game.over && 'active',
    isDropTarget && 'hot',
  );
  return (
    <section
      className={className}
      data-id={player.identity.join('')}
      style={{ '--mat': matFor(player) } as CSSProperties}
      {...dropEvents}
    >
      {children}
    </section>
  );
}

function LifeTotal({ player }: { player: Player }) {
  const { effects, selection, defender, isOption, clickPlayer, changeByHand } = useTable();
  const { id, name, seat, life, library, lost } = player;
  const isHorde = seat === 'horde';
  const isDefender = defender?.kind === 'player' && defender.id === id && !lost;
  const className = classes(
    'life',
    isOption({ kind: 'player', id }) && 'opt',
    isDefender && 'aim',
    selection.picked.some((target) => target.kind === 'player' && target.id === id) && 'sel',
  );
  const status = isHorde ? `${library.length} cards left` : `${life} life`;
  const unit = isHorde ? 'cards left' : isDefender ? 'attacking this player' : 'life';
  const changeLife = (amount: number) => changeByHand({ change: 'life', player: id, amount });
  return (
    <div className="lifebox">
      <button
        className={className}
        data-pl={id}
        onClick={(event) => {
          event.stopPropagation();
          clickPlayer(id);
        }}
        aria-label={`${name}, ${status}`}
      >
        <span>{name}</span>
        <b>{lost ? 'Out' : isHorde ? library.length : life}</b>
        <small>{lost ? player.lostBecause : unit}</small>
      </button>
      {effects.lifeChanges
        .filter((change) => change.player === id)
        .map(({ key, amount }) => (
          <span key={key} className={`float ${amount > 0 ? 'up' : 'down'}`} aria-hidden="true">
            {amount > 0 ? '+' : '−'}
            {Math.abs(amount)}
          </span>
        ))}
      {id === ME && !lost && (
        <span className="lifebtns">
          <button aria-label="Gain 1 life" onClick={() => changeLife(1)}>
            +
          </button>
          <button aria-label="Lose 1 life" onClick={() => changeLife(-1)}>
            −
          </button>
        </span>
      )}
    </div>
  );
}

function LibraryControls({ player }: { player: Player }) {
  const { effects, changeByHand, browse, makeTokens } = useTable();
  const { id, library, shuffles } = player;
  return (
    <div className="lib">
      <button
        key={shuffles} // a new key replays the shuffle animation
        className={`pile ${effects.shuffled.has(id) ? 'shuffling' : ''}`}
        onClick={() => browse(id, 'library')}
        aria-label={`Look through your library, ${library.length} cards`}
      >
        {[0, 1, 2, 3, 4].map((layer) => (
          <i key={layer} style={{ '--k': layer } as CSSProperties} />
        ))}
        <b>{library.length}</b>
      </button>
      <div role="group" aria-label="By hand">
        <small title="The game does these for you. Use them only when a card needs help.">By hand</small>
        <button className="btn" onClick={() => changeByHand({ change: 'shuffle', player: id })}>
          Shuffle
        </button>
        <button
          className="btn"
          onClick={() => changeByHand({ change: 'token', player: id, token: artifactToken('Treasure') })}
        >
          + Treasure
        </button>
        <button className="btn" onClick={() => makeTokens(id)}>
          Tokens
        </button>
      </div>
    </div>
  );
}

function LandCount({ player, lands }: { player: Player; lands: Card[] }) {
  const { browse } = useTable();
  const untapped = lands.filter((card) => !card.tapped).length;
  return (
    <button className="chip" onClick={() => browse(player.id, 'battlefield')}>
      Lands{' '}
      <b>
        {untapped}/{lands.length}
      </b>
    </button>
  );
}

function ZoneCounts({ player }: { player: Player }) {
  const { phone, browse, openMenu } = useTable();
  const { id, name, seat, hand, library, graveyard, exile } = player;
  const hasHand = seat !== 'horde';
  return (
    <div className="zones">
      {hasHand && (
        <span>
          Hand <b>{hand.length}</b>
        </span>
      )}
      {hasHand && id !== ME && (
        <span>
          Library <b>{library.length}</b>
        </span>
      )}
      {phone && id === ME && (
        <button onClick={() => browse(id, 'library')}>
          Library <b>{library.length}</b>
        </button>
      )}
      <button onClick={() => browse(id, 'graveyard')}>
        Graveyard <b>{graveyard.length}</b>
      </button>
      {exile.length > 0 && (
        <button onClick={() => browse(id, 'exile')}>
          Exile <b>{exile.length}</b>
        </button>
      )}
      <button
        className="more"
        onClick={(event) => {
          event.stopPropagation();
          openMenu({ player: id, x: event.clientX, y: event.clientY });
        }}
        aria-label={`More for ${name}`}
      >
        {phone ? 'More' : 'Change by hand'}
      </button>
    </div>
  );
}

function ManaCount({ player }: { player: Player }) {
  const { game } = useTable();
  const floating = Object.entries(player.manaPool).filter(([, amount]) => amount > 0);
  return (
    <div className="mana">
      <span>
        Mana <b>{manaAvailable(game, player.id)}</b>
      </span>
      {floating.map(([color, amount]) => (
        <Pips key={color} cost={Array.from({ length: amount }, () => color)} />
      ))}
    </div>
  );
}

const capitalize = (word: string) => word[0].toUpperCase() + word.slice(1);

/** Poison, energy, experience, and commander damage taken. */
function PlayerCounters({ player }: { player: Player }) {
  const { game } = useTable();
  const counters = Object.entries(player.counters).filter(([, count]) => count > 0);
  const commanderDamage = Object.entries(player.commanderDamage).filter(([, damage]) => damage > 0);
  const auras = permanents(game).filter((card) => card.attachedPlayer === player.id);
  return (
    <>
      {game.monarch === player.id && (
        <span
          className="cd"
          title="Draws a card at the end of each of their turns. A creature that deals combat damage to them takes the crown."
        >
          Monarch
        </span>
      )}
      {auras.map(({ id }) => (
        <span key={id} className="cd" title="This enchants the player">
          {nameOf(game, id)}
        </span>
      ))}
      {counters.map(([kind, count]) => (
        <span
          key={kind}
          className="cd"
          title={kind === 'poison' ? 'Ten poison counters knock a player out' : undefined}
        >
          {capitalize(kind)} {count}
          {kind === 'poison' ? '/10' : ''}
        </span>
      ))}
      {commanderDamage.map(([id, damage]) => (
        <span key={id} className="cd" title="21 commander damage from one commander knocks a player out">
          {nameOf(game, +id).split(',')[0]} {damage}/21
        </span>
      ))}
    </>
  );
}

/** A commander waiting in the command zone, with the extra cost it has built up. */
function CommanderButton({ id, player }: { id: number; player: Player }) {
  const { game, phone, highlighted, isOutlined } = useTable();
  const events = useCardEvents()(id);
  const isMe = player.id === ME;
  const tax = 2 * (player.timesCast[id] ?? 0);
  return (
    <button
      data-ids={`c${id}`}
      className={classes('hc', isMe && isOutlined(id) && 'can', highlighted.has(id) && 'hint')}
      draggable={isMe && !phone}
      onDragStart={(event) => event.dataTransfer.setData('text/plain', String(id))}
      {...events}
      onClick={(event) => {
        event.stopPropagation();
        if (isMe) events.onClick(event);
      }}
      aria-label={`Commander: ${nameOf(game, id)}`}
    >
      <CardImage def={game.cards[id].def} />
      {tax > 0 && <em>+{tax}</em>}
    </button>
  );
}
