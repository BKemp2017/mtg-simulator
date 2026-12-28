// Moving cards between the library, hand, battlefield, graveyard and the rest.
import { defineCopy, defineToken, getDef } from '../cards.ts';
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
import type { Card, CopyChanges, Filter, Game, Player, Target, TokenSpec, Zone } from '../types.ts';
import { listNames, say } from './log.ts';
import { fireTriggers } from './triggers.ts';

const zoneList = (game: Game, card: Card): number[] | null =>
  card.zone === 'stack' || card.zone === 'gone'
    ? null
    : game.players[card.zone === 'battlefield' ? card.controller : card.owner][card.zone];

export function leaveZone(game: Game, card: Card) {
  const list = zoneList(game, card);
  const index = list?.indexOf(card.id) ?? -1;
  if (index >= 0) list!.splice(index, 1);
}

export function changeControl(game: Game, card: Card, playerId: number) {
  leaveZone(game, card);
  card.controller = playerId;
  card.summoningSick = true;
  card.attacking = null;
  card.blocking = null;
  game.players[playerId].battlefield.push(card.id);
  game.version++;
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
  tempTypes: undefined,
  returnTo: undefined,
  attached: null,
  attachedPlayer: undefined,
  entering: undefined,
  level: undefined,
  exiledWith: undefined,
  attacking: null,
  blocking: null,
  blocked: false,
  usedAbilities: [],
  triggered: undefined,
  spentAbilities: undefined,
  skipUntap: false,
  atEnd: undefined,
  unearthed: undefined,
  exileAfter: undefined,
  discardedOn: undefined,
  playable: undefined,
  faceDown: undefined,
  handAtEnd: undefined,
  chosenType: undefined,
  askType: undefined,
  goadedBy: undefined,
  suspended: undefined,
  noBlocks: undefined,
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

interface MoveOptions {
  tapped?: boolean;
  controller?: number;
  face?: number;
  /** For the library: the bottom instead of the top. */
  bottom?: boolean;
}

export function move(game: Game, id: number, to: Zone, options: MoveOptions = {}) {
  const card = game.cards[id];
  if (!card || card.zone === 'gone') return;
  const from = card.zone;
  const wasInPlay = from === 'battlefield';
  game.version++;
  if (wasInPlay && to === 'graveyard' && card.counters.finality > 0) to = 'exile'; // 122.1h
  if (wasInPlay && card.unearthed) to = 'exile'; // 702.84a
  if (from === 'stack' && card.exileAfter && to !== 'battlefield') to = 'exile'; // 702.34a
  leaveZone(game, card);
  if (wasInPlay) detachFrom(game, id);
  if (card.token && to !== 'battlefield') {
    card.zone = 'gone'; // 704.5d: tokens only exist on the battlefield
    return;
  }
  if (card.printed) {
    card.def = card.printed; // it stops being a copy
    card.printed = undefined;
    card.face = 0;
  }
  if (wasInPlay) forgetExiled(game, id);
  reset(card);
  card.zone = to;
  const isDraw = from === 'library' && to === 'hand';
  if (card.commander && game.phase !== 'setup' && isCommanderChoice(to) && !isDraw)
    card.askCommandZone = true;
  if (to === 'battlefield') return enterBattlefield(game, card, options, from);
  if (to === 'stack' || to === 'gone') return;
  card.face = 0;
  card.controller = card.owner;
  const list = game.players[card.owner][to];
  if (options.bottom) list.unshift(id);
  else list.push(id);
}

/** 903.9: from these zones, the owner may put their commander in the command zone instead. */
const isCommanderChoice = (zone: Zone) => ['graveyard', 'exile', 'hand', 'library'].includes(zone);

/** If it comes back, it's a new object that hasn't exiled anything. */
function forgetExiled(game: Game, id: number) {
  for (const player of game.players)
    for (const other of player.exile)
      if (game.cards[other].exiledWith === id) game.cards[other].exiledWith = undefined;
}

/** Equipment falls off when its creature leaves. Auras are cleaned up by the state checks. */
function detachFrom(game: Game, id: number) {
  for (const card of permanents(game))
    if (card.attached === id) {
      card.attached = null;
      card.lostHost = true;
    }
}

function enterBattlefield(game: Game, card: Card, options: MoveOptions, from: Zone) {
  card.controller = options.controller ?? card.controller;
  if (options.face !== undefined) card.face = options.face;
  const player = game.players[card.controller];
  player.battlefield.push(card.id);
  player.entered = [...(player.entered ?? []), card.id];
  card.entering = { from, tapped: options.tapped };
  // A copy has to know what it is first. The state checks ask.
  if (!faceOf(card).script.entersAs) finishEntering(game, card);
  game.version++;
}

/** Everything that happens because of what a card is, once that's certain. */
export function finishEntering(game: Game, card: Card) {
  const { from, tapped } = card.entering!;
  card.entering = undefined;
  game.version++;
  const { loyalty, script } = faceOf(card);
  const { shock, counters, chooseType } = script.enters;
  if (chooseType) card.askType = true; // the state checks ask
  card.tapped = !!tapped || entersTapped(game, card);
  if (shock && !card.tapped) {
    // Tapped for now. The state checks ask whether to pay life for it.
    card.tapped = true;
    card.shockLife = shock;
  }
  if (loyalty) card.counters.loyalty = loyalty + (card.counters.loyalty ?? 0);
  if (counters)
    card.counters[counters.kind] =
      (card.counters[counters.kind] ?? 0) + amountOf(game, counters.amount, card.controller, card);
  game.version++;
  fireTriggers(game, 'enters', { card, from });
  if (script.lastChapter) addLore(game, card);
}

/** 715.3: a Saga gets a lore counter as it enters and in each of your first main phases. Each one starts a chapter. */
export function addLore(game: Game, card: Card) {
  const before = card.counters.lore ?? 0;
  card.counters.lore = before + 1;
  game.version++;
  fireTriggers(game, 'counterReached', { card, counters: { kind: 'lore', before, after: before + 1 } });
}

/** Showing a card costs nothing, so the game does it whenever you hold one. */
export const cardToReveal = (game: Game, playerId: number, filter: Filter, except?: number) =>
  game.players[playerId].hand.find((id) => id !== except && matches(game, game.cards[id], filter, playerId));

/** "Enters tapped", and "enters tapped unless you control two or more other lands". */
function entersTapped(game: Game, card: Card): boolean {
  const { tapped, unless } = faceOf(card).script.enters;
  if (!tapped) return false;
  if (!unless) return true;
  if (unless === 'twoOpponents') return opponents(game, card.controller).length < 2;
  if ('reveal' in unless) {
    const shown = cardToReveal(game, card.controller, unless.reveal, card.id);
    if (shown === undefined) return true;
    say(
      game,
      card.controller,
      `reveals ${nameOf(game, shown)}, so ${nameOf(game, card.id)} enters untapped.`,
    );
    return false;
  }
  const itself = matches(game, card, unless.count, card.controller) ? 1 : 0;
  const others = countMatching(game, unless.count, card.controller) - itself;
  const enough = unless.min === undefined || others >= unless.min;
  const fewEnough = unless.max === undefined || others <= unless.max;
  return !(enough && fewEnough);
}

/** Creatures dying together all see each other die. */
export function putInGraveyard(game: Game, ids: number[], verb = 'dies') {
  const cards = ids.map((id) => game.cards[id]).filter((card) => card && card.zone === 'battlefield');
  const lastKnown = cards.map((card) => lastKnownOf(game, card));
  cards.forEach((card, i) => {
    fireTriggers(game, 'dies', { card, lastKnown: lastKnown[i] });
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
  attacking: Target | null = null,
) {
  const card = createCard(game, defineToken(spec).id, playerId, 'gone');
  card.zone = 'stack';
  move(game, card.id, 'battlefield', { controller: playerId, tapped });
  if (attacking) card.attacking = attacking;
  return card;
}

/** 707.2: a copy has what's printed on the card. Counters, damage and Equipment stay behind. */
export function createCopy(
  game: Game,
  playerId: number,
  original: Card,
  changes: CopyChanges = {},
  { tapped = false, attacking = null }: { tapped?: boolean; attacking?: Target | null } = {},
) {
  const card = createCard(game, defineCopy(original.def, changes).id, playerId, 'gone');
  card.token = true;
  card.zone = 'stack';
  move(game, card.id, 'battlefield', { controller: playerId, face: original.face, tapped });
  if (attacking) card.attacking = attacking;
  return card;
}

export function drawCards(game: Game, playerId: number, count: number) {
  const player = game.players[playerId];
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    const id = takeTopCard(game, player);
    if (id === null) {
      player.drewFromEmpty = true;
      break;
    }
    player.hand.push(id);
    drawn++;
    player.drawn = (player.drawn ?? 0) + 1;
    fireTriggers(game, 'draws', { player: playerId });
  }
  game.version++;
  if (drawn) say(game, playerId, `draws ${drawn === 1 ? 'a card' : `${drawn} cards`}.`);
}

export function mill(game: Game, player: Player, count: number) {
  let milled = 0;
  while (milled < count && player.library.length) {
    const id = player.library.at(-1)!;
    // The horde's library holds tokens, which can't go to a graveyard.
    if (game.cards[id].token) {
      player.library.pop();
      game.cards[id].zone = 'gone';
    } else move(game, id, 'graveyard');
    milled++;
  }
  if (milled) say(game, player.id, `mills ${milled} card${milled > 1 ? 's' : ''}.`);
}

/** Some cards ask whether you discarded a card this turn. */
export function countDiscard(game: Game, playerId: number) {
  const player = game.players[playerId];
  player.discarded = (player.discarded ?? 0) + 1;
}

export function discard(game: Game, playerId: number, id: number) {
  say(game, playerId, `discards ${nameOf(game, id)}.`, id);
  countDiscard(game, playerId);
  move(game, id, 'graveyard');
  game.cards[id].discardedOn = game.turn;
  fireTriggers(game, 'discards', { player: playerId, card: game.cards[id] });
}
