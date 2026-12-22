// The referee: turn structure, stack, combat, commander rules. Every public action mutates `g`
// and then runs `pump`, which advances the game until somebody has a decision to make.
import type {
  Activated,
  Answer,
  Card,
  Cost,
  Effect,
  Filter,
  Game,
  LastKnown,
  Mode,
  Prompt,
  Phase,
  Player,
  ManaPool,
  Seat,
  Selector,
  Skill,
  StackItem,
  Target,
  TargetSpec,
  TokenSpec,
  Trigger,
  TriggerOn,
  Who,
  Zone,
} from './types.ts';
import { defineToken, getDef } from './cards.ts';
import { abilityColors, planMana } from './mana.ts';
import {
  livingPlayers,
  attackers,
  canAttack,
  canBlock,
  countMatching,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  lastKnownOf,
  manaAbilityUsable,
  matches,
  nameOf,
  amountOf,
  opponents,
  permanents,
  sameTarget,
  statics,
  statsOf,
} from './state.ts';

const emptyPool = (): ManaPool => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
export function random(game: Game): number {
  game.rng = (game.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(game.rng ^ (game.rng >>> 15), 1 | game.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function shuffle(game: Game, a: number[]) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random(game) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

export function shuffleLibrary(game: Game, player: Player) {
  shuffle(game, player.library);
  player.shuffles++;
}

export function say(game: Game, playerId: number, text: string, card?: number, teach?: string) {
  if (game.quiet) return;
  game.log.push({ number: ++game.logCount, turn: game.turn, player: playerId, text, card, teach });
  if (game.log.length > 400) game.log.splice(0, 100);
}

// ---------- setup ----------
export interface SeatSpec {
  name: string;
  seat: Seat;
  commanders: string[];
  cards: string[];
  first?: boolean;
}
export function newGame(o: {
  mode: Mode;
  seats: SeatSpec[];
  seed?: number;
  hordeSetup?: number;
  start?: number;
  skill?: Skill;
}): Game {
  const game: Game = {
    mode: o.mode,
    players: [],
    cards: {},
    nextId: 1,
    rng: o.seed ?? Math.floor(Math.random() * 2 ** 31),
    active: o.start ?? 0,
    turn: 0,
    phase: 'setup',
    stage: 0,
    stack: [],
    triggers: [],
    pending: null,
    promptCount: 0,
    blocksLeft: [],
    attacked: false,
    extraCombats: 0,
    extraTurns: 0,
    hordeSetup: Math.max(0, (o.hordeSetup ?? 0) - 1),
    first: o.start ?? 0,
    skill: o.skill ?? 'normal',
    log: [],
    logCount: 0,
    winner: null,
    over: false,
    version: 1,
    quiet: false,
    asked: [],
  };
  o.seats.forEach((seat, i) => {
    const identity = [...new Set(seat.commanders.flatMap((d) => getDef(d).identity))];
    const player: Player = {
      id: i,
      name: seat.name,
      seat: seat.seat,
      life: seat.seat === 'horde' ? 0 : 40,
      lost: false,
      library: [],
      hand: [],
      battlefield: [],
      graveyard: [],
      exile: [],
      command: [],
      manaPool: emptyPool(),
      landsPlayed: 0,
      extraLands: 0,
      timesCast: {},
      commanderDamage: {},
      identity,
      mulligans: 0,
      drewFromEmpty: false,
      damageDealt: 0,
      shuffles: 0,
      counters: {},
    };
    game.players.push(player);
    for (const d of seat.cards) player.library.push(createCard(game, d, i, 'library').id);
    for (const d of seat.commanders) {
      const card = createCard(game, d, i, 'command');
      card.commander = true;
      player.command.push(card.id);
      player.timesCast[card.id] = 0;
    }
    shuffle(game, player.library);
    if (seat.seat === 'human' || seat.seat === 'ai')
      for (let k = 0; k < 7; k++) player.hand.push(takeTopCard(game, player)!);
  });
  game.asked = [];
  pump(game);
  return game;
}
function takeTopCard(game: Game, player: Player): number | null {
  const id = player.library.pop();
  if (id === undefined) return null;
  game.cards[id].zone = 'hand';
  return id;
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

// ---------- zones ----------
const zoneList = (game: Game, card: Card): number[] | null =>
  card.zone === 'stack' || card.zone === 'gone'
    ? null
    : game.players[card.zone === 'battlefield' ? card.controller : card.owner][card.zone];
function leaveZone(game: Game, card: Card) {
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

export function move(
  game: Game,
  id: number,
  to: Zone,
  o: { tapped?: boolean; ctrl?: number; bottom?: boolean; face?: number; keep?: boolean } = {},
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
    card.controller = o.ctrl ?? card.controller;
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

export const listNames = (ns: string[]) => {
  const m = new Map<string, number>();
  for (const n of ns) m.set(n, (m.get(n) ?? 0) + 1);
  return [...m].map(([n, k]) => (k > 1 ? `${k}× ${n}` : n)).join(', ');
};
/** Creatures dying together all see each other die. */
function putInGraveyard(game: Game, ids: number[], verb = 'dies') {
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

// ---------- triggers ----------
interface GameEvent {
  card?: Card;
  player?: number;
  lastKnown?: LastKnown;
  def?: Target;
  combat?: boolean;
}
function fireTriggers(game: Game, on: TriggerOn, event: GameEvent) {
  for (const player of game.players)
    for (const id of player.battlefield) {
      const card = game.cards[id];
      const triggers = faceOf(card).script.triggers;
      for (let i = 0; i < triggers.length; i++) {
        const trigger = triggers[i];
        if (trigger.on === on && triggerApplies(game, card, trigger, event))
          queueTrigger(game, card, trigger, event);
      }
    }
}
function triggerApplies(game: Game, card: Card, trigger: Trigger, event: GameEvent): boolean {
  if (trigger.turn && event.player !== undefined) {
    if (trigger.turn === 'you' && event.player !== card.controller) return false;
    if (trigger.turn === 'opponent' && event.player === card.controller) return false;
  }
  if (trigger.on === 'youAttack' && event.player !== card.controller) return false;
  if (trigger.on === 'sacrificed' && event.player !== card.controller) return false;
  if (trigger.combatOnly && !event.combat) return false;
  if (trigger.subject === 'self') {
    if (event.card?.id !== card.id) return false;
  } else if (trigger.subject === 'attached') {
    if (!event.card || card.attached !== event.card.id) return false;
  } else if (trigger.subject && event.card) {
    if (
      !(trigger.orSelf && event.card.id === card.id) &&
      !matches(game, event.card, trigger.subject, card.controller, card.id)
    )
      return false;
  }
  if (trigger.condition) {
    if ('mostLife' in trigger.condition) {
      const d = event.def ? defenderPlayer(game, event.def) : -1;
      const top = Math.max(
        ...livingPlayers(game)
          .filter((player) => player.seat !== 'horde')
          .map((player) => player.life),
      );
      if (d < 0 || game.players[d].life < top) return false;
    } else if (countMatching(game, trigger.condition.count, card.controller, card.id) < trigger.condition.min)
      return false;
  }
  return true;
}
function queueTrigger(game: Game, card: Card, trigger: Trigger, event: GameEvent) {
  if (trigger.batch && game.triggers.some((item) => item.card === card.id && item.text === trigger.text))
    return;
  game.triggers.push(
    stackItem(game, 'ability', card, trigger.effects, trigger.text, {
      card: event.card?.id,
      player: event.player ?? event.lastKnown?.controller,
      lastKnown: event.lastKnown,
      def: event.def,
    }),
  );
}
function stackItem(
  game: Game,
  kind: 'spell' | 'ability',
  card: Card,
  effects: Effect[],
  text: string,
  trig?: StackItem['cause'],
): StackItem {
  return {
    id: game.nextId++,
    kind,
    card: card.id,
    face: card.face,
    controller: card.controller,
    text: text.replace(/~/g, faceOf(card).name),
    effects: effects.slice(),
    targets: effects.map(() => null),
    x: 0,
    announced: false,
    asked: [],
    resolving: false,
    step: 0,
    answer: null,
    previousAmount: 0,
    lastTargets: [],
    firstTargets: [],
    lastKnown: null,
    cause: trig,
  };
}

// ---------- targets ----------
export function targetSpecOf(effect: Effect): TargetSpec | null {
  if ('to' in effect && effect.to && (effect.to as Selector).sel === 'target')
    return (effect.to as Extract<Selector, { sel: 'target' }>).spec;
  if (effect.op === 'returnFromGraveyard' || effect.op === 'counter') return effect.spec;
  const who =
    'who' in effect ? effect.who : effect.op === 'damage' && effect.to.sel === 'who' ? effect.to.who : null;
  if (who === 'target') return { players: 'any', min: 1, max: 1 };
  if (who === 'targetOpponent') return { players: 'opponent', min: 1, max: 1 };
  return null;
}
const targetsPlayer = (effect: Effect) =>
  ('who' in effect && (effect.who === 'target' || effect.who === 'targetOpponent')) ||
  (effect.op === 'damage' &&
    effect.to.sel === 'who' &&
    (effect.to.who === 'target' || effect.to.who === 'targetOpponent'));
export function legalTargets(game: Game, spec: TargetSpec, you: number, sourceId?: number): Target[] {
  const out: Target[] = [];
  const card = sourceId !== undefined ? game.cards[sourceId] : undefined;
  const col = card ? faceOf(card).colors : [];
  if (spec.players)
    for (const player of livingPlayers(game))
      if (spec.players === 'any' || player.id !== you) out.push({ kind: 'player', id: player.id });
  if (spec.filter)
    for (const other of permanents(game)) {
      if (!matches(game, other, spec.filter, you, sourceId)) continue;
      const stats = statsOf(game, other);
      if (
        stats.keywords.has('shroud') ||
        (stats.keywords.has('hexproof') && other.controller !== you) ||
        col.some((x) => stats.protection.has(x))
      )
        continue;
      out.push({ kind: 'card', id: other.id });
    }
  if (spec.graveyard)
    for (const player of game.players)
      if (spec.graveyard.whose === 'any' || player.id === you)
        for (const id of player.graveyard)
          if (matches(game, game.cards[id], spec.graveyard.filter, you)) out.push({ kind: 'card', id });
  if (spec.spell)
    for (const item of game.stack)
      if (
        item.kind === 'spell' &&
        item.card !== sourceId &&
        matches(game, game.cards[item.card], spec.spell, you)
      )
        out.push({ kind: 'stack', id: item.id });
  return out;
}
const HARM = new Set([
  'damage',
  'destroy',
  'exile',
  'bounce',
  'tap',
  'steal',
  'tuck',
  'lose',
  'discard',
  'mill',
  'sacrifice',
  'exileGraveyard',
  'fight',
  'counter',
]);
export const isHarmful = (effect: Effect): boolean =>
  HARM.has(effect.op) ||
  (effect.op === 'pump' &&
    (!!effect.negative?.[1] ||
      effect.keywords.includes('cantblock') ||
      effect.keywords.includes('pacified'))) ||
  (effect.op === 'counters' && effect.kind.startsWith('-'));

function ask(game: Game, p: Omit<Prompt, 'id'>) {
  game.pending = { ...p, id: ++game.promptCount };
}

/** Returns false while waiting for the player to choose. */
function chooseTargets(game: Game, item: StackItem, i: number): boolean {
  const effect = item.effects[i];
  const wanted = targetSpecOf(effect);
  if (!wanted || item.targets[i]) return true;
  if (targetsPlayer(effect)) {
    const j = item.effects.findIndex((inner, k) => k < i && targetsPlayer(inner) && item.targets[k]);
    if (j >= 0) {
      item.targets[i] = item.targets[j];
      return true;
    }
  }
  if (item.answer?.targets) {
    let options = item.answer.targets;
    item.answer = null;
    item.targets[i] = options;
    for (const target of options)
      if (
        target.kind === 'card' &&
        game.cards[target.id].controller !== item.controller &&
        game.cards[target.id].zone === 'battlefield'
      ) {
        const w = faceOf(game.cards[target.id]).script.ward;
        if (!w) continue;
        const pl = planMana(game, item.controller, [String(w)]);
        if (pl) {
          payMana(game, item.controller, [String(w)]);
          say(game, item.controller, `Paid {${w}} for ward on ${nameOf(game, target.id)}.`, target.id);
        } else {
          say(
            game,
            item.controller,
            `Ward: couldn't pay {${w}}, so targeting ${nameOf(game, target.id)} is countered.`,
            target.id,
          );
          options = [];
          item.targets[i] = [];
        }
      }
    return true;
  }
  let targets = legalTargets(game, wanted, item.controller, item.card);
  if (item.effects[i - 1]?.op === 'pick' || effect.op === 'damage')
    targets = targets.filter(
      (target) =>
        !item.targets.some(
          (options, k) =>
            k < i &&
            options?.some((option) => sameTarget(option, target)) &&
            targetSpecOf(item.effects[k]) !== null,
        ),
    );
  if (!targets.length) {
    item.targets[i] = [];
    return true;
  }
  const src = faceOf(game.cards[item.card]).name;
  const harm = isHarmful(effect);
  const div = effect.op === 'damage' && effect.divided;
  ask(game, {
    player: item.controller,
    kind: 'target',
    title:
      wanted.max > 1
        ? `${src}: choose up to ${Math.min(wanted.max, targets.length)} targets`
        : `${src}: choose a target`,
    text: item.text,
    source: item.card,
    options: targets,
    min: Math.min(wanted.min, targets.length),
    max: Math.min(
      div ? amountOf(game, effect.amount, item.controller, game.cards[item.card], item) : wanted.max,
      targets.length,
    ),
    intent: harm ? 'harm' : 'help',
    op: effect.op,
    amount:
      effect.op === 'damage'
        ? amountOf(game, effect.amount, item.controller, game.cards[item.card], item)
        : undefined,
  });
  return false;
}

// ---------- paying ----------
export function payMana(game: Game, playerId: number, cost: string[], x = 0, skip?: number): boolean {
  const plan = planMana(game, playerId, cost, x, skip);
  if (!plan) return false;
  const player = game.players[playerId];
  game.version++;
  for (const c of plan.pool) player.manaPool[c as 'C']--;
  player.life -= plan.life;
  const done = new Set<number>();
  for (const u of plan.units) {
    if (!done.has(u.src)) {
      done.add(u.src);
      tapForMana(game, u.src, u.ab);
      if (u.pain) player.life -= u.pain;
    }
  }
  for (const s of plan.spare) player.manaPool[s.color as 'C']++;
  return true;
}
function tapForMana(game: Game, id: number, ab: number) {
  const card = game.cards[id];
  const a = faceOf(card).script.mana[ab];
  if (a?.cost.tap) card.tapped = true;
  if (a?.cost.sacrificeSelf) {
    fireTriggers(game, 'sacrificed', { card, player: card.controller });
    fireTriggers(game, 'dies', { card, lastKnown: lastKnownOf(game, card) });
    move(game, id, 'graveyard');
  }
}
export function tapMana(game: Game, id: number, ab: number, color: string, paid?: number) {
  const card = game.cards[id];
  const a = faceOf(card).script.mana[ab];
  const player = game.players[card.controller];
  if (
    !a ||
    game.over ||
    (a.cost.tap && card.tapped) ||
    !manaAbilityUsable(game, card, a) ||
    (a.pain && player.life <= a.pain && a.cost.life)
  )
    return;
  if (a.cost.tap && isType(card, 'Creature') && card.summoningSick && !hasKeyword(game, card, 'haste'))
    return;
  if ((a.cost.sacrifice || a.cost.discard) && paid === undefined) {
    if (game.pending) return;
    const pool = a.cost.sacrifice
      ? player.battlefield.filter((i) => matches(game, game.cards[i], a.cost.sacrifice!, player.id, id))
      : player.hand;
    if (!pool.length) return;
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `${nameOf(game, id)}: ${a.cost.sacrifice ? 'sacrifice' : 'discard'} what?`,
      text: 'This pays for the mana.',
      options: asTargets(pool),
      min: 1,
      max: 1,
      intent: 'lose',
      source: id,
      op: 'manaCost',
      amount: ab,
      modes: [color],
      optional: true,
    });
    return;
  }
  if (a.cost.mana.length && !payMana(game, card.controller, a.cost.mana, 0, id)) return;
  if (paid !== undefined) {
    const other = game.cards[paid];
    if (a.cost.sacrifice) {
      fireTriggers(game, 'sacrificed', { card: other, player: player.id });
      putInGraveyard(game, [paid], 'is sacrificed');
    } else discard(game, player.id, paid);
  }
  tapForMana(game, id, ab);
  if (a.pain) player.life -= a.pain;
  game.version++;
  for (const u of a.units) {
    const cs = abilityColors(game, card.controller, u);
    const pick = cs.includes(color) ? color : cs[0];
    if (pick) player.manaPool[pick as 'C']++;
  }
}

function canPayExtras(game: Game, playerId: number, cost: Cost, self: Card): boolean {
  const player = game.players[playerId];
  if (
    cost.tap &&
    (self.tapped || (isType(self, 'Creature') && self.summoningSick && !hasKeyword(game, self, 'haste')))
  )
    return false;
  if (cost.life && player.life <= cost.life) return false;
  if (cost.discard && cost.discard > 0 && player.hand.filter((i) => i !== self.id).length < cost.discard)
    return false;
  if (
    cost.sacrifice &&
    countMatching(game, { ...cost.sacrifice, controller: 'you' }, playerId, self.id) <
      (cost.sacrificeCount ?? 1)
  )
    return false;
  if (cost.loyalty !== undefined && cost.loyalty < 0 && (self.counters.loyalty ?? 0) < -cost.loyalty)
    return false;
  return true;
}
function payExtras(game: Game, playerId: number, cost: Cost, self: Card, item: StackItem) {
  if (cost.tap) self.tapped = true;
  if (cost.life) game.players[playerId].life -= cost.life;
  if (cost.loyalty !== undefined) self.counters.loyalty = (self.counters.loyalty ?? 0) + cost.loyalty;
  // Sacrifices and discards made as costs are asked for first, as extra steps before targets.
  const pre: Effect[] = [];
  if (cost.sacrifice)
    pre.push({
      op: 'sacrifice',
      amount: { kind: 'number', value: cost.sacrificeCount ?? 1 },
      who: 'you',
      filter: cost.sacrifice,
    });
  if (cost.discard && cost.discard > 0)
    pre.push({ op: 'discard', amount: { kind: 'number', value: cost.discard }, who: 'you' });
  if (pre.length) {
    item.effects.unshift(...pre);
    item.targets.unshift(...pre.map(() => null));
  }
  if (cost.sacrificeSelf) {
    fireTriggers(game, 'sacrificed', { card: self, player: playerId });
    putInGraveyard(game, [self.id], 'is sacrificed');
  }
  if (cost.discard === -1) {
    move(game, self.id, 'graveyard');
    fireTriggers(game, 'discards', { player: playerId, card: self });
  }
  game.version++;
}

// ---------- what can I do? ----------
export const sorceryTime = (game: Game, playerId: number) =>
  game.active === playerId &&
  (game.phase === 'main1' || game.phase === 'main2') &&
  !game.stack.length &&
  !game.pending;
export const hasTiming = (game: Game, playerId: number) =>
  !game.over &&
  (sorceryTime(game, playerId) ||
    (game.pending?.kind === 'respond' && game.pending.player === playerId) ||
    (!game.pending && game.active === playerId && game.phase === 'attackers'));
export function manaCostOf(game: Game, playerId: number, card: Card, face = 0): string[] {
  const cardFace = getDef(card.def).faces[face];
  const cost = cardFace.cost.slice();
  let cut = 0;
  if (card.zone === 'command') cost.push(String(2 * (game.players[playerId].timesCast[card.id] ?? 0)));
  for (const { source, ability } of statics(game))
    if (
      ability.kind === 'reduce' &&
      source.controller === playerId &&
      matches(game, card, ability.filter, playerId, source.id, true)
    )
      cut += ability.amount;
  for (const ability of cardFace.script.statics)
    if (ability.kind === 'selfReduce') cut += ability.amount * amountOf(game, ability.per, playerId, card);
  if (cut)
    for (let i = 0; i < cost.length && cut; i++)
      if (/^\d+$/.test(cost[i])) {
        const k = Math.min(cut, +cost[i]);
        cost[i] = String(+cost[i] - k);
        cut -= k;
      }
  return cost;
}
export const isInstant = (game: Game, card: Card, face = 0) => {
  const cardFace = getDef(card.def).faces[face];
  return cardFace.types.includes('Instant') || cardFace.script.keywords.includes('flash');
};
export function landsLeft(game: Game, playerId: number) {
  let n = 1 + game.players[playerId].extraLands;
  for (const { source, ability } of statics(game))
    if (ability.kind === 'extraLand' && source.controller === playerId) n += ability.amount;
  return n - game.players[playerId].landsPlayed;
}
export type Verdict = { ok: true } | { ok: false; why: string };
const refuse = (why: string): Verdict => ({ ok: false, why });
export function canPlayLand(game: Game, playerId: number, id: number, face = 0): Verdict {
  const card = game.cards[id];
  if (!getDef(card.def).faces[face]?.types.includes('Land')) return refuse('Not a land.');
  if (card.zone !== 'hand' || card.owner !== playerId)
    return refuse('You can only play lands from your hand.');
  if (!sorceryTime(game, playerId)) return refuse('Lands can only be played in your own main phase.');
  if (landsLeft(game, playerId) <= 0) return refuse("You've already played a land this turn.");
  return { ok: true };
}
export function hasTargets(game: Game, effects: Effect[], playerId: number, sourceId: number): boolean {
  return effects.every((effect) => {
    if (effect.op === 'modal')
      return effect.modes.some((m) => hasTargets(game, m.effects, playerId, sourceId));
    const spec = targetSpecOf(effect);
    return !spec || spec.min === 0 || legalTargets(game, spec, playerId, sourceId).length >= spec.min;
  });
}
export function canCast(game: Game, playerId: number, id: number, face = 0, x = 0): Verdict {
  const card = game.cards[id];
  const cardFace = getDef(card.def).faces[face];
  if (!cardFace || cardFace.types.includes('Land')) return refuse('Lands are played, not cast.');
  if (card.owner !== playerId || (card.zone !== 'hand' && card.zone !== 'command'))
    return refuse("You can't cast that from there.");
  if (!hasTiming(game, playerId))
    return refuse(
      game.active === playerId
        ? 'Finish the current step first.'
        : "It's not your turn. Only instants and flash cards can be cast now.",
    );
  if (!sorceryTime(game, playerId) && !isInstant(game, card, face))
    return refuse(
      `${cardFace.types.at(-1)}s can only be cast in your main phase with nothing else happening.`,
    );
  if (!planMana(game, playerId, manaCostOf(game, playerId, card, face), x))
    return refuse(
      `Not enough mana, or not the right colors. It costs ${
        manaCostOf(game, playerId, card, face)
          .filter((s) => s !== '0')
          .map((s) => `{${s}}`)
          .join('') || '{0}'
      }.`,
    );
  if (cardFace.script.additionalCost && !canPayExtras(game, playerId, cardFace.script.additionalCost, card))
    return refuse("You can't pay its extra cost.");
  if (cardFace.script.enchant && !legalTargets(game, cardFace.script.enchant, playerId, id).length)
    return refuse("There's nothing it can enchant.");
  if (
    (cardFace.types.includes('Instant') || cardFace.types.includes('Sorcery')) &&
    !hasTargets(game, cardFace.script.spell, playerId, id)
  )
    return refuse('There are no legal targets for it.');
  return { ok: true };
}
export function abilitiesOf(game: Game, card: Card): { i: number; a: Activated }[] {
  const z = card.zone === 'hand' ? 'hand' : 'battlefield';
  return faceOf(card)
    .script.activated.map((ability, i) => ({ a: ability, i }))
    .filter(({ a: ability }) => (ability.zone ?? 'battlefield') === z && card.zone === z);
}
export function canActivate(game: Game, playerId: number, id: number, i: number, x = 0): Verdict {
  const card = game.cards[id];
  const ability = faceOf(card).script.activated[i];
  if (!ability || card.controller !== playerId) return refuse("You don't control it.");
  if (!hasTiming(game, playerId)) return refuse('Finish the current step first.');
  if (ability.sorcerySpeed && !sorceryTime(game, playerId))
    return refuse('That ability works only in your main phase.');
  if (ability.onceEver && card.spentAbilities?.includes(i)) return refuse('This can only be used once.');
  if (
    ability.oncePerTurn &&
    (ability.cost.loyalty !== undefined
      ? card.usedAbilities.some((u) => faceOf(card).script.activated[u]?.cost.loyalty !== undefined)
      : card.usedAbilities.includes(i))
  )
    return refuse('Already used this turn.');
  if (!canPayExtras(game, playerId, ability.cost, card))
    return refuse(
      ability.cost.tap && card.summoningSick && isType(card, 'Creature')
        ? 'It just arrived. Creatures need a turn before using {T} abilities.'
        : "You can't pay the cost.",
    );
  if (
    !planMana(
      game,
      playerId,
      ability.cost.mana,
      x,
      ability.cost.tap || ability.cost.sacrificeSelf ? id : undefined,
    )
  )
    return refuse('Not enough mana.');
  if (ability.effects[0]?.op === 'crew' && crewFor(game, card, ability.effects[0].amount) === null)
    return refuse('Not enough untapped creature power to crew it.');
  if (!hasTargets(game, ability.effects, playerId, id)) return refuse('There are no legal targets.');
  return { ok: true };
}
function crewFor(game: Game, card: Card, n: number): number[] | null {
  const cards = game.players[card.controller].battlefield
    .map((i) => game.cards[i])
    .filter((other) => other.id !== card.id && !other.tapped && isType(other, 'Creature'))
    .sort((a, b) => statsOf(game, a).power - statsOf(game, b).power);
  const one = cards.find((other) => statsOf(game, other).power >= n);
  if (one) return [one.id];
  const out: number[] = [];
  let s = 0;
  for (const other of cards) {
    out.push(other.id);
    s += statsOf(game, other).power;
    if (s >= n) return out;
  }
  return null;
}

// ---------- actions ----------
export function playLand(game: Game, playerId: number, id: number, face = 0): Verdict {
  const verdict = canPlayLand(game, playerId, id, face);
  if (!verdict.ok) return verdict;
  game.players[playerId].landsPlayed++;
  move(game, id, 'battlefield', { ctrl: playerId, face });
  say(game, playerId, `plays ${nameOf(game, id)}${game.cards[id].tapped ? ' (tapped)' : ''}.`, id);
  pump(game);
  return { ok: true };
}
export function cast(
  game: Game,
  playerId: number,
  id: number,
  o: { face?: number; x?: number } = {},
): Verdict {
  const verdict = canCast(game, playerId, id, o.face, o.x);
  if (!verdict.ok) return verdict;
  const card = game.cards[id];
  const face = o.face ?? 0;
  const cost = manaCostOf(game, playerId, card, face);
  if (game.pending?.kind === 'respond') game.pending = null;
  const from = card.zone;
  payMana(game, playerId, cost, o.x ?? 0);
  if (from === 'command') game.players[playerId].timesCast[id]++;
  move(game, id, 'stack');
  card.face = face;
  card.controller = playerId;
  const cardFace = faceOf(card);
  const perm = !cardFace.types.includes('Instant') && !cardFace.types.includes('Sorcery');
  const item = stackItem(
    game,
    'spell',
    card,
    perm
      ? cardFace.script.enchant
        ? [{ op: 'attach', to: { sel: 'target', spec: cardFace.script.enchant } }]
        : []
      : cardFace.script.spell.length
        ? cardFace.script.spell
        : cardFace.script.unread.length
          ? [{ op: 'manual', text: cardFace.text }]
          : [],
    cardFace.text,
  );
  item.x = o.x ?? 0;
  game.stack.push(item);
  say(game, playerId, `casts ${cardFace.name}${o.x ? ` with X = ${o.x}` : ''}.`, id);
  if (cardFace.script.additionalCost) payExtras(game, playerId, cardFace.script.additionalCost, card, item);
  fireTriggers(game, 'cast', { card, player: playerId });
  pump(game);
  return { ok: true };
}
export function activate(game: Game, playerId: number, id: number, i: number, x = 0): Verdict {
  const verdict = canActivate(game, playerId, id, i, x);
  if (!verdict.ok) return verdict;
  const card = game.cards[id];
  const ability = faceOf(card).script.activated[i];
  if (game.pending?.kind === 'respond') game.pending = null;
  payMana(
    game,
    playerId,
    ability.cost.mana,
    x,
    ability.cost.tap || ability.cost.sacrificeSelf ? id : undefined,
  );
  card.usedAbilities.push(i);
  if (ability.onceEver) (card.spentAbilities ??= []).push(i);
  const item = stackItem(game, 'ability', card, ability.effects, ability.text);
  item.controller = playerId;
  item.x = x;
  if (ability.effects[0]?.op === 'crew')
    for (const k of crewFor(game, card, ability.effects[0].amount)!) game.cards[k].tapped = true;
  game.stack.push(item);
  say(game, playerId, `uses ${faceOf(card).name}${ability.label ? ` (${ability.label})` : ''}.`, id);
  payExtras(game, playerId, ability.cost, card, item);
  pump(game);
  return { ok: true };
}
/** Leave the current main phase. */
export function endMainPhase(game: Game) {
  if (game.over || game.pending || game.stack.length) return;
  if (game.phase === 'main1') enterPhase(game, 'combat');
  else if (game.phase === 'main2') enterPhase(game, 'end');
  else return;
  pump(game);
}
export function declareAttack(game: Game, ds: { id: number; def: Target }[]) {
  if (game.phase !== 'attackers' || game.stage) return;
  game.stage = 1;
  const ok = ds.filter(
    (d) => canAttack(game, game.cards[d.id]) && game.cards[d.id].controller === game.active,
  );
  for (const id of game.players[game.active].battlefield) {
    const card = game.cards[id];
    const player = opponents(game, game.active)[0];
    if (
      player &&
      hasKeyword(game, card, 'mustattack') &&
      canAttack(game, card) &&
      !ok.some((d) => d.id === id)
    ) {
      ok.push({ id, def: { kind: 'player', id: player.id } });
      say(game, game.active, `has to attack with ${nameOf(game, id)}.`, id);
    }
  } // 508.1d
  for (const d of ok) {
    const card = game.cards[d.id];
    card.attacking = d.def;
    if (!hasKeyword(game, card, 'vigilance')) card.tapped = true;
  }
  game.version++;
  if (ok.length) {
    game.attacked = true;
    const by = new Map<string, string[]>();
    for (const d of ok) {
      const n = d.def.kind === 'player' ? game.players[d.def.id].name : nameOf(game, d.def.id);
      by.set(n, [...(by.get(n) ?? []), nameOf(game, d.id)]);
    }
    for (const [n, l] of by) say(game, game.active, `attacks ${n} with ${listNames(l)}.`, ok[0].id);
  }
  for (const d of ok)
    fireTriggers(game, 'attacks', {
      card: game.cards[d.id],
      player: defenderPlayer(game, d.def),
      def: d.def,
    });
  if (ok.length) fireTriggers(game, 'youAttack', { player: game.active });
  pump(game);
}
export function declareBlocks(game: Game, playerId: number, bs: { blocker: number; attacker: number }[]) {
  if (game.phase !== 'blockers' || game.blocksLeft[0] !== playerId) return;
  game.blocksLeft.shift();
  const per = new Map<number, number[]>();
  for (const b of bs) {
    const card = game.cards[b.blocker],
      other = game.cards[b.attacker];
    if (
      card.controller === playerId &&
      other.attacking &&
      defenderPlayer(game, other.attacking) === playerId &&
      canBlock(game, card, other)
    )
      per.set(other.id, [...(per.get(other.id) ?? []), card.id]);
  }
  for (const [a, l] of per) {
    const card = game.cards[a];
    if (hasKeyword(game, card, 'menace') && l.length < 2) continue;
    card.blocked = true;
    for (const b of l) {
      game.cards[b].blocking = a;
      fireTriggers(game, 'blocks', { card: game.cards[b] });
    }
    say(
      game,
      playerId,
      `blocks ${nameOf(game, a)} with ${l.map((x) => nameOf(game, x)).join(' and ')}.`,
      l[0],
    );
  }
  game.version++;
  pump(game);
}
/** 103.5c: the first mulligan is free in multiplayer games. Solo practice modes are just as kind. */
const freeMulligans = (game: Game) => (game.mode === 'duel' ? 0 : 1);
export function answer(game: Game, reply: Answer) {
  const prompt = game.pending;
  if (!prompt) return;
  game.pending = null;
  if (prompt.op === 'commandZone') {
    const card = game.cards[prompt.source!];
    if (reply.yes) {
      const cmd = nameOf(game, card.id);
      move(game, card.id, 'command');
      say(
        game,
        card.owner,
        `${cmd} goes back to the command zone.`,
        card.id,
        'You can cast your commander again from the command zone. It costs {2} more each time you do.',
      );
    }
    pump(game);
    return;
  }
  if (prompt.op === 'shock') {
    const card = game.cards[prompt.source!];
    if (reply.yes) payShock(game, card, prompt.amount ?? 2);
    pump(game);
    return;
  }
  if (prompt.op === 'manaCost') {
    const v = reply.targets?.[0]?.id;
    if (v !== undefined) tapMana(game, prompt.source!, prompt.amount!, prompt.modes![0], v);
    pump(game);
    return;
  }
  if (prompt.op === 'legend') {
    const keep = reply.targets?.[0]?.id ?? prompt.options![0].id;
    putInGraveyard(
      game,
      prompt.options!.map((target) => target.id).filter((id) => id !== keep),
      'is put into the graveyard',
    );
    pump(game);
    return;
  }
  if (prompt.kind === 'mulligan') {
    const player = game.players[prompt.player];
    if (reply.yes) {
      game.asked.push(prompt.player);
      const k = Math.min(6, player.mulligans - freeMulligans(game));
      if (k > 0)
        ask(game, {
          player: player.id,
          kind: 'bottom',
          title: `Put ${k} card${k > 1 ? 's' : ''} on the bottom of your library`,
          text: freeMulligans(game)
            ? 'Your first mulligan was free. After that, each one costs you a card.'
            : 'Each mulligan costs you a card in a two-player game.',
          options: player.hand.map((id) => ({ kind: 'card', id })),
          min: k,
          max: k,
          intent: 'lose',
        });
    } else {
      player.mulligans++;
      for (const id of player.hand) game.cards[id].zone = 'library';
      player.library.push(...player.hand);
      player.hand = [];
      shuffleLibrary(game, player);
      for (let k = 0; k < 7; k++) player.hand.push(takeTopCard(game, player)!);
      say(game, player.id, 'takes a mulligan.');
    }
    pump(game);
    return;
  }
  if (prompt.kind === 'bottom') {
    for (const target of reply.targets ?? []) move(game, target.id, 'library', { bottom: true });
    pump(game);
    return;
  }
  if (prompt.op === 'cleanup') {
    for (const target of reply.targets ?? []) discard(game, prompt.player, target.id);
    pump(game);
    return;
  }
  if (prompt.kind === 'respond') {
    const top = game.stack.at(-1);
    if (top) top.asked.push(prompt.player);
    else game.asked.push(prompt.player);
    pump(game);
    return;
  }
  const item = game.stack.at(-1);
  if (item) item.answer = reply;
  pump(game);
}

// ---------- effects ----------
function playersFor(game: Game, item: StackItem, who: Who, i: number): number[] {
  if (typeof who === 'object') return [who.p];
  switch (who) {
    case 'you':
      return [item.controller];
    case 'eachOpponent':
      return opponents(game, item.controller).map((player) => player.id);
    case 'each':
      return livingPlayers(game).map((player) => player.id);
    case 'target':
    case 'targetOpponent':
      return (item.targets[i] ?? []).filter((target) => target.kind === 'player').map((target) => target.id);
    case 'controller':
      return item.lastKnown ? [item.lastKnown.controller] : [];
    case 'that': {
      const target = item.lastTargets.find((option) => option.kind === 'player');
      return target
        ? [target.id]
        : item.cause?.player !== undefined
          ? [item.cause.player]
          : item.lastKnown
            ? [item.lastKnown.controller]
            : [];
    }
  }
}
function refTargets(game: Game, item: StackItem, selector: Selector, i: number): Target[] {
  if (selector.sel === 'target')
    return (item.targets[i] ?? []).filter(
      (target) => target.kind !== 'card' || game.cards[target.id].zone === 'battlefield',
    );
  if (selector.sel === 'all')
    return permanents(game)
      .filter((card) => matches(game, card, selector.filter, item.controller, item.card))
      .map((card) => ({ kind: 'card', id: card.id }));
  const id =
    selector.ref === 'self'
      ? item.card
      : selector.ref === 'attached'
        ? game.cards[item.card].attached
        : selector.ref === 'cause'
          ? item.cause?.card
          : null;
  if (selector.ref === 'target' || selector.ref === 'first')
    return (selector.ref === 'target' ? item.lastTargets : item.firstTargets).filter(
      (target) => target.kind !== 'card' || game.cards[target.id].zone === 'battlefield',
    );
  return id != null && game.cards[id].zone === 'battlefield' ? [{ kind: 'card', id }] : [];
}
const insertEffects = (item: StackItem, i: number, effects: Effect[], ts?: (Target[] | null)[]) => {
  item.effects.splice(i, 1, ...effects);
  item.targets.splice(i, 1, ...(ts ?? effects.map(() => null)));
};
const asTargets = (ids: number[]): Target[] => ids.map((id) => ({ kind: 'card', id }));

/** Runs effect i. Returns false when it needs an answer first. */
function runEffect(game: Game, item: StackItem, i: number): boolean {
  const effect = item.effects[i];
  const source = game.cards[item.card];
  const name = faceOf(source).name;
  if (targetSpecOf(effect) && !item.targets[i] && !chooseTargets(game, item, i)) return false;
  const ans = item.answer;
  item.answer = null;
  const targets = item.targets[i];
  if (targets?.length) {
    if (!item.firstTargets.length) item.firstTargets = targets;
    item.lastTargets = targets;
    const target = targets[0];
    if (target.kind === 'card') item.lastKnown = lastKnownOf(game, game.cards[target.id]);
  }
  if ('who' in effect && typeof effect.who !== 'object') {
    const ps = playersFor(game, item, effect.who, i);
    if (ps.length !== 1 || ps[0] !== item.controller || effect.who !== 'you') {
      insertEffects(
        item,
        i,
        ps.map((playerId) => ({ ...effect, who: { p: playerId } })),
        ps.map(() => null),
      );
      if (!ps.length) item.step = i - 1;
      else return runEffect(game, item, i);
      return true;
    }
  }
  const player =
    'who' in effect
      ? game.players[typeof effect.who === 'object' ? effect.who.p : item.controller]
      : game.players[item.controller];
  if (
    'who' in effect &&
    (player.lost ||
      ((player.seat === 'dummy' || player.seat === 'horde') &&
        ['draw', 'discard', 'search', 'scry'].includes(effect.op)))
  )
    return true;
  const n = (amount: Parameters<typeof amountOf>[1]) => amountOf(game, amount, item.controller, source, item);
  game.version++;
  const each = (selector: Selector, f: (c: Card) => void) => {
    for (const target of refTargets(game, item, selector, i))
      if (target.kind === 'card') f(game.cards[target.id]);
  };
  switch (effect.op) {
    case 'draw':
      drawCards(game, player.id, n(effect.amount));
      return true;
    case 'gain':
      gainLife(game, player.id, n(effect.amount));
      return true;
    case 'lose': {
      const k = n(effect.amount);
      player.life -= k;
      if (player.seat === 'horde') mill(game, player, k);
      say(game, player.id, `loses ${k} life.`);
      return true;
    }
    case 'mill':
      mill(game, player, n(effect.amount));
      return true;
    case 'playerCounter': {
      const k = n(effect.amount);
      if (player.seat === 'horde' || !k) return true;
      player.counters[effect.kind] = (player.counters[effect.kind] ?? 0) + k;
      say(
        game,
        player.id,
        `gets ${k} ${effect.kind} counter${k > 1 ? 's' : ''} (${player.counters[effect.kind]} now).`,
        item.card,
      );
      return true;
    }
    case 'scry':
    case 'surveil': {
      const k = Math.min(n(effect.amount), player.library.length);
      if (!k) return true;
      const top = player.library.slice(-k).reverse();
      if (!ans) {
        ask(game, {
          player: player.id,
          kind: 'scry',
          title:
            effect.op === 'scry'
              ? `Scry ${k}: which cards go to the bottom?`
              : `Surveil ${k}: which cards go to the graveyard?`,
          text: "Pick the cards you don't want to draw. The rest stay on top.",
          source: item.card,
          options: asTargets(top),
          min: 0,
          max: k,
          surveil: effect.op === 'surveil',
          intent: 'lose',
        });
        return false;
      }
      for (const target of ans.targets ?? [])
        move(game, target.id, effect.op === 'scry' ? 'library' : 'graveyard', { bottom: true });
      say(game, player.id, `${effect.op === 'scry' ? 'scries' : 'surveils'} ${k}.`);
      return true;
    }
    case 'discard': {
      const k = Math.min(n(effect.amount), player.hand.length);
      if (!k) return true;
      if (effect.hand || k === player.hand.length) {
        item.previousAmount += k;
        for (const id of player.hand.slice()) discard(game, player.id, id);
        return true;
      }
      if (effect.random) {
        for (let j = 0; j < k; j++)
          discard(game, player.id, player.hand[Math.floor(random(game) * player.hand.length)]);
        item.previousAmount += k;
        return true;
      }
      if (!ans) {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Discard ${k} card${k > 1 ? 's' : ''}`,
          text: item.text,
          source: item.card,
          options: asTargets(player.hand),
          min: k,
          max: k,
          intent: 'lose',
          op: 'discard',
        });
        return false;
      }
      for (const target of ans.targets ?? []) discard(game, player.id, target.id);
      item.previousAmount += k;
      return true;
    }
    case 'sacrifice': {
      let cards = player.battlefield
        .map((id) => game.cards[id])
        .filter((card) => matches(game, card, effect.filter, player.id, item.card));
      if (effect.greatest && cards.length) {
        const m = Math.max(...cards.map((card) => statsOf(game, card).power));
        cards = cards.filter((card) => statsOf(game, card).power === m);
      }
      const k = Math.min(n(effect.amount), cards.length);
      if (!k) return true;
      if (!ans && cards.length > k) {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Sacrifice ${k === 1 ? 'one' : k}`,
          text: item.text,
          source: item.card,
          options: asTargets(cards.map((card) => card.id)),
          min: k,
          max: k,
          intent: 'lose',
          op: 'sacrifice',
        });
        return false;
      }
      const ids = ans?.targets?.map((target) => target.id) ?? cards.map((card) => card.id);
      for (const id of ids) fireTriggers(game, 'sacrificed', { card: game.cards[id], player: player.id });
      item.lastKnown = lastKnownOf(game, game.cards[ids[0]]);
      putInGraveyard(game, ids, 'is sacrificed');
      return true;
    }
    case 'damage': {
      const from =
        effect.from === 'cause'
          ? item.cause?.card
          : effect.from === 'attached'
            ? source.attached
            : effect.from === 'first'
              ? item.firstTargets[0]?.id
              : effect.from === 'target'
                ? item.lastTargets[0]?.id
                : item.card;
      const card = game.cards[from ?? item.card] ?? source;
      const k = n(effect.amount);
      if (effect.to.sel === 'who') {
        for (const playerId of playersFor(game, item, effect.to.who, i))
          damage(game, card, { kind: 'player', id: playerId }, k);
        return true;
      }
      const options = refTargets(game, item, effect.to, i);
      const q = game.quiet;
      if (options.length > 4) {
        say(
          game,
          item.controller,
          `${nameOf(game, card.id)} deals ${k} to each of ${options.length} targets.`,
          card.id,
        );
        game.quiet = true;
      }
      options.forEach((target, j) =>
        damage(
          game,
          card,
          target,
          effect.divided ? Math.floor(k / options.length) + (j < k % options.length ? 1 : 0) : k,
        ),
      );
      game.quiet = q;
      return true;
    }
    case 'destroy': {
      const ids: number[] = [];
      each(effect.to, (card) => {
        if (hasKeyword(game, card, 'indestructible'))
          say(game, card.controller, `${nameOf(game, card.id)} is indestructible and survives.`, card.id);
        else if (card.counters.shield > 0) {
          card.counters.shield--;
          say(game, card.controller, `A shield counter saves ${nameOf(game, card.id)}.`, card.id);
        } else ids.push(card.id);
      });
      putInGraveyard(game, ids, 'is destroyed');
      return true;
    }
    case 'exile':
      each(effect.to, (card) => {
        say(game, card.controller, `${nameOf(game, card.id)} is exiled.`, card.id);
        move(game, card.id, 'exile');
      });
      return true;
    case 'bounce':
      each(effect.to, (card) => {
        say(game, card.controller, `${nameOf(game, card.id)} returns to its owner's hand.`, card.id);
        move(game, card.id, 'hand');
      });
      return true;
    case 'tuck':
      each(effect.to, (card) => move(game, card.id, 'library'));
      return true;
    case 'tap':
      each(effect.to, (card) => {
        card.tapped = true;
      });
      return true;
    case 'untap':
      each(effect.to, (card) => {
        card.tapped = false;
      });
      return true;
    case 'exert':
      each(effect.to, (card) => {
        card.skipUntap = true;
      });
      return true;
    case 'steal':
      each(effect.to, (card) => {
        leaveZone(game, card);
        card.controller = item.controller;
        card.summoningSick = true;
        card.attacking = null;
        game.players[item.controller].battlefield.push(card.id);
        say(game, item.controller, `takes control of ${nameOf(game, card.id)}.`, card.id);
      });
      return true;
    case 'sacrificeIt':
      each(effect.to, (card) => {
        fireTriggers(game, 'sacrificed', { card, player: card.controller });
        putInGraveyard(game, [card.id], 'is sacrificed');
      });
      return true;
    case 'pick':
    case 'noop':
      return true;
    case 'counters':
      each(effect.to, (card) => {
        const k = n(effect.amount);
        card.counters[effect.kind] = (card.counters[effect.kind] ?? 0) + k;
        say(
          game,
          card.controller,
          `${nameOf(game, card.id)} gets ${k} ${effect.kind} counter${k === 1 ? '' : 's'}.`,
          card.id,
        );
      });
      return true;
    case 'pump': {
      const a = n(effect.power) * (effect.negative?.[0] ? -1 : 1),
        t = n(effect.toughness) * (effect.negative?.[1] ? -1 : 1);
      each(effect.to, (card) => {
        card.tempPower += a;
        card.tempToughness += t;
        card.tempKeywords.push(...effect.keywords);
      });
      return true;
    }
    case 'token': {
      const k = Math.min(n(effect.amount), 60);
      if (!k) return true;
      const att = effect.attacking && source.attacking ? source.attacking : null;
      for (let j = 0; j < k; j++) createToken(game, player.id, effect.token, !!effect.tapped, att);
      say(
        game,
        player.id,
        `creates ${k} ${effect.token.power !== undefined ? `${effect.token.power}/${effect.token.toughness} ` : ''}${effect.token.name} token${k > 1 ? 's' : ''}.`,
      );
      return true;
    }
    case 'search': {
      const o = player.library.filter((id) => matches(game, game.cards[id], effect.filter, player.id));
      if (!ans && o.length) {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Search your library: choose ${effect.amount > 1 ? `up to ${effect.amount}` : 'a card'}`,
          text: item.text,
          source: item.card,
          options: asTargets(onePerName(game, o, effect.amount)),
          min: 0,
          max: Math.min(effect.amount, o.length),
          intent: 'keep',
          op: 'search',
        });
        return false;
      }
      const got = ans?.targets ?? [];
      for (const target of got)
        if (effect.destination !== 'top')
          move(game, target.id, effect.destination, { tapped: effect.tapped, ctrl: player.id });
      shuffleLibrary(game, player);
      if (effect.destination === 'top') for (const target of got) move(game, target.id, 'library');
      say(
        game,
        player.id,
        got.length && effect.destination === 'battlefield'
          ? `searches for ${got.map((target) => nameOf(game, target.id)).join(', ')} and shuffles.`
          : 'searches their library and shuffles.',
      );
      return true;
    }
    case 'fromHand': {
      const o = player.hand.filter((id) => matches(game, game.cards[id], effect.filter, player.id));
      if (!o.length) return true;
      if (!ans) {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: 'Put a card from your hand onto the battlefield',
          text: item.text,
          source: item.card,
          options: asTargets(o),
          min: 0,
          max: 1,
          intent: 'keep',
          op: 'fromHand',
        });
        return false;
      }
      for (const target of ans.targets ?? []) {
        move(game, target.id, 'battlefield', { tapped: effect.tapped, ctrl: player.id });
        if (effect.attacking && item.cause?.def) game.cards[target.id].attacking = item.cause.def;
        say(
          game,
          player.id,
          `puts ${nameOf(game, target.id)} onto the battlefield${effect.attacking ? ', attacking' : ''} for free.`,
          target.id,
        );
      }
      return true;
    }
    case 'returnFromGraveyard':
      for (const target of targets ?? [])
        if (game.cards[target.id].zone === 'graveyard') {
          say(game, item.controller, `returns ${nameOf(game, target.id)} from the graveyard.`, target.id);
          if (effect.destination === 'battlefield')
            move(game, target.id, 'battlefield', { tapped: effect.tapped, ctrl: item.controller });
          else move(game, target.id, effect.destination === 'hand' ? 'hand' : 'library');
        }
      return true;
    case 'exileGraveyard':
      for (const id of player.graveyard.slice()) move(game, id, 'exile');
      return true;
    case 'counter':
      for (const target of targets ?? []) {
        const entry = game.stack.find((stacked) => stacked.id === target.id);
        if (!entry) continue;
        const card = game.cards[entry.card];
        if (hasKeyword(game, card, 'uncounterable')) {
          say(game, entry.controller, `${nameOf(game, card.id)} can't be countered.`);
          continue;
        }
        if (effect.unless && payMana(game, entry.controller, [String(effect.unless)])) {
          say(game, entry.controller, `pays {${effect.unless}} to save ${nameOf(game, card.id)}.`);
          continue;
        }
        game.stack = game.stack.filter((stacked) => stacked !== entry);
        say(game, item.controller, `counters ${nameOf(game, card.id)}.`, card.id);
        move(game, card.id, 'graveyard');
      }
      return true;
    case 'mana':
      for (const u of effect.units) {
        const cs = abilityColors(game, item.controller, u);
        game.players[item.controller].manaPool[(cs[0] ?? 'C') as 'C']++;
      }
      return true;
    case 'fight': {
      const a =
        effect.fighter === 'self'
          ? source
          : effect.fighter === 'cause'
            ? game.cards[item.cause?.card ?? 0]
            : game.cards[item.firstTargets[0]?.id ?? 0];
      const b = refTargets(game, item, effect.to, i)[0];
      if (a?.zone === 'battlefield' && b) {
        const x = statsOf(game, a).power,
          y = statsOf(game, game.cards[b.id]).power;
        damage(game, a, b, x);
        damage(game, game.cards[b.id], { kind: 'card', id: a.id }, y);
      }
      return true;
    }
    case 'attach':
      each(effect.to, (card) => {
        source.attached = card.id;
        say(game, item.controller, `attaches ${name} to ${nameOf(game, card.id)}.`, item.card);
      });
      return true;
    case 'crew':
      if (source.zone === 'battlefield') source.crewed = true;
      return true;
    case 'extraLand':
      game.players[item.controller].extraLands++;
      return true;
    case 'extraCombat':
      game.extraCombats++;
      say(game, item.controller, 'gets an additional combat phase.');
      return true;
    case 'extraTurn':
      game.extraTurns++;
      say(game, item.controller, 'will take an extra turn.');
      return true;
    case 'win':
      for (const rival of opponents(game, item.controller))
        loseGame(game, rival, `${game.players[item.controller].name} won with ${name}`);
      return true;
    case 'proliferate':
      for (const card of permanents(game))
        for (const k in card.counters)
          if (
            card.counters[k] > 0 &&
            (card.controller === item.controller) !== (k.startsWith('-') || k === 'stun')
          )
            card.counters[k]++;
      for (const rival of livingPlayers(game))
        for (const k in rival.counters)
          if (rival.counters[k] > 0 && (rival.id === item.controller) !== (k === 'poison'))
            rival.counters[k]++;
      return true;
    case 'may': {
      if (
        !effect.effects.every(
          (inner) =>
            inner.op !== 'fromHand' ||
            player.hand.some((id) => matches(game, game.cards[id], inner.filter, player.id)),
        ) ||
        !hasTargets(game, effect.effects, item.controller, item.card)
      )
        return true;
      {
        const inner = effect.effects[0];
        if (
          (inner?.op === 'sacrifice' &&
            inner.who === 'you' &&
            !player.battlefield.some((id) =>
              matches(game, game.cards[id], inner.filter, player.id, item.card),
            )) ||
          (inner?.op === 'discard' && inner.who === 'you' && !player.hand.length)
        )
          return true;
      } // can't pay, so "if you do" can't happen
      if (!ans) {
        ask(game, {
          player: item.controller,
          kind: 'yesno',
          title: `${name}: use this?`,
          text: effect.text.replace(/~/g, name),
          source: item.card,
          min: 0,
          max: 0,
          intent: effect.effects.some((inner) => isHarmful(inner)) ? 'harm' : 'help',
          op: effect.effects[0]?.op,
        });
        return false;
      }
      if (!ans.yes) return true;
      insertEffects(item, i, [{ op: 'noop' }, ...effect.effects]);
      return true;
    }
    case 'modal':
      return true; // chosen on announcement
    case 'manual': {
      const seat = game.players[item.controller].seat;
      if (seat !== 'human') {
        say(
          game,
          item.controller,
          `${name}: “${effect.text.replace(/~/g, name)}” isn't automated, so it was skipped. Use the card menu if you want to apply it.`,
          item.card,
        );
        return true;
      }
      if (!ans) {
        ask(game, {
          player: item.controller,
          kind: 'manual',
          title: `${name}: do this part by hand`,
          text: effect.text.replace(/~/g, name).replace(/\n• /g, '\n• '),
          source: item.card,
          min: 0,
          max: 0,
        });
        return false;
      }
      return true;
    }
  }
}
const onePerName = (game: Game, ids: number[], n: number) => {
  const seen = new Map<string, number>();
  return ids
    .filter((id) => {
      const d = game.cards[id].def;
      const k = seen.get(d) ?? 0;
      seen.set(d, k + 1);
      return k < n;
    })
    .sort((a, b) => nameOf(game, a).localeCompare(nameOf(game, b)));
};

export function createToken(
  game: Game,
  playerId: number,
  spec: TokenSpec,
  tapped = false,
  att: Target | null = null,
) {
  const card = createCard(game, defineToken(spec).id, playerId, 'gone');
  card.zone = 'stack';
  move(game, card.id, 'battlefield', { ctrl: playerId, tapped });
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
export function gainLife(game: Game, playerId: number, k: number) {
  if (k <= 0) return;
  const player = game.players[playerId];
  if (player.seat === 'horde') return;
  player.life += k;
  say(game, playerId, `gains ${k} life.`);
  fireTriggers(game, 'gainLife', { player: playerId });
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

export function damage(game: Game, source: Card, target: Target, k: number, combat = false) {
  if (k <= 0) return;
  const kw = statsOf(game, source).keywords;
  game.version++;
  if (target.kind === 'player') {
    const player = game.players[target.id];
    if (player.lost) return;
    const poison = (kw.has('infect') ? k : 0) + (combat ? (faceOf(source).script.toxic ?? 0) : 0);
    if (poison && player.seat !== 'horde') {
      player.counters.poison = (player.counters.poison ?? 0) + poison;
      say(
        game,
        player.id,
        `gets ${poison} poison counter${poison > 1 ? 's' : ''} (${player.counters.poison} of 10).`,
        source.id,
        'A player with ten poison counters loses, no matter how much life they have.',
      );
    }
    game.players[source.controller].damageDealt += player.id !== source.controller ? k : 0;
    if (player.seat === 'horde') {
      if (!combat)
        say(game, source.controller, `${nameOf(game, source.id)} deals ${k} to the horde.`, source.id);
      const q = game.quiet;
      if (combat) game.quiet = true;
      mill(game, player, k);
      game.quiet = q;
    } else {
      if (!kw.has('infect')) player.life -= k;
      if (!combat)
        say(
          game,
          source.controller,
          `${nameOf(game, source.id)} deals ${k} to ${player.name} (${player.life} life).`,
          source.id,
        );
      if (combat && source.commander) {
        player.commanderDamage[source.id] = (player.commanderDamage[source.id] ?? 0) + k;
      }
    }
    fireTriggers(game, 'damagesPlayer', { card: source, player: target.id, combat });
  } else if (target.kind === 'card') {
    const card = game.cards[target.id];
    if (
      card.zone !== 'battlefield' ||
      faceOf(source).colors.some((x) => statsOf(game, card).protection.has(x))
    )
      return;
    if (card.counters.shield > 0) {
      card.counters.shield--;
      say(game, card.controller, `A shield counter protects ${nameOf(game, card.id)}.`, card.id);
      return;
    } // 122.1c
    if (isType(card, 'Planeswalker') && !isType(card, 'Creature'))
      card.counters.loyalty = (card.counters.loyalty ?? 0) - k;
    else {
      if (kw.has('infect') || kw.has('wither')) card.counters['-1/-1'] = (card.counters['-1/-1'] ?? 0) + k;
      else card.damage += k;
      if (kw.has('deathtouch')) card.deathtouched = true;
    }
    if (!combat)
      say(
        game,
        source.controller,
        `${nameOf(game, source.id)} deals ${k} to ${nameOf(game, card.id)}.`,
        source.id,
      );
  }
  if (kw.has('lifelink')) gainLife(game, source.controller, k);
}

function payShock(game: Game, card: Card, n: number) {
  game.players[card.controller].life -= n;
  card.tapped = false;
  game.version++;
  say(game, card.controller, `pays ${n} life, so ${nameOf(game, card.id)} is untapped.`, card.id);
}

// ---------- state-based actions ----------
export function loseGame(game: Game, player: Player, why: string) {
  if (player.lost) return;
  player.lost = true;
  player.lostBecause = why;
  say(game, player.id, `is out of the game: ${why}.`);
  // 800.4a: everything they own leaves, and anything they had borrowed goes back.
  for (const id of player.battlefield.slice()) {
    const card = game.cards[id];
    if (card.owner !== player.id && !game.players[card.owner].lost) {
      leaveZone(game, card);
      card.controller = card.owner;
      card.attacking = null;
      card.blocking = null;
      card.summoningSick = true;
      game.players[card.owner].battlefield.push(id);
    }
  }
  for (const card of permanents(game))
    if (card.owner === player.id || card.controller === player.id) {
      leaveZone(game, card);
      card.zone = 'gone';
    }
  for (const card of permanents(game)) {
    if (card.attached !== null && game.cards[card.attached].zone !== 'battlefield') {
      card.attached = null;
      card.lostHost = true;
    }
    if (card.blocking !== null && game.cards[card.blocking].zone !== 'battlefield') card.blocking = null;
  }
  game.stack = game.stack.filter((item) => item.controller !== player.id);
  game.triggers = game.triggers.filter((item) => item.controller !== player.id);
  game.blocksLeft = game.blocksLeft.filter((x) => x !== player.id);
  for (const card of permanents(game))
    if (card.attacking && defenderPlayer(game, card.attacking) === player.id) card.attacking = null;
  if (game.pending?.player === player.id) game.pending = null;
  game.version++;
}
function checkStateBasedActions(game: Game): boolean {
  let did = false;
  for (const player of game.players) {
    if (player.lost || player.seat === 'horde') continue;
    const cmd = Object.entries(player.commanderDamage).find(([, d]) => d >= 21);
    const why =
      player.life <= 0
        ? 'no life left'
        : player.drewFromEmpty
          ? 'had to draw from an empty library'
          : (player.counters.poison ?? 0) >= 10
            ? 'ten poison counters'
            : cmd
              ? `21 commander damage from ${nameOf(game, +cmd[0])}`
              : '';
    if (why) {
      loseGame(game, player, why);
      did = true;
    }
  }
  const dead: number[] = [],
    zero: number[] = [];
  for (const card of permanents(game)) {
    const both = Math.min(card.counters['+1/+1'] ?? 0, card.counters['-1/-1'] ?? 0);
    if (both > 0) {
      card.counters['+1/+1'] -= both;
      card.counters['-1/-1'] -= both;
      game.version++;
    } // 704.5q
    if (isType(card, 'Creature')) {
      const stats = statsOf(game, card);
      if (stats.toughness <= 0) zero.push(card.id);
      else if ((card.damage >= stats.toughness || card.deathtouched) && !stats.keywords.has('indestructible'))
        dead.push(card.id);
    } else if (isType(card, 'Planeswalker') && (card.counters.loyalty ?? 0) <= 0) zero.push(card.id);
    if (
      faceOf(card).subtypes.includes('Aura') &&
      card.attached === null &&
      card.lostHost &&
      !game.stack.some((item) => item.card === card.id)
    )
      zero.push(card.id);
  }
  if (dead.length || zero.length) {
    putInGraveyard(game, [...zero, ...dead]);
    did = true;
  }
  for (const player of game.players) {
    const seen = new Map<string, number>();
    for (const id of player.battlefield) {
      const face = faceOf(game.cards[id]);
      if (!face.supertypes.includes('Legendary')) continue;
      const old = seen.get(face.name);
      if (old === undefined) {
        seen.set(face.name, id);
        continue;
      }
      const same = player.battlefield.filter(
        (x) =>
          faceOf(game.cards[x]).name === face.name && faceOf(game.cards[x]).supertypes.includes('Legendary'),
      );
      did = true; // 704.5j
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Legend rule: which ${face.name} do you keep?`,
          text: 'You can control only one legendary permanent with the same name. The others go to the graveyard.',
          options: asTargets(same),
          min: 1,
          max: 1,
          intent: 'keep',
          op: 'legend',
        });
        return true;
      }
      say(game, player.id, `Legend rule: only one ${face.name} can stay.`, id);
      putInGraveyard(
        game,
        same.filter((x) => x !== id),
        'is put into the graveyard',
      );
      break;
    }
  }
  for (const player of game.players) {
    if (player.lost) continue;
    for (const id of player.battlefield) {
      const card = game.cards[id];
      if (!card.shockLife) continue;
      const n = card.shockLife;
      card.shockLife = 0;
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'yesno',
          title: `${nameOf(game, id)}: pay ${n} life?`,
          text: `If you do, it enters untapped and you can use it now. You have ${player.life} life.`,
          source: id,
          min: 0,
          max: 0,
          intent: 'help',
          op: 'shock',
          amount: n,
        });
        return true;
      }
      if (player.life > 12) payShock(game, card, n);
      did = true;
    }
    for (const key in player.timesCast) {
      const id = +key,
        card = game.cards[id];
      if (!card.askCommandZone) continue;
      card.askCommandZone = false;
      const zone = card.zone;
      if (zone === 'gone' || zone === 'command' || zone === 'stack' || zone === 'battlefield') continue;
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'yesno',
          title: `Put ${nameOf(game, id)} in the command zone?`,
          text: `Otherwise it goes to your ${zone}. From the command zone, you can cast it again for {2} more each time.`,
          source: id,
          min: 0,
          max: 0,
          intent: 'help',
          op: 'commandZone',
        });
        return true;
      }
      const nm = nameOf(game, id);
      move(game, id, 'command');
      say(game, player.id, `${nm} goes back to the command zone.`, id);
      did = true;
    }
  }
  // Results
  const left = livingPlayers(game);
  const human = game.players.find((player) => player.seat === 'human');
  const horde = game.players.find((player) => player.seat === 'horde');
  if (
    horde &&
    !horde.lost &&
    !horde.library.length &&
    !horde.battlefield.some((id) => isType(game.cards[id], 'Creature')) &&
    game.phase !== 'setup'
  ) {
    loseGame(game, horde, 'the horde has run out');
    return true;
  }
  if (!game.over && (left.length <= 1 || (human?.lost && !game.quiet))) {
    game.over = true;
    game.winner = left.length === 1 ? left[0].id : (left.sort((a, b) => b.life - a.life)[0]?.id ?? null);
    game.pending = null;
    game.stack = [];
    game.triggers = [];
    if (left.length === 1) say(game, game.winner!, 'wins the game!');
  }
  return did;
}

// ---------- phases ----------
function enterPhase(game: Game, ph: Phase) {
  game.phase = ph;
  game.stage = 0;
  game.asked = [];
  for (const player of game.players) {
    player.manaPool.W =
      player.manaPool.U =
      player.manaPool.B =
      player.manaPool.R =
      player.manaPool.G =
      player.manaPool.C =
        0;
  }
}
export function instantsReady(game: Game, playerId: number): boolean {
  return game.players[playerId].hand.some((id) => {
    const card = game.cards[id];
    const face = faceOf(card);
    if (!isInstant(game, card) || !planMana(game, playerId, manaCostOf(game, playerId, card), 0))
      return false;
    return !(face.types.includes('Instant') && !hasTargets(game, face.script.spell, playerId, id));
  });
}
function offerWindow(game: Game, title: string, text: string, asked: number[], not: number): boolean {
  for (const player of game.players)
    if (
      player.seat === 'human' &&
      !player.lost &&
      player.id !== not &&
      !asked.includes(player.id) &&
      instantsReady(game, player.id)
    ) {
      ask(game, { player: player.id, kind: 'respond', title, text, min: 0, max: 0 });
      return true;
    }
  return false;
}
function beginTurn(game: Game) {
  game.turn++;
  if (game.turn > 1) {
    if (game.extraTurns > 0) game.extraTurns--;
    else {
      let n = game.active;
      do n = (n + 1) % game.players.length;
      while (game.players[n].lost);
      if (game.players[n].seat === 'horde' && game.hordeSetup > 0) {
        game.hordeSetup--;
      } else game.active = n;
      if (game.players[game.active].seat === 'dummy') {
        let k = game.active;
        do k = (k + 1) % game.players.length;
        while (game.players[k].lost || game.players[k].seat === 'dummy');
        game.active = k;
      }
    }
  }
  const player = game.players[game.active];
  enterPhase(game, 'untap');
  player.landsPlayed = 0;
  player.extraLands = 0;
  game.attacked = false;
  say(game, player.id, `Turn ${game.turn}: ${player.name}`);
  for (const id of player.battlefield) {
    const card = game.cards[id];
    card.summoningSick = false;
    if (card.skipUntap) card.skipUntap = false;
    else if (card.counters.stun > 0) card.counters.stun--;
    else if (!hasKeyword(game, card, 'nountap')) card.tapped = false;
  }
  for (const card of permanents(game)) card.usedAbilities = [];
  game.version++;
}
function hordeMain(game: Game, player: Player) {
  // Flip until a real card shows up. Tokens arrive together, then that card is cast.
  let toks = 0;
  while (player.library.length) {
    const id = player.library.pop()!;
    const card = game.cards[id];
    card.zone = 'stack';
    if (card.token) {
      move(game, id, 'battlefield', { ctrl: player.id });
      toks++;
      continue;
    }
    const face = faceOf(card);
    if (toks) say(game, player.id, `${toks} creature${toks > 1 ? 's' : ''} join the horde.`);
    say(game, player.id, `casts ${face.name}.`, id);
    const spell = face.types.includes('Instant') || face.types.includes('Sorcery');
    const item = stackItem(game, 'spell', card, spell ? face.script.spell : [], face.text);
    game.stack.push(item);
    return;
  }
  if (toks) say(game, player.id, `${toks} creature${toks > 1 ? 's' : ''} join the horde.`);
}
function combatDamage(game: Game) {
  const cards = attackers(game);
  const bl = (a: Card) => permanents(game).filter((b) => b.blocking === a.id);
  const firsts = [...cards, ...permanents(game).filter((card) => card.blocking !== null)].some(
    (card) => hasKeyword(game, card, 'first strike') || hasKeyword(game, card, 'double strike'),
  );
  const hits = (card: Card, first: boolean) => {
    const d = hasKeyword(game, card, 'double strike'),
      f = hasKeyword(game, card, 'first strike');
    return first ? f || d : !f || d;
  };
  if (game.stage === 0 && !firsts) game.stage = 1;
  const first = game.stage === 0;
  game.stage++;
  const todo: [Card, Target, number][] = [];
  for (const a of cards) {
    const group = bl(a);
    if (hits(a, first)) {
      let k = Math.max(0, statsOf(game, a).power);
      const dt = hasKeyword(game, a, 'deathtouch');
      if (!a.blocked) todo.push([a, a.attacking!, k]);
      else {
        group.sort(
          (card, other) =>
            statsOf(game, card).toughness - card.damage - (statsOf(game, other).toughness - other.damage),
        );
        const tr = hasKeyword(game, a, 'trample');
        group.forEach((b, i) => {
          const need = dt ? 1 : Math.max(1, statsOf(game, b).toughness - b.damage);
          const d = i === group.length - 1 && !tr ? k : Math.min(k, need);
          if (d > 0) todo.push([a, { kind: 'card', id: b.id }, d]);
          k -= d;
        });
        if (tr && k > 0) todo.push([a, a.attacking!, k]);
      }
    }
    for (const b of group)
      if (hits(b, first)) todo.push([b, { kind: 'card', id: a.id }, Math.max(0, statsOf(game, b).power)]);
  }
  for (const [card, target, k] of todo) damage(game, card, target, k, true);
  for (const player of game.players) {
    const h = todo.filter(([, target, k]) => target.kind === 'player' && target.id === player.id && k > 0);
    if (h.length)
      say(
        game,
        player.id,
        player.seat === 'horde'
          ? `takes ${h.reduce((a, x) => a + x[2], 0)} combat damage, so it loses that many cards (${player.library.length} left).`
          : `takes ${h.reduce((a, x) => a + x[2], 0)} combat damage from ${listNames(h.map((x) => nameOf(game, x[0].id)))} (${player.life} life).`,
        h[0][0].id,
      );
  }
}
function endCombat(game: Game) {
  for (const card of permanents(game)) {
    card.attacking = null;
    card.blocking = null;
    card.blocked = false;
  }
  game.version++;
}

/** One automatic step. Returns false when the active phase waits for a player. */
function advance(game: Game): boolean {
  const player = game.players[game.active];
  switch (game.phase) {
    case 'setup': {
      for (const rival of game.players)
        if ((rival.seat === 'human' || rival.seat === 'ai') && !game.asked.includes(rival.id)) {
          const lands = rival.hand.filter((id) => isType(game.cards[id], 'Land')).length;
          ask(game, {
            player: rival.id,
            kind: 'mulligan',
            title: 'Keep this hand?',
            text: `${lands} land${lands === 1 ? '' : 's'} and ${7 - lands} spells.${rival.mulligans ? '' : freeMulligans(game) ? ' Your first mulligan is free.' : ' With only two players, every mulligan costs a card.'}`,
            options: asTargets(rival.hand),
            min: 0,
            max: 0,
          });
          return true;
        }
      beginTurn(game);
      return true;
    }
    case 'untap':
      enterPhase(game, 'upkeep');
      fireTriggers(game, 'upkeep', { player: game.active });
      return true;
    case 'upkeep':
      enterPhase(game, 'draw');
      if (player.seat === 'human' || player.seat === 'ai') {
        if (!(game.turn === 1 && game.mode === 'duel')) drawCards(game, game.active, 1);
        fireTriggers(game, 'draw', { player: game.active });
      }
      return true;
    case 'draw':
      enterPhase(game, 'main1');
      fireTriggers(game, 'main', { player: game.active });
      if (player.seat === 'horde') {
        game.stage = 1;
        hordeMain(game, player);
      }
      return true;
    case 'main1':
      if (player.seat === 'horde') {
        enterPhase(game, 'combat');
        return true;
      }
      return false;
    case 'main2':
      if (player.seat === 'horde') {
        enterPhase(game, 'end');
        return true;
      }
      return false;
    case 'combat':
      if (game.stage === 0) {
        game.stage = 1;
        fireTriggers(game, 'combat', { player: game.active });
        return true;
      }
      enterPhase(game, 'attackers');
      return true;
    case 'attackers':
      if (game.stage === 0) {
        if (player.battlefield.some((id) => canAttack(game, game.cards[id]))) return false;
        enterPhase(game, 'main2');
        return true;
      }
      if (!attackers(game).length) {
        endCombat(game);
        enterPhase(game, 'main2');
        return true;
      }
      if (
        offerWindow(
          game,
          'Attackers are declared',
          'Last chance to act before blocks: kill, tap or bounce an attacker now.',
          game.asked,
          -1,
        )
      )
        return true;
      {
        const ds = new Set(attackers(game).map((a) => defenderPlayer(game, a.attacking!)));
        enterPhase(game, 'blockers');
        game.blocksLeft = [...ds].filter((d) =>
          permanents(game).some(
            (b) =>
              b.controller === d &&
              attackers(game).some((a) => defenderPlayer(game, a.attacking!) === d && canBlock(game, b, a)),
          ),
        );
        return true;
      }
    case 'blockers':
      if (game.blocksLeft.length) return false;
      enterPhase(game, 'tricks');
      return true;
    case 'tricks':
      if (
        offerWindow(
          game,
          'Blocks are locked in',
          'Combat tricks work best here: the other player can no longer change their blocks.',
          game.asked,
          -1,
        )
      )
        return true;
      enterPhase(game, 'damage');
      return true;
    case 'damage':
      if (game.stage < 2) {
        combatDamage(game);
        return true;
      }
      endCombat(game);
      if (game.extraCombats > 0) {
        game.extraCombats--;
        enterPhase(game, 'combat');
      } else enterPhase(game, 'main2');
      return true;
    case 'end':
      if (game.stage === 0) {
        game.stage = 1;
        fireTriggers(game, 'end', { player: game.active });
        return true;
      }
      if (
        offerWindow(
          game,
          `${player.name}'s turn is ending`,
          'A good time for instants and flash creatures: your own turn is next, so your mana comes right back.',
          game.asked,
          game.active,
        )
      )
        return true;
      enterPhase(game, 'cleanup');
      return true;
    case 'cleanup': {
      const over = player.hand.length - 7;
      if (
        (player.seat === 'human' || player.seat === 'ai') &&
        over > 0 &&
        !statics(game).some(
          ({ source, ability }) => ability.kind === 'noMaxHand' && source.controller === player.id,
        )
      ) {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Discard down to 7 cards`,
          text: `You have ${player.hand.length} cards. The maximum hand size is 7 at the end of your turn.`,
          options: asTargets(player.hand),
          min: over,
          max: over,
          intent: 'lose',
          op: 'cleanup',
        });
        return true;
      }
      for (const card of permanents(game)) {
        card.damage = 0;
        card.deathtouched = false;
        card.tempPower = card.tempToughness = 0;
        card.tempKeywords = [];
        card.crewed = false;
      }
      game.version++;
      beginTurn(game);
      return true;
    }
  }
}
export type Waiting = { player: number; kind: 'prompt' | 'main' | 'attack' | 'block' } | null;
export function waiting(game: Game): Waiting {
  if (game.over) return null;
  if (game.pending) return { player: game.pending.player, kind: 'prompt' };
  if (game.stack.length || game.triggers.length) return null;
  if (game.phase === 'main1' || game.phase === 'main2')
    return game.players[game.active].seat === 'horde' ? null : { player: game.active, kind: 'main' };
  if (
    game.phase === 'attackers' &&
    game.stage === 0 &&
    game.players[game.active].battlefield.some((id) => canAttack(game, game.cards[id]))
  )
    return { player: game.active, kind: 'attack' };
  if (game.phase === 'blockers' && game.blocksLeft.length)
    return { player: game.blocksLeft[0], kind: 'block' };
  return null;
}

export function pump(game: Game) {
  for (let guard = 0; guard < 4000; guard++) {
    if (game.over || game.pending) return;
    const top = game.stack.at(-1);
    if (!top?.resolving) {
      let loops = 0;
      while (checkStateBasedActions(game) && loops++ < 50) if (game.over) return;
      if (game.over || game.pending) return;
      if (game.players[game.active].lost && game.phase !== 'setup' && !game.stack.length) {
        game.triggers = [];
        endCombat(game);
        for (const card of permanents(game)) {
          card.damage = 0;
          card.tempPower = card.tempToughness = 0;
          card.tempKeywords = [];
        }
        beginTurn(game);
        continue;
      }
      // Active player's triggers go on the stack first, so they resolve last.
      if (game.triggers.length && (!top || top.announced)) {
        const ord = (item: StackItem) =>
          (item.controller - game.active + game.players.length) % game.players.length;
        const ts = game.triggers.reverse().sort((a, b) => ord(a) - ord(b));
        game.triggers = [];
        game.stack.push(...ts);
        if (game.stack.length > 250) {
          say(game, game.active, 'Too many triggers at once, so the rest were skipped.');
          game.stack.length = 100;
        }
        continue;
      }
    }
    if (top) {
      step(game, top);
      continue;
    }
    if (!advance(game)) return;
  }
}
function step(game: Game, item: StackItem) {
  const card = game.cards[item.card];
  if (!item.announced) {
    // Costs like "sacrifice a creature" are paid up front.
    while (
      item.effects.length &&
      (item.effects[0].op === 'sacrifice' || item.effects[0].op === 'discard') &&
      item.effects[0].who === 'you' &&
      item.kind === 'spell' &&
      faceOf(card).script.additionalCost &&
      !item.asked.includes(-1)
    ) {
      const n = item.effects.length;
      if (!runEffect(game, item, 0)) return;
      item.effects.splice(0, 1);
      item.targets.splice(0, 1);
      if (item.effects.length < n) item.asked.push(-1);
    }
    for (let i = 0; i < item.effects.length; i++) {
      const effect = item.effects[i];
      if (effect.op === 'modal') {
        const ok = effect.modes
          .map((m, k) => ({ m, k }))
          .filter(({ m }) => hasTargets(game, m.effects, item.controller, item.card));
        if (!ok.length) {
          insertEffects(item, i, []);
          i--;
          continue;
        }
        if (!item.answer) {
          ask(game, {
            player: item.controller,
            kind: 'mode',
            title: `${faceOf(card).name}: choose ${effect.choose === 1 ? 'one' : effect.upTo ? `up to ${effect.choose}` : effect.choose}`,
            source: item.card,
            modes: ok.map(({ m }) => m.text.replace(/~/g, faceOf(card).name)),
            min: 1,
            max: 1,
          });
          return;
        }
        const pick = ok[item.answer.mode ?? 0];
        item.answer = null;
        const rest = effect.modes.filter((_, k) => k !== pick.k);
        const more =
          effect.choose > 1 && rest.length
            ? [
                {
                  ...effect,
                  choose: effect.choose - 1,
                  modes:
                    effect.upTo && !effect.modes.some((m) => m.text === 'No more')
                      ? [...rest, { text: 'No more', effects: [] }]
                      : rest,
                } as Effect,
              ]
            : [];
        insertEffects(item, i, [...pick.m.effects, ...(pick.m.text === 'No more' ? [] : more)]);
        i--;
        continue;
      }
      if (effect.op !== 'may' && !chooseTargets(game, item, i)) return;
    }
    item.announced = true;
    return;
  }
  if (!item.resolving) {
    if (
      item.kind === 'spell' &&
      offerWindow(
        game,
        `${game.players[item.controller].name} casts ${faceOf(card).name}`,
        'You can respond before it resolves. The last thing put on the stack happens first.',
        item.asked,
        item.controller,
      )
    )
      return;
    item.resolving = true;
    const targets = item.targets.flatMap((options) => options ?? []);
    // 608.2b: check every target again. Illegal ones are ignored; if they're all illegal, nothing happens.
    if (targets.length) {
      item.targets = item.targets.map((options, k) => {
        const wanted = options?.length ? targetSpecOf(item.effects[k]) : null;
        if (!options || !wanted) return options;
        const ok = legalTargets(game, wanted, item.controller, item.card);
        return options.filter((target) => ok.some((option) => sameTarget(option, target)));
      });
      if (!item.targets.some((options) => options?.length)) {
        say(
          game,
          item.controller,
          `${faceOf(card).name} does nothing: its target is no longer legal.`,
          card.id,
          'Targets are checked twice: when you choose them, and again when the spell or ability resolves.',
        );
        finish(game, item);
        return;
      }
    }
    const cardFace = faceOf(card);
    if (item.kind === 'spell' && !cardFace.types.includes('Instant') && !cardFace.types.includes('Sorcery')) {
      card.controller = item.controller;
      const face = card.face;
      move(game, card.id, 'battlefield', { ctrl: item.controller, face });
    }
  }
  while (item.step < item.effects.length) {
    if (!runEffect(game, item, item.step)) return;
    item.step++;
    if (game.over) return;
  }
  finish(game, item);
}
function finish(game: Game, item: StackItem) {
  game.stack = game.stack.filter((entry) => entry !== item);
  const card = game.cards[item.card];
  if (item.kind === 'spell' && card.zone === 'stack') move(game, card.id, 'graveyard');
}

// ---------- by-hand controls ----------
export type HandChange =
  | { change: 'move'; id: number; to: Zone; bottom?: boolean; controller?: number; tapped?: boolean }
  | { change: 'tap'; id: number }
  | { change: 'counter'; id: number; kind: string; amount: number }
  | { change: 'damage'; id: number; amount: number }
  | { change: 'pump'; id: number; power: number; toughness: number }
  | { change: 'attach'; id: number; to: number | null }
  | { change: 'copy'; id: number }
  | { change: 'flip'; id: number }
  | { change: 'control'; id: number; player: number }
  | { change: 'life'; player: number; amount: number }
  | { change: 'setLife'; player: number; amount: number }
  | { change: 'draw'; player: number; amount: number }
  | { change: 'mill'; player: number; amount: number }
  | { change: 'shuffle'; player: number }
  | { change: 'token'; player: number; token: TokenSpec; amount?: number }
  | { change: 'mana'; player: number; color: string }
  | { change: 'playerCounter'; player: number; kind: string; amount: number }
  | { change: 'commanderDamage'; player: number; id: number; amount: number }
  | { change: 'discard'; player: number; id: number }
  | { change: 'destroy'; id: number }
  | { change: 'untapAll'; player: number };
function describeHandChange(game: Game, change: HandChange, n: string): string {
  const who = 'player' in change ? game.players[change.player].name : '';
  switch (change.change) {
    case 'move':
      return `${n} moved to ${change.to === 'battlefield' ? 'the battlefield' : change.to}`;
    case 'destroy':
      return `${n} put in the graveyard`;
    case 'tap':
      return `${n} ${game.cards[change.id].tapped ? 'tapped' : 'untapped'}`;
    case 'counter':
      return `${n} ${change.amount > 0 ? 'gets' : 'loses'} a ${change.kind} counter`;
    case 'damage':
      return `${change.amount} damage to ${n}`;
    case 'pump':
      return `${n} gets +${change.power}/+${change.toughness} this turn`;
    case 'attach':
      return change.to === null ? `${n} unattached` : `${n} attached to ${nameOf(game, change.to)}`;
    case 'copy':
      return `copied ${n}`;
    case 'flip':
      return `${n} turned over`;
    case 'control':
      return `${who} controls ${n}`;
    case 'playerCounter':
      return `${who} ${change.amount > 0 ? 'gets' : 'loses'} a ${change.kind} counter`;
    case 'life':
      return `${who} ${change.amount < 0 ? 'loses' : 'gains'} ${Math.abs(change.amount)} life`;
    case 'setLife':
      return `${who} set to ${change.amount} life`;
    case 'draw':
      return `${who} draws ${change.amount}`;
    case 'mill':
      return `${who} mills ${change.amount}`;
    case 'shuffle':
      return `${who}'s library shuffled`;
    case 'token':
      return `${who} gets ${(change.amount ?? 1) > 1 ? change.amount : 'a'} ${change.token.power !== undefined ? `${change.token.power}/${change.token.toughness} ` : ''}${change.token.name} token${(change.amount ?? 1) > 1 ? 's' : ''}`;
    case 'mana':
      return `${who} gets one mana`;
    case 'commanderDamage':
      return `${who} takes ${change.amount} commander damage from ${n}`;
    case 'discard':
      return `${who} discards ${n}`;
    case 'untapAll':
      return `${who} untaps everything`;
  }
}
export function changeByHand(game: Game, change: HandChange) {
  game.version++;
  const n = 'id' in change && game.cards[change.id] ? nameOf(game, change.id) : '';
  switch (change.change) {
    case 'move':
      move(game, change.id, change.to, {
        bottom: change.bottom,
        ctrl: change.controller,
        tapped: change.tapped,
      });
      break;
    case 'destroy':
      putInGraveyard(game, [change.id]);
      break;
    case 'tap':
      game.cards[change.id].tapped = !game.cards[change.id].tapped;
      break;
    case 'counter': {
      const card = game.cards[change.id];
      card.counters[change.kind] = Math.max(0, (card.counters[change.kind] ?? 0) + change.amount);
      break;
    }
    case 'damage':
      damage(game, game.cards[change.id], { kind: 'card', id: change.id }, change.amount);
      break;
    case 'pump':
      game.cards[change.id].tempPower += change.power;
      game.cards[change.id].tempToughness += change.toughness;
      break;
    case 'attach':
      game.cards[change.id].attached = change.to;
      break;
    case 'flip': {
      const card = game.cards[change.id];
      card.face = card.face ? 0 : getDef(card.def).faces.length > 1 ? 1 : 0;
      break;
    }
    case 'copy': {
      const card = game.cards[change.id];
      const other = createCard(game, card.def, card.controller, 'gone');
      other.token = true;
      other.zone = 'stack';
      other.face = card.face;
      move(game, other.id, 'battlefield', { ctrl: card.controller, face: card.face });
      break;
    }
    case 'control': {
      const card = game.cards[change.id];
      leaveZone(game, card);
      card.controller = change.player;
      game.players[change.player].battlefield.push(card.id);
      break;
    }
    case 'life':
      game.players[change.player].life += change.amount;
      break;
    case 'setLife':
      game.players[change.player].life = change.amount;
      break;
    case 'draw':
      drawCards(game, change.player, change.amount);
      break;
    case 'mill':
      mill(game, game.players[change.player], change.amount);
      break;
    case 'shuffle':
      shuffleLibrary(game, game.players[change.player]);
      break;
    case 'token':
      for (let i = 0; i < (change.amount ?? 1); i++) createToken(game, change.player, change.token);
      break;
    case 'mana':
      game.players[change.player].manaPool[change.color as 'C']++;
      break;
    case 'playerCounter': {
      const c = game.players[change.player].counters;
      c[change.kind] = Math.max(0, (c[change.kind] ?? 0) + change.amount);
      break;
    }
    case 'commanderDamage':
      game.players[change.player].commanderDamage[change.id] = Math.max(
        0,
        (game.players[change.player].commanderDamage[change.id] ?? 0) + change.amount,
      );
      break;
    case 'discard':
      discard(game, change.player, change.id);
      break;
    case 'untapAll':
      for (const id of game.players[change.player].battlefield) game.cards[id].tapped = false;
      break;
  }
  game.version++;
  if (change.change !== 'draw' && change.change !== 'mill')
    say(
      game,
      'player' in change ? change.player : (game.cards[(change as { id: number }).id]?.controller ?? 0),
      `By hand: ${describeHandChange(game, change, n)
        .replace(/^You's/, 'your')
        .replace(/^You (\w+?)s\b/, 'you $1')}.`,
    );
  if (!game.pending) pump(game);
}
export type { Filter };
