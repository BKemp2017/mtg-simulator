// Moving cards between the library, hand, battlefield, graveyard and the rest.
import { defineToken, getDef } from '../cards.ts';
import {
  amountOf,
  countMatching,
  faceOf,
  isType,
  lastKnownOf,
  matches,
  nameOf,
  opponents,
  permanents,
} from '../state.ts';
import type { Card, Game, Player, Target, TokenSpec, Zone } from '../types.ts';
import { listNames, say } from './log.ts';
import { fireTriggers } from './triggers.ts';

const zoneList = (game: Game, card: Card): number[] | null =>
  card.zone === 'stack' || card.zone === 'gone'
    ? null
    : game.players[card.zone === 'battlefield' ? card.controller : card.owner][card.zone];

export function leaveZone(game: Game, card: Card) {
  const l = zoneList(game, card);
  if (l) {
    const i = l.indexOf(card.id);
    if (i >= 0) l.splice(i, 1);
  }
}

/** Everything a permanent forgets when it changes zones. */
const freshState = () => ({
  tapped: false,
  summoningSick: true,
  damage: 0,
  deathtouched: false,
  counters: {},
  tempPower: 0,
  tempToughness: 0,
  tempKeywords: [],
  attached: null,
  attacking: null,
  blocking: null,
  blocked: false,
  usedAbilities: [],
  spentAbilities: undefined,
  skipUntap: false,
  crewed: false,
  askCommandZone: false,
  shockLife: 0,
  lostHost: false,
});

function reset(card: Card) {
  Object.assign(card, freshState() satisfies Partial<Card>);
}

export function createCard(game: Game, def: string, owner: number, zone: Zone): Card {
  const card: Card = {
    id: game.nextId++,
    def,
    face: 0,
    owner,
    controller: owner,
    zone,
    commander: false,
    token: !!getDef(def).token,
    ...freshState(),
  };
  game.cards[card.id] = card;
  return card;
}

export function takeTopCard(game: Game, player: Player): number | null {
  const id = player.library.pop();
  if (id === undefined) return null;
  game.cards[id].zone = 'hand';
  return id;
}

export function move(
  game: Game,
  id: number,
  to: Zone,
  o: { tapped?: boolean; controller?: number; bottom?: boolean; face?: number; keep?: boolean } = {},
) {
  const card = game.cards[id];
  if (!card || card.zone === 'gone') return;
  const was = card.zone;
  game.version++;
  if (was === 'battlefield' && to === 'graveyard' && card.counters.finality > 0) to = 'exile'; // 122.1h
  leaveZone(game, card);
  if (was === 'battlefield')
    for (const other of permanents(game))
      if (other.attached === id) {
        other.attached = null;
        other.lostHost = true;
      }
  if (card.token && to !== 'battlefield') {
    card.zone = 'gone';
    return;
  }
  reset(card);
  card.zone = to;
  if (
    card.commander &&
    game.phase !== 'setup' &&
    ['graveyard', 'exile', 'hand', 'library'].includes(to) &&
    !(was === 'library' && to === 'hand')
  )
    card.askCommandZone = true;
  if (to !== 'battlefield' && to !== 'stack') {
    card.face = 0;
    card.controller = card.owner;
  }
  if (to === 'stack' || to === 'gone') return;
  if (to === 'battlefield') {
    card.controller = o.controller ?? card.controller;
    if (o.face !== undefined) card.face = o.face;
    game.players[card.controller].battlefield.push(id);
    game.version++;
    const e = faceOf(card).script.enters;
    let tapped = !!o.tapped;
    if (e.tapped) {
      const u = e.unless;
      let ok = false;
      if (u === 'twoOpponents') ok = opponents(game, card.controller).length >= 2;
      else if (u) {
        const n =
          countMatching(game, u.count, card.controller) -
          (matches(game, card, u.count, card.controller) ? 1 : 0);
        ok = (u.min === undefined || n >= u.min) && (u.max === undefined || n <= u.max);
      }
      if (!ok) tapped = true;
    }
    if (e.shock && !tapped) {
      tapped = true;
      card.shockLife = e.shock;
    }
    card.tapped = tapped;
    const face = faceOf(card);
    if (face.loyalty) card.counters.loyalty = face.loyalty;
    if (e.counters)
      card.counters[e.counters.kind] =
        (card.counters[e.counters.kind] ?? 0) + amountOf(game, e.counters.amount, card.controller, card);
    game.version++;
    fireTriggers(game, 'enters', { card });
  } else {
    const l = game.players[card.owner][to as 'hand'];
    if (o.bottom) l.unshift(id);
    else l.push(id);
  }
}

/** Creatures dying together all see each other die. */
export function putInGraveyard(game: Game, ids: number[], verb = 'dies') {
  const cards = ids.map((i) => game.cards[i]).filter((card) => card && card.zone === 'battlefield');
  const l = cards.map((card) => lastKnownOf(game, card));
  cards.forEach((card, i) => {
    fireTriggers(game, 'dies', { card, lastKnown: l[i] });
  });
  for (const playerId of new Set(cards.map((card) => card.controller))) {
    const group = cards.filter((card) => card.controller === playerId);
    say(
      game,
      playerId,
      group.length === 1
        ? `${nameOf(game, group[0].id)} ${isType(group[0], 'Creature') ? verb : 'is put into the graveyard'}.`
        : `loses ${listNames(group.map((card) => nameOf(game, card.id)))}.`,
      group[0].id,
    );
  }
  cards.forEach((card) => move(game, card.id, 'graveyard'));
}

export function createToken(
  game: Game,
  playerId: number,
  spec: TokenSpec,
  tapped = false,
  att: Target | null = null,
) {
  const card = createCard(game, defineToken(spec).id, playerId, 'gone');
  card.zone = 'stack';
  move(game, card.id, 'battlefield', { controller: playerId, tapped });
  if (att) card.attacking = att;
  return card;
}

export function drawCards(game: Game, playerId: number, k: number) {
  const player = game.players[playerId];
  let got = 0;
  for (let j = 0; j < k; j++) {
    const id = takeTopCard(game, player);
    if (id === null) {
      player.drewFromEmpty = true;
      break;
    }
    player.hand.push(id);
    got++;
    fireTriggers(game, 'draws', { player: playerId });
  }
  game.version++;
  if (got) say(game, playerId, `draws ${got === 1 ? 'a card' : `${got} cards`}.`);
}

export function mill(game: Game, player: Player, k: number) {
  let m = 0;
  for (let j = 0; j < k && player.library.length; j++, m++) {
    const id = player.library.at(-1)!;
    if (game.cards[id].token) {
      player.library.pop();
      game.cards[id].zone = 'gone';
    } else move(game, id, 'graveyard');
  }
  if (m) say(game, player.id, `mills ${m} card${m > 1 ? 's' : ''}.`);
}

export function discard(game: Game, playerId: number, id: number) {
  say(game, playerId, `discards ${nameOf(game, id)}.`, id);
  move(game, id, 'graveyard');
  fireTriggers(game, 'discards', { player: playerId, card: game.cards[id] });
}
