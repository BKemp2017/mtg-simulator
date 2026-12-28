// Effects that only a card or two have.
import { artifactToken } from '../../parse/clauses/tokens.ts';
import { isType, nameOf } from '../../state.ts';
import type { TokenSpec } from '../../types.ts';
import { say } from '../log.ts';
import { crown } from '../monarch.ts';
import { ask } from '../prompts.ts';
import { shuffleLibrary } from '../random.ts';
import { asTargets } from '../targets.ts';
import { fireTriggers } from '../triggers.ts';
import { createToken, discard, drawCards, mill, move } from '../zones.ts';
import { insertEffects } from './insert.ts';
import type { EffectOf, EffectRun, Outcome } from './run.ts';
import { affectedCards } from './run.ts';

/** Chaos Warp: into the library it goes, and whatever permanent is on top comes out. */
export function shuffleAway(run: EffectRun, effect: EffectOf<'shuffleAway'>) {
  const { game } = run;
  for (const card of affectedCards(run, effect.to)) {
    const owner = game.players[card.owner];
    say(game, owner.id, `shuffles ${nameOf(game, card.id)} into their library.`, card.id);
    move(game, card.id, 'library');
    shuffleLibrary(game, owner);
    const top = game.cards[owner.library.at(-1) ?? -1];
    if (!top) continue;
    const isPermanent = !isType(top, 'Instant') && !isType(top, 'Sorcery');
    const what = isPermanent ? ', and puts it onto the battlefield' : ". It isn't a permanent, so it stays";
    say(game, owner.id, `reveals ${nameOf(game, top.id)}${what}.`, top.id);
    if (isPermanent) move(game, top.id, 'battlefield', { controller: owner.id });
  }
}

/** Court of Ambition: each opponent picks between cards and life. */
export function loseUnlessDiscard(run: EffectRun, effect: EffectOf<'loseUnlessDiscard'>): Outcome {
  const { game, item, player, name, reply } = run;
  const { life, cards } = game.monarch === item.controller ? effect.asMonarch : effect;
  if (!reply && player.hand.length >= cards) {
    const some = cards === 1 ? 'a card' : `${cards} cards`;
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `${name}: discard ${some}, or lose ${life} life?`,
      text: `Pick ${some} to discard, or choose none to lose ${life} life.`,
      source: item.card,
      options: asTargets(player.hand),
      min: 0,
      max: cards,
      intent: 'lose',
      op: 'discardOrLose',
      amount: life,
    });
    return 'waiting';
  }
  const picked = reply?.targets ?? [];
  if (picked.length === cards) {
    for (const target of picked) discard(game, player.id, target.id);
    return;
  }
  player.life -= life;
  if (player.seat === 'horde') mill(game, player, life);
  say(game, player.id, `loses ${life} life.`, item.card);
}

const ROGUE: TokenSpec = {
  name: 'Rogue',
  power: 2,
  toughness: 2,
  colors: ['B'],
  types: ['Creature'],
  subtypes: ['Rogue'],
  keywords: [],
};

/** Currency Converter: a card it exiled becomes a Treasure or a Rogue. */
export function cashIn(run: EffectRun): Outcome {
  const { game, item, player, name, reply, source } = run;
  const exiled = exiledWith(run.game, source.id);
  if (!exiled.length) return;
  if (!reply && exiled.length > 1) {
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `${name}: which card goes to the graveyard?`,
      text: 'A land gives you a Treasure. Anything else gives you a 2/2 Rogue.',
      source: item.card,
      options: asTargets(exiled),
      min: 1,
      max: 1,
      intent: 'lose',
      op: 'cashIn',
    });
    return 'waiting';
  }
  const id = reply?.targets?.[0]?.id ?? exiled[0];
  const isLand = isType(game.cards[id], 'Land');
  move(game, id, 'graveyard');
  createToken(game, player.id, isLand ? artifactToken('Treasure') : ROGUE);
  const token = isLand ? 'a Treasure' : 'a 2/2 Rogue';
  say(game, player.id, `puts ${nameOf(game, id)} into the graveyard and creates ${token}.`, id);
}

export const exiledWith = (game: EffectRun['game'], source: number) =>
  game.players.flatMap((player) => player.exile.filter((id) => game.cards[id].exiledWith === source));

export function drawUpTo({ game, player }: EffectRun, effect: EffectOf<'drawUpTo'>) {
  const missing = effect.cards - player.hand.length;
  if (missing > 0) drawCards(game, player.id, missing);
}

export function becomeMonarch({ game, player, item }: EffectRun) {
  crown(game, player.id, item.card);
}

/** 716: a Class gains its levels one at a time. */
export function levelUp({ game, item, source, name }: EffectRun, effect: EffectOf<'levelUp'>) {
  if (source.zone !== 'battlefield' || (source.level ?? 1) !== effect.level - 1) return;
  source.level = effect.level;
  game.version++;
  say(game, item.controller, `${name} is now level ${effect.level}.`, source.id);
  const counters = { kind: 'level', before: effect.level - 1, after: effect.level };
  fireTriggers(game, 'counterReached', { card: source, counters });
}

/** Moves an Aura that enchants a player to another player. */
export function attachToPlayer({ game, item, source, name, player }: EffectRun) {
  if (source.zone !== 'battlefield' || player.lost) return;
  source.attached = null;
  source.attachedPlayer = player.id;
  source.lostHost = false;
  say(game, item.controller, `attaches ${name} to ${player.name}.`, source.id);
}

/** Lethal Scheme: everyone who helped pay for it connives. */
export function helpersConnive({ item, index }: EffectRun) {
  const one = { kind: 'number', value: 1 } as const;
  insertEffects(item, index, [
    { op: 'noop' },
    ...(item.convoked ?? []).map((id) => ({
      op: 'connive' as const,
      amount: one,
      to: { sel: 'these' as const, ids: [id] },
    })),
  ]);
}
