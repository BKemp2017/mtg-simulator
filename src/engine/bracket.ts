// Works out a deck's Commander bracket from the official limits in data/rules.json.
import rules from '../data/rules.json' with { type: 'json' };
import { getDef } from './cards.ts';
import type { Deck } from './deck.ts';
import type { CardDef } from './types.ts';

interface Reason {
  /** The lowest bracket that allows this. */
  floor: number;
  text: string;
  /** What to change to get below that bracket. */
  fix: string;
}
export interface Bracket {
  number: number;
  name: string;
  /** What decides the bracket, strongest first. Empty if nothing raises it. */
  reasons: Reason[];
  changers: string[];
}

const { brackets, gameChangers, fastMana, massLand, twoCardCombos } = rules.commander;
export const BRACKET_RULES_DATE = rules.commander.date;
/** The Commander panel said when it will look at the brackets again. After that, ours may be out of date. */
export const bracketRulesMayBeOld = (today: string) => today >= rules.commander.nextUpdate;

const frontName = (name: string) => name.split(' // ')[0];
const listed = (names: string[]) => names.join(', ');
const count = (amount: number, what: string) => `${amount} ${what}${amount === 1 ? '' : 's'}`;

/** How many extra turns a card gives you. An opponent's extra turn doesn't count. */
function extraTurns({ faces }: CardDef): number {
  const text = faces
    .filter((face) => !face.types.includes('Planeswalker')) // their last ability is rarely the plan
    .map((face) => face.text)
    .join('\n');
  const [, amount] =
    text.match(/(?:\byou |\btarget player |[,:.\])—] |\band |^)takes? (an|two|three) extra turns?\b/im) ?? [];
  return amount ? (amount.toLowerCase() === 'an' ? 1 : 2) : 0;
}

function combosIn(names: Set<string>): string[] {
  return Object.entries(twoCardCombos).flatMap(([card, partners]) =>
    names.has(card) ? partners.filter((name) => names.has(name)).map((name) => `${card} with ${name}`) : [],
  );
}

/** The first bracket that allows this many. */
const floorFor = (limit: 'gc' | 'fast', amount: number) =>
  brackets.find((bracket) => bracket[limit] >= amount && bracket.gc > 0)!.n;

function reasonsFor(deck: Deck): { reasons: Reason[]; changers: string[] } {
  const cards = [...deck.commanders, ...deck.rows.map((row) => row.def)].map(getDef);
  // Scryfall's own flag is always current. The list in rules.json is for cards saved without it.
  const hasFlags = cards.some((card) => card.raw.game_changer !== undefined);
  const isChanger = (card: CardDef) => (hasFlags ? card.raw.game_changer : gameChangers.includes(card.name));
  const changers = cards.filter(isChanger).map((card) => card.name);
  const fast = changers.filter((name) => fastMana.includes(name));
  const land = cards.map((card) => card.name).filter((name) => massLand.includes(name));
  const combos = combosIn(new Set(cards.map((card) => frontName(card.name))));
  const turnCards = cards.filter((card) => extraTurns(card) > 0);
  const turnNames = listed(turnCards.map((card) => card.name));
  const reasons: Reason[] = [];

  if (land.length)
    reasons.push({
      floor: 5,
      text: `Mass land denial: ${listed(land)}. Only Bracket 5 allows it.`,
      fix: `take out ${listed(land)}`,
    });
  if (changers.length) {
    const floor = floorFor('gc', changers.length);
    const allowed = brackets[floor - 2].gc;
    reasons.push({
      floor,
      text: `${count(changers.length, 'Game Changer')}: ${listed(changers)}. Bracket ${floor - 1} allows ${allowed || 'none'}.`,
      fix: allowed
        ? `take out ${count(changers.length - allowed, 'Game Changer')}`
        : `take out ${listed(changers)}`,
    });
  }
  if (fast.length) {
    const floor = floorFor('fast', fast.length);
    const allowed = brackets[floor - 2].fast;
    reasons.push({
      floor,
      text: `Fast mana: ${listed(fast)}. Bracket ${floor - 1} allows ${allowed || 'none'}.`,
      fix: allowed ? `take out ${fast.length - allowed} of the fast mana` : `take out ${listed(fast)}`,
    });
  }
  if (combos.length)
    reasons.push({
      floor: 4,
      text: `Two-card combo: ${combos.join('; ')}. Bracket 3 allows none.`,
      fix: `break up ${combos.join('; ')}`,
    });
  if (turnCards.length > 1)
    reasons.push({
      floor: 4,
      text: `${turnCards.length} cards that give you extra turns: ${turnNames}. Up to Bracket 3, a deck shouldn't plan on more than one extra turn.`,
      fix: `keep at most one of ${turnNames}`,
    });
  else if (turnCards.some((card) => extraTurns(card) > 1))
    reasons.push({
      floor: 4,
      text: `${turnNames} gives you two extra turns by itself. Up to Bracket 3, a deck shouldn't plan on more than one.`,
      fix: `take out ${turnNames}`,
    });
  return { reasons: reasons.sort((a, b) => b.floor - a.floor), changers };
}

/**
 * Brackets are a guide to deck strength. How you plan to play can't be read from a list, so this is the
 * lowest bracket that fits. With nothing to raise it, 1 and 2 look the same, and it says 2.
 */
export function bracketOf(deck: Deck): Bracket {
  const { reasons, changers } = reasonsFor(deck);
  const number = Math.max(2, ...reasons.map(({ floor }) => floor));
  return { number, name: brackets[number - 1].name, reasons, changers };
}

export const bracketLabel = ({ number, name }: Bracket) =>
  number === 2 ? 'Bracket 1 or 2' : `Bracket ${number}, ${name}`;

/** Such as "To make it Bracket 3: take out Time Stretch." */
export function howToLower({ number, reasons }: Bracket): string {
  const fixes = reasons.filter(({ floor }) => floor === number).map(({ fix }) => fix);
  if (!fixes.length) return '';
  return `To make it Bracket ${number === 3 ? '1 or 2' : number - 1}: ${fixes.join(', and ')}.`;
}
