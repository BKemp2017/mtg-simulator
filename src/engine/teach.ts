// Everything the coach says about rules, in one place.
import type { Game, Prompt } from './types.ts';
import { faceOf, isType, nameOf } from './state.ts';
import { landsLeft, listNames, waiting } from './game.ts';
import type { Action } from './ai.ts';
import { describe, pickAnswer, planAttack, planBlocks, rankActions } from './ai.ts';
import { manaAvailable } from './mana.ts';

export const KEYWORD_HELP: Record<string, string> = {
  flying: 'Only creatures with flying or reach can block it.',
  reach: 'It can block creatures with flying.',
  'first strike': 'It deals its combat damage first, so it can kill a blocker before being hit back.',
  'double strike': 'It deals combat damage twice: first, and again with everyone else.',
  deathtouch: 'Any damage it deals to a creature kills that creature.',
  lifelink: 'You gain life equal to the damage it deals.',
  connives:
    'Draw a card, then discard a card. If you discarded a nonland card, the creature that connived gets a +1/+1 counter.',
  vigilance: "Attacking doesn't tap it, so it can still block.",
  haste: 'It can attack and use {T} abilities the turn it arrives.',
  trample: 'Damage left over after killing its blockers hits the player.',
  menace: 'It takes two or more creatures to block it.',
  defender: "It can't attack.",
  hexproof: "Opponents can't target it.",
  shroud: 'Nobody can target it, not even you.',
  indestructible: "Damage and “destroy” effects don't kill it. Exile, sacrifice and -X/-X still work.",
  flash: 'You can cast it any time you could cast an instant.',
  fear: 'Only artifact or black creatures can block it.',
  intimidate: 'Only artifact creatures, or creatures that share a color with it, can block it.',
  prowess: 'Each noncreature spell you cast gives it +1/+1 this turn.',
  infect:
    'It deals damage to players as poison counters, and to creatures as -1/-1 counters. Ten poison counters knock a player out.',
  wither: 'It deals damage to creatures as -1/-1 counters.',
  toxic: 'Its combat damage to a player also gives them poison counters. Ten knocks a player out.',
  dethrone: 'Attack the player with the most life to add a +1/+1 counter.',
  unblockable: "It can't be blocked.",
  goad: 'Until your next turn it has to attack, and it has to attack somebody other than you if it can.',
  mayhem: 'If you discarded it this turn, you can cast it from your graveyard for its mayhem cost.',
  flashback: 'You can cast it once more from your graveyard for its flashback cost. Then it is exiled.',
  suspend:
    'It waits in exile with time counters. One comes off at the start of each of your turns, and after the last one you may cast it for free.',
  unearth:
    'Pay this in your main phase to bring it back from your graveyard for one turn. Then it is exiled for good.',
  ward: 'Opponents pay extra to target it, or their spell is countered.',
  protection: "Things of that color can't damage, target or block it.",
};
/** The keywords in a card's text, each with what it means. Reminder text doesn't count. */
export function keywordsIn(text: string): [keyword: string, meaning: string][] {
  const plain = text.toLowerCase().replace(/\([^)]*\)/g, '');
  return Object.entries(KEYWORD_HELP).filter(([keyword]) => new RegExp(`\\b${keyword}\\b`).test(plain));
}

export const PHASES: { id: string; label: string; phases: string[]; help: string }[] = [
  {
    id: 'begin',
    label: 'Beginning',
    phases: ['untap', 'upkeep', 'draw'],
    help: 'Untap everything, handle “at the beginning of your upkeep” effects, then draw a card.',
  },
  {
    id: 'main1',
    label: 'Main 1',
    phases: ['main1'],
    help: 'Play a land and cast spells. Anything that helps your attack goes here.',
  },
  {
    id: 'combat',
    label: 'Combat',
    phases: ['combat', 'attackers', 'blockers', 'tricks', 'damage'],
    help: 'Choose attackers, the defender chooses blockers, then damage happens all at once.',
  },
  {
    id: 'main2',
    label: 'Main 2',
    phases: ['main2'],
    help: 'Same rules as Main 1. Good for creatures that could not attack anyway, so opponents block with less information.',
  },
  {
    id: 'end',
    label: 'End',
    phases: ['end', 'cleanup'],
    help: 'End-of-turn effects, discard down to 7 cards, and damage wears off.',
  },
];

// ---- What to do now ----

/** What the coach says about this moment, hint or no hint. */
export function rightNow(game: Game, me: number): { title: string; text: string } {
  if (game.over) return { title: 'Game over', text: '' };
  const decision = waiting(game);
  if (decision?.player !== me)
    return {
      title: `${game.players[game.active].name}'s turn`,
      text: 'Watch what they do. If you hold an instant you can afford, the game stops and lets you respond.',
    };
  switch (decision.kind) {
    case 'prompt':
      return {
        title: game.pending!.title,
        text:
          game.pending!.kind === 'mulligan'
            ? 'A good opening hand has 3 or 4 lands and something to cast early. Fewer than 2 lands or more than 5 is usually a mulligan.'
            : '',
      };
    case 'attack':
      return {
        title: 'Choose your attackers',
        text: "Click the creatures you want to attack with. Click an opponent, or one of their planeswalkers, to change who they attack. Attacking taps them, so they can't block until your next turn.",
      };
    case 'block':
      return {
        title: "You're being attacked",
        text: 'Click one of your untapped creatures, then the attacker it should block. Anything you leave unblocked hits you.',
      };
    case 'main':
      return mainPhaseHelp(game, me);
  }
}

function mainPhaseHelp(game: Game, me: number) {
  const { hand, command, timesCast } = game.players[me];
  const isFirst = game.phase === 'main1';
  const canPlayLand = landsLeft(game, me) > 0 && hand.some((id) => isType(game.cards[id], 'Land'));
  const tax = command.map((id) => 2 * (timesCast[id] ?? 0)).find((extra) => extra > 0);
  const sentences = [
    canPlayLand && 'You can still play a land.',
    `You have ${manaAvailable(game, me)} mana to spend.`,
    isFirst
      ? 'When you are done, go to combat.'
      : 'Mana does not carry over, so use what you can, then end your turn.',
    tax && `Your commander costs {${tax}} extra from being cast before.`,
  ];
  return {
    title: isFirst ? 'Your first main phase' : 'Your second main phase',
    text: sentences.filter(Boolean).join(' '),
  };
}

// ---- Hints ----

export interface Hint {
  /** Points at the idea without giving the play away. */
  nudge: string;
  /** Names the play. */
  answer: string;
  why: string;
  /** Cards to highlight. */
  ids: number[];
  /** There are other options worth testing against this one. */
  canSim: boolean;
}

/** Hints come from the same code the computer opponents use to choose their own plays. */
export function hintFor(game: Game, me: number): Hint | null {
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
      return { ids: [], canSim: false, ...promptHint(game, me, game.pending!) };
  }
}

function attackHint(game: Game, me: number): Hint {
  const plan = planAttack(game, me);
  if (!plan.length)
    return {
      nudge: 'Look at what could block you, and what could hit you back next turn.',
      answer: 'Stay home this turn.',
      why: 'Every attack here either loses a creature for little damage or leaves you open to a counterattack.',
      ids: [],
      canSim: true,
    };
  const attackers = listNames(plan.map((attack) => nameOf(game, attack.id)));
  const defenders = plan.map(({ def }) =>
    def.kind === 'player' ? game.players[def.id].name : nameOf(game, def.id),
  );
  const defender = [...new Set(defenders)].join(' and ');
  const reasons = [...new Set(plan.map((attack) => attack.why))];
  return {
    nudge: `Which of your creatures can attack without a bad block? Check ${defender}'s untapped creatures.`,
    answer: `Attack ${defender} with ${attackers}.`,
    why: reasons.slice(0, 2).join(' '),
    ids: plan.map((attack) => attack.id),
    canSim: true,
  };
}

function blockHint(game: Game, me: number): Hint {
  const plan = planBlocks(game, me);
  if (!plan.length)
    return {
      nudge: 'Can you afford to just take this damage?',
      answer: "Don't block.",
      why: 'You would lose more by blocking than by taking the damage.',
      ids: [],
      canSim: true,
    };
  const blocks = plan.map(
    ({ attacker, blocker }) => `Block ${nameOf(game, attacker)} with ${nameOf(game, blocker)}.`,
  );
  return {
    nudge: 'Look for a block where your creature survives, or takes something better down with it.',
    answer: blocks.join(' '),
    why: plan[0].why,
    ids: plan.map((block) => block.blocker),
    canSim: true,
  };
}

function mainPhaseHint(game: Game, me: number): Hint {
  const ranked = rankActions(game, me);
  const [best] = ranked;
  const pass = ranked.find(({ action }) => action.type === 'pass')!;
  // Plays worth less than this do so little that it's better to keep the card.
  const { action, why } = best.score < 1.5 ? pass : best;
  const answer = `${describe(game, action)}.`;
  if (!('id' in action))
    return {
      nudge:
        game.phase === 'main1'
          ? 'You may be done here. Is there a good attack?'
          : 'Check your hand once more. Is there anything left to spend mana on?',
      answer,
      why,
      ids: [],
      canSim: ranked.length > 1,
    };
  return { nudge: nudgeFor(game, action), answer, why, ids: [action.id], canSim: true };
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

type PromptHint = Pick<Hint, 'nudge' | 'answer' | 'why'> & Partial<Hint>;

function promptHint(game: Game, me: number, prompt: Prompt): PromptHint {
  const { yes, mode = 0, targets = [] } = pickAnswer(game, prompt);
  const names = targets.map(({ kind, id }) => {
    if (kind === 'card') return nameOf(game, id);
    if (kind === 'player') return id === me ? 'yourself' : game.players[id].name;
    return 'that spell';
  });
  const ids = targets.filter(({ kind }) => kind === 'card').map(({ id }) => id);
  switch (prompt.kind) {
    case 'mulligan':
      return {
        nudge: 'Count your lands, then ask: what do I cast on turns 2 and 3?',
        answer: yes ? 'Keep it.' : 'Take a mulligan.',
        why: yes
          ? 'You have enough lands and something to do early.'
          : 'This hand has the wrong number of lands, or nothing cheap to cast.',
      };
    case 'yesno':
      return yesNoHint(prompt, !!yes);
    case 'mode':
      return {
        nudge: 'Which option changes the board the most right now?',
        answer: `Choose “${prompt.modes?.[mode]}”`,
        why: 'It has the biggest effect on the board as it stands.',
      };
    case 'respond':
      return {
        nudge: 'Is this a big enough threat to spend a card on?',
        answer: 'Usually, save your instant for something that would beat you or your commander.',
        why: 'Removal is limited in a 100-card deck, so spend it on the scariest thing at the table.',
      };
    case 'manual':
      return {
        nudge: 'Read the text slowly, one sentence at a time.',
        answer:
          'Right-click any card, or use the player menus, to move cards, change life or make tokens. Then press Done.',
        why: "This card does something the game doesn't automate.",
      };
    case 'scry':
      return {
        nudge: 'What do you need most: lands, or something to cast?',
        answer: names.length ? `Send away ${names.join(', ')}.` : 'Keep them all.',
        why: names.length ? "They don't help you in the next couple of turns." : 'You can use these soon.',
        ids,
      };
    default:
      return {
        ...CHOICE_HINTS[prompt.intent ?? 'help'],
        answer: names.length ? `Choose ${names.join(', ')}.` : 'Choose nothing.',
        ids,
      };
  }
}

/** For choosing cards or targets, by what will happen to them. */
const CHOICE_HINTS: Record<NonNullable<Prompt['intent']>, { nudge: string; why: string }> = {
  lose: {
    nudge: 'Which card would you miss least?',
    why: 'It does the least for you in this position.',
  },
  keep: {
    nudge: 'What is your plan missing right now?',
    why: 'It gives you the most value here.',
  },
  harm: {
    nudge: 'What is the scariest thing you can hit?',
    why: 'It is the most valuable thing you can take out with this.',
  },
  help: {
    nudge: 'Which of yours gets the most out of this?',
    why: 'It gives you the most value here.',
  },
};

function yesNoHint(prompt: Prompt, yes: boolean): PromptHint {
  if (prompt.op === 'commandZone')
    return {
      nudge: 'Do you want to cast your commander again?',
      answer: 'Say yes.',
      why: 'You can recast it from the command zone. Say no only if your deck can bring it back from where it is.',
    };
  if (prompt.op === 'shock')
    return {
      nudge: 'Do you need this mana right now?',
      answer: yes ? 'Pay the life.' : 'Let it enter tapped.',
      why: yes
        ? 'You have life to spare, and untapped mana is tempo.'
        : "You're low on life, so save it unless you need the mana this turn.",
    };
  return {
    nudge: 'Is there any cost to saying yes?',
    answer: 'Say yes.',
    why: 'The effect helps you, and there is rarely a reason to skip it.',
  };
}
