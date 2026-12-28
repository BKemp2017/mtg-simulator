// The hint button. Hints use the same judgment the computer opponents play with, and explain it with the
// reasons that led there, so the advice and the explanation always agree.
import { describe, planAttack, planBlocks, rankActions } from '../ai.ts';
import type { Action } from '../ai.ts';
import { listNames, waiting } from '../game.ts';
import { faceOf, nameOf } from '../state.ts';
import type { Game } from '../types.ts';
import { choiceHint } from './choices.ts';
import { eitherOf, shortName } from './summary.ts';
import { explainAttack, explainBlocks } from './fights.ts';
import type { Other } from './plays.ts';
import { explainBest } from './plays.ts';

export interface Hint {
  /** Points at the idea without giving the play away. */
  nudge: string;
  /** Names the play. */
  answer: string;
  why: string;
  /** What else you could do, and what speaks against it. */
  others: Other[];
  /** Cards to highlight. */
  ids: number[];
  /** There are other options worth testing against this one. */
  canSim: boolean;
}

export function hintFor(game: Game, me: number): Hint | null {
  const hint = findHint(game, me);
  return hint && { ...hint, others: mergeAlike(hint.others) };
}

/** Options with the same reason share a line, "Cast Bear or Titan: ...", and two copies of a card are one. */
function mergeAlike(others: Other[]): Other[] {
  const reasons = [...new Set(others.map(({ why }) => why))];
  return reasons.map((why) => {
    const labels = [...new Set(others.filter((other) => other.why === why).map(({ label }) => label))];
    const verb = /^(Cast|Play|Keep) /.exec(labels[0])?.[0] ?? '';
    if (!labels.every((label) => label.startsWith(verb))) return { label: labels.join(', '), why };
    return { label: verb + eitherOf(labels.map((label) => shortName(label.slice(verb.length)))), why };
  });
}

function findHint(game: Game, me: number): Hint | null {
  const decision = waiting(game);
  if (decision?.player !== me) return null;
  switch (decision.kind) {
    case 'main':
      return mainPhaseHint(game, me);
    case 'attack':
      return attackHint(game, me);
    case 'block':
      return blockHint(game, me);
    case 'prompt':
      return { ids: [], others: [], canSim: false, ...choiceHint(game, me, game.pending!) };
  }
}

function attackHint(game: Game, me: number): Hint {
  const plan = planAttack(game, me);
  const explained = explainAttack(game, me, plan);
  if (!plan.length)
    return {
      nudge: 'Look at what could block you, and what could hit you back next turn.',
      answer: 'Stay home this turn.',
      ...explained,
      ids: [],
      canSim: true,
    };
  const attackers = listNames(plan.map((attack) => nameOf(game, attack.id)));
  const defenders = plan.map(({ def }) =>
    def.kind === 'player' ? game.players[def.id].name : nameOf(game, def.id),
  );
  const defender = [...new Set(defenders)].join(' and ');
  return {
    nudge: `Which of your creatures can attack without a bad block? Check ${defender}'s untapped creatures.`,
    answer: `Attack ${defender} with ${attackers}.`,
    ...explained,
    ids: plan.map((attack) => attack.id),
    canSim: true,
  };
}

function blockHint(game: Game, me: number): Hint {
  const plan = planBlocks(game, me);
  const explained = explainBlocks(game, me, plan);
  if (!plan.length)
    return {
      nudge: 'Can you afford to just take this damage?',
      answer: "Don't block.",
      ...explained,
      ids: [],
      canSim: true,
    };
  const blocks = plan.map(
    ({ attacker, blocker }) => `Block ${nameOf(game, attacker)} with ${nameOf(game, blocker)}.`,
  );
  return {
    nudge: 'Look for a block where your creature survives, or takes something better down with it.',
    answer: blocks.join(' '),
    ...explained,
    ids: plan.map((block) => block.blocker),
    canSim: true,
  };
}

/** Plays worth less than this do so little that it's better to keep the card. */
const WORTH_DOING = 1.5;

function mainPhaseHint(game: Game, me: number): Hint {
  const ranked = rankActions(game, me);
  const pass = ranked.find(({ action }) => action.type === 'pass')!;
  const best = ranked[0].score < WORTH_DOING ? pass : ranked[0];
  const { action } = best;
  const answer = `${describe(game, action)}.`;
  const explained = explainBest(game, me, best, ranked);
  if (!('id' in action))
    return {
      nudge:
        game.phase === 'main1'
          ? 'You may be done here. Is there a good attack?'
          : 'Check your hand once more. Is there anything left to spend mana on?',
      answer,
      ...explained,
      ids: [],
      canSim: ranked.length > 1,
    };
  return { nudge: nudgeFor(game, action), answer, ...explained, ids: [action.id], canSim: true };
}

function nudgeFor(game: Game, { type, id }: Extract<Action, { id: number }>): string {
  if (type === 'land')
    return "You haven't played your land yet. Which one gives you the colors you need next?";
  if (type === 'use') return 'Something already on your board can do more for you.';
  const card = game.cards[id];
  const { types, script } = faceOf(card);
  if (card.commander) return 'Your most important card is not in your hand.';
  if (script.mana.length) return 'Think about next turn: can you set yourself up with more mana?';
  if (types.includes('Creature'))
    return 'You have the mana for a creature. Which one changes the board the most?';
  if (types.includes('Instant') || types.includes('Sorcery'))
    return 'One of your spells has a good moment right now.';
  return 'You could add something that pays you back every turn.';
}
