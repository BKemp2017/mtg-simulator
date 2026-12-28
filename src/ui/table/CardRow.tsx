// One row of permanents. Identical cards share a pile, so a goblin swarm stays readable.
import { useLayoutEffect, useRef, useState } from 'react';
import { faceOf, isType, nameOf, permanents, statsOf } from '../../engine/state.ts';
import type { Card, Game } from '../../engine/types.ts';
import { CardImage } from '../Card.tsx';
import { Tile } from './Tile.tsx';
import type { TableTools } from './TableContext.ts';
import { classes, useCardEvents, useTable } from './TableContext.ts';

const GAP = 8;
const CARD_SHAPE = 1.395; // height divided by width
const TAPPED_WIDTH = 1.36; // a sideways card takes up more room
const SMALLEST_CARD = 26;

/** Phones show tiles, which can be almost square. They stay readable, and the row scrolls if it has to. */
const TILE_SHAPE = 0.92; // width divided by height
const TILE_WIDTH = { smallest: 56, largest: 104 };
const PHONE_GAP = 4;
function tileWidth(count: number, room: { width: number; height: number }) {
  const toFit = (room.width - PHONE_GAP * (count - 1)) / Math.max(1, count);
  const best = Math.min(room.height * TILE_SHAPE, TILE_WIDTH.largest);
  return Math.floor(Math.max(TILE_WIDTH.smallest, Math.min(best, toFit)));
}

/** The largest card size that fits every pile in the row. */
function cardWidth(piles: Card[][], room: { width: number; height: number }) {
  const widths = piles.reduce((total, [card]) => total + (card.tapped ? TAPPED_WIDTH : 1), 0);
  const gaps = GAP * Math.max(0, piles.length - 1);
  const byWidth = (room.width - gaps) / Math.max(1, widths);
  const byHeight = (room.height - GAP) / CARD_SHAPE;
  return Math.max(SMALLEST_CARD, Math.min(byHeight, byWidth));
}

/** Equipment and Auras, by the card they're on. */
function attachmentsByHost(game: Game) {
  const attached = new Map<number, Card[]>();
  for (const card of permanents(game))
    if (card.attached !== null) attached.set(card.attached, [...(attached.get(card.attached) ?? []), card]);
  return attached;
}

/** Cards only share a pile if they look the same in every way that shows. */
function pileKey(card: Card, { selection, defender, highlighted }: TableTools, hasAttachments: boolean) {
  const { picked, attacks, blocks, holding } = selection;
  return JSON.stringify([
    [
      card.def,
      card.face,
      card.tapped,
      card.commander,
      card.attached,
      card.counters,
      card.chosenType,
      card.level,
    ],
    isType(card, 'Creature') && card.summoningSick,
    [card.damage, card.tempPower, card.tempToughness, card.tempKeywords, card.tempTypes],
    [card.attacking, card.blocking, attacks[card.id], blocks[card.id]],
    [holding === card.id, highlighted.has(card.id)],
    defender?.kind === 'card' && defender.id === card.id,
    picked.some((target) => target.kind === 'card' && target.id === card.id),
    hasAttachments && card.id,
  ]);
}

export function CardRow({ cards }: { cards: Card[] }) {
  const table = useTable();
  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect));
    observer.observe(row.current!);
    return () => observer.disconnect();
  }, []);

  const attachments = attachmentsByHost(table.game);
  const piles = new Map<string, Card[]>();
  for (const card of cards) {
    const key = pileKey(card, table, attachments.has(card.id));
    piles.set(key, [...(piles.get(key) ?? []), card]);
  }
  const allPiles = [...piles.values()];
  const width = table.phone ? tileWidth(allPiles.length, room) : cardWidth(allPiles, room);
  return (
    <div
      className={classes('row', !cards.length && 'empty')}
      ref={row}
      style={{ '--cw': `${width}px` } as React.CSSProperties}
    >
      {allPiles.map((pile) => (
        <Pile key={pile[0].id} cards={pile} attachments={attachments.get(pile[0].id)} />
      ))}
    </div>
  );
}

function Pile({ cards, attachments }: { cards: Card[]; attachments?: Card[] }) {
  const { game, phone, effects, selection, defender, highlighted, isOption } = useTable();
  const events = useCardEvents();
  const [card] = cards;
  const { id } = card;
  const face = faceOf(card);
  const isCreature = isType(card, 'Creature');
  const stats = isCreature ? statsOf(game, card) : null;
  const isChanged =
    stats && (stats.power !== face.power || stats.toughness !== face.toughness || card.damage > 0);

  const option = cards.find((copy) => isOption({ kind: 'card', id: copy.id }));
  const arrival = cards.map((copy) => effects.arrivals.get(copy.id)).findLast(Boolean);
  const { picked, attacks, blocks, holding } = selection;
  const isPicked = picked.some((target) => target.kind === 'card' && target.id === id);
  const isDefender = defender?.kind === 'card' && defender.id === id;
  const className = classes(
    'pc',
    option && 'opt',
    (isPicked || holding === id) && 'sel',
    (attacks[id] || card.attacking || isDefender) && 'atk',
    (blocks[id] !== undefined || card.blocking !== null) && 'blk',
    highlighted.has(id) && 'hint',
    card.tapped && 'tapped',
    // Two names for one animation, so it plays again when more copies arrive.
    arrival && `arrive${arrival.stamp % 2}`,
    arrival && card.token && !isCreature && 'coin',
  );
  const label = [
    face.name,
    cards.length > 1 && `${cards.length} copies`,
    stats && `${stats.power}/${stats.toughness}`,
    card.tapped && 'tapped',
  ];
  const isNew =
    isCreature && card.summoningSick && card.controller === game.active && !stats!.keywords.has('haste');
  const counters = Object.entries(card.counters).filter(([kind, count]) => count > 0 && kind !== 'loyalty');
  return (
    <button
      className={className}
      data-ids={cards.map((copy) => `c${copy.id}`).join(' ')}
      {...events(id)}
      onClick={events(option?.id ?? id).onClick}
      aria-label={label.filter(Boolean).join(', ')}
    >
      <span className="face">
        {phone ? <Tile def={card.def} face={card.face} /> : <CardImage def={card.def} face={card.face} />}
      </span>
      {cards.length > 1 && <em className="qty">×{cards.length}</em>}
      {stats && (
        <em className={`ptb ${isChanged ? 'up' : ''}`}>
          {stats.power}/{stats.toughness - card.damage}
        </em>
      )}
      {face.loyalty !== undefined && !isCreature && <em className="ptb">{card.counters.loyalty ?? 0}</em>}
      {phone && card.tapped && <em className="turned">Tapped</em>}
      {isNew && <em className="tag">New</em>}
      {card.commander && <em className="tag cmd">Commander</em>}
      {face.script.topLevel && <em className="ctr">Level {card.level ?? 1}</em>}
      {card.chosenType && <em className="ctr">{card.chosenType}</em>}
      {counters.map(([kind, count]) => (
        <em key={kind} className="ctr">
          {count} {kind}
        </em>
      ))}
      {attachments && (
        <em className="ctr">{attachments.map((other) => nameOf(game, other.id)).join(', ')}</em>
      )}
    </button>
  );
}
