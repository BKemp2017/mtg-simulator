// Deck list text -> entries, and the Commander deck-building rules.
import type { CardDef, Face, RawCard } from './types.ts';
import { getDef } from './cards.ts';
import rules from '../data/rules.json' with { type: 'json' };

export interface Entry {
  count: number;
  name: string;
  set?: string;
  num?: string;
  commander?: boolean;
  /** Set apart from the rest of the list by an empty line, as Moxfield does with your commander. */
  apart?: boolean;
}
export interface ParsedList {
  entries: Entry[];
  bad: string[];
}

const HEADING =
  /^\[?(commanders?|deck|main(?:board|deck)?|sideboard|maybeboard|companion|considering|tokens|about|name .*)\]?:?(?: \(\d+\))?$/i;
/** Cards under these headings aren't part of the deck. */
const SKIPPED_SECTION = /^(side|maybe|consid|tokens|about|name)/;
const COMMANDER_MARK = /\*CMDR\*|\[Commander[^\]]*\]/i;

/** Fewer lines than this isn't a whole deck, so an empty line in it means nothing. */
const SHORTEST_DECK_LIST = 15;

/** Finds one or two cards alone at the top or bottom of a list without headings. */
function linesSetApart(lines: string[]): (index: number) => boolean {
  const none = () => false;
  const first = lines.findIndex(Boolean);
  const last = lines.findLastIndex(Boolean);
  if (last - first < SHORTEST_DECK_LIST || lines.some((line) => HEADING.test(line))) return none;
  const firstGap = lines.indexOf('', first);
  const lastGap = lines.lastIndexOf('', last);
  if (firstGap === -1 || firstGap > last) return none;
  if (firstGap - first <= 2) return (index) => index < firstGap;
  if (last - lastGap <= 2) return (index) => index > lastGap;
  return none;
}

/** Some exports list the commander on its own and again with the other cards. It's still one card. */
function withoutRepeats(entries: Entry[]): Entry[] {
  const special = entries.filter((entry) => entry.commander || entry.apart);
  const isRepeat = (entry: Entry) =>
    entry.count === 1 &&
    !special.includes(entry) &&
    special.some(({ name }) => name.toLowerCase() === entry.name.toLowerCase());
  return entries.filter((entry) => !isRepeat(entry));
}

/** Accepts TCGplayer Mass Entry, Moxfield, Archidekt and Arena style lines. */
export function parseList(text: string): ParsedList {
  const entries: Entry[] = [];
  const bad: string[] = [];
  let section = '';
  const lines = text.split('\n').map((line) => line.trim());
  const isApart = linesSetApart(lines);
  for (const [index, line] of lines.entries()) {
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;
    const heading = line.match(HEADING);
    if (heading) {
      section = heading[1].toLowerCase();
      continue;
    }
    if (/^SB:/i.test(line) || SKIPPED_SECTION.test(section)) continue;
    const entry = parseLine(line);
    if (!entry) {
      bad.push(line);
      continue;
    }
    if (COMMANDER_MARK.test(line) || section.startsWith('commander')) entry.commander = true;
    if (isApart(index)) entry.apart = true;
    const same = entries.find(
      ({ name, commander, apart }) =>
        name.toLowerCase() === entry.name.toLowerCase() &&
        commander === entry.commander &&
        apart === entry.apart,
    );
    if (same) same.count += entry.count;
    else entries.push(entry);
  }
  return { entries: withoutRepeats(entries), bad };
}

/** "1 Terminate (CMR) 473 *F*" -> count, name, set and collector number. */
function parseLine(line: string): Entry | null {
  const cleaned = line
    .replace(/\*(?:CMDR|F|E)\*/gi, '')
    .replace(/\[Commander[^\]]*\]/i, '')
    .replace(/\^[^^]*\^/g, '')
    .replace(/#.*$/, '')
    .trim();
  const parts = cleaned.match(/^(?:(\d+)\s*x?\s+)?(.+)$/i);
  if (!parts) return null;
  const [, count = '1', rest] = parts;
  let name = rest.trim();
  const printing = name.match(/\s*[([]([A-Za-z0-9]{2,6})[)\]]\s*#?([A-Za-z0-9★-]*)\s*$/);
  if (printing) name = name.slice(0, printing.index).trim();
  name = name
    .replace(/\s*\((?:Extended Art|Borderless|Showcase|Foil|Retro Frame|\d+)\)/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/’/g, "'")
    .replace(/ ?\/\/? ?/, ' // ');
  if (!name || /^\d+$/.test(name)) return null;
  return {
    count: +count,
    name,
    set: printing?.[1].toLowerCase(),
    num: printing?.[2] || undefined,
    commander: undefined,
  };
}

// ---- Deck-building rules (903.5) ----

const anyNumberAllowed = ({ faces: [face] }: CardDef) =>
  /Basic/.test(face.typeLine) || /A deck can have any number of cards named/i.test(face.text);

export function canCommand({ faces: [face] }: CardDef): boolean {
  if (/can be your commander/i.test(face.text)) return true;
  const isCreature = /Creature/.test(face.typeLine);
  const isVehicle = /Vehicle|Spacecraft/.test(face.typeLine) && face.power !== undefined;
  return /Legendary/.test(face.typeLine) && (isCreature || isVehicle);
}

const PAIRING_ABILITY = /^(Partner|Friends forever|Choose a Background|Doctor's companion)/m;
const canPair = ({ faces: [face] }: CardDef) =>
  PAIRING_ABILITY.test(face.text) || /Background|Time Lord Doctor/.test(face.typeLine);

export interface DeckRow {
  def: string;
  count: number;
}
export interface Deck {
  id: string;
  name: string;
  commanders: string[];
  rows: DeckRow[];
  text: string;
  missing: string[];
}
export interface Issue {
  level: 'error' | 'warn';
  text: string;
}

export interface FoundEntry {
  entry: Entry;
  card: RawCard;
}

/**
 * Uses the marked commander if there is one, then legends set apart from the list, then the first card,
 * then any legend that fits the colors.
 */
export function guessCommander(found: FoundEntry[], define: (card: RawCard) => CardDef): string[] {
  const marked = found.filter(({ entry }) => entry.commander);
  if (marked.length) return marked.map(({ card }) => card.id).slice(0, 2);
  const isLegend = (item?: FoundEntry): item is FoundEntry => !!item && canCommand(define(item.card));
  const apart = found.filter(({ entry }) => entry.apart);
  if (apart.length && apart.every((item) => item.entry.count === 1 && isLegend(item)))
    return apart.map(({ card }) => card.id);
  const [first, second] = found;
  if (first?.entry.count === 1 && isLegend(first)) {
    const areAPair = isLegend(second) && canPair(define(first.card)) && canPair(define(second.card));
    return areAPair ? [first.card.id, second.card.id] : [first.card.id];
  }
  const deckColors = [...new Set(found.flatMap(({ card }) => card.color_identity ?? []))];
  const fits = found.find(
    (item) =>
      item.entry.count === 1 &&
      isLegend(item) &&
      deckColors.every((color) => item.card.color_identity?.includes(color)),
  );
  return fits ? [fits.card.id] : [];
}

export interface Bracket {
  number: number;
  name: string;
  changers: string[];
  fast: string[];
  land: string[];
  date: string;
}

/**
 * Brackets are a guide to deck strength. Combos and intent can't be read from a list, so this is the
 * lowest bracket that fits.
 */
export function bracketOf(deck: Deck): Bracket {
  const { brackets, gameChangers, fastMana, massLand, date } = rules.commander;
  const cards = [...deck.commanders, ...deck.rows.map((row) => row.def)].map(getDef);
  // Scryfall's own flag is always current. The list in rules.json is for cards saved without it.
  const hasFlags = cards.some((card) => card.raw.game_changer !== undefined);
  const isChanger = (card: CardDef) => (hasFlags ? card.raw.game_changer : gameChangers.includes(card.name));
  const changers = cards.filter(isChanger).map((card) => card.name);
  const fast = changers.filter((name) => fastMana.includes(name));
  const land = cards.map((card) => card.name).filter((name) => massLand.includes(name));

  const [, core, , , unlimited] = brackets;
  let bracket = core; // with no Game Changers, 1 and 2 look the same from a list
  if (land.length) bracket = unlimited;
  else if (changers.length)
    bracket = brackets.find(({ gc, fast: most }) => changers.length <= gc && fast.length <= most)!;
  return { number: bracket.n, name: bracket.name, changers, fast, land, date };
}

/** Everything about the deck that breaks a rule. Nothing here stops you from playing it. */
export function checkDeck(deck: Deck): Issue[] {
  const issues: Issue[] = [];
  const error = (text: string) => issues.push({ level: 'error', text });
  const warn = (text: string) => issues.push({ level: 'warn', text });
  const commanders = deck.commanders.map(getDef);
  const [first, second] = commanders;

  if (!first)
    error(
      'Pick a commander. It needs to be a legendary creature, or a card that says it can be your commander.',
    );
  for (const card of commanders)
    if (!canCommand(card) && !/Background/.test(card.faces[0].typeLine))
      error(`${card.name} can't be a commander.`);
  if (second && !(canPair(first) && canPair(second)))
    error(`${first.name} and ${second.name} can't be commanders together.`);

  const total = deck.rows.reduce((sum, row) => sum + row.count, deck.commanders.length);
  if (total !== 100)
    warn(`You have ${total} cards. A Commander deck is exactly 100, counting the commander.`);

  const allowedColors = new Set(commanders.flatMap((card) => card.identity));
  // 903.5e: some commanders change the rules for building their own deck.
  const rulebreaker = commanders.some((card) => /rulebreaker/i.test(card.faces[0].text))
    ? " Your commander's rulebreaker ability may allow it."
    : '';
  for (const { def, count } of deck.rows) {
    const card = getDef(def);
    if (count > 1 && !anyNumberAllowed(card))
      warn(`${count} copies of ${card.name}. You can have only one of each card, except basic lands.`);
    if (first && card.identity.some((color) => !allowedColors.has(color)))
      warn(`${card.name} is outside your commander's colors.${rulebreaker}`);
  }
  for (const id of [...deck.rows.map((row) => row.def), ...deck.commanders]) {
    const { name, raw } = getDef(id);
    if (raw.legalities?.commander === 'banned') warn(`${name} is banned in Commander.`);
    else if (raw.legalities?.commander === 'not_legal') warn(`${name} isn't legal in Commander.`);
  }
  return issues;
}

export const deckCards = (deck: Deck): string[] =>
  deck.rows.flatMap(({ def, count }) => Array.from({ length: count }, () => def));

/** The parts of a card the player has to apply by hand. Empty if the engine runs all of it. */
export function byHandText(face: Face): string[] {
  const text = [...face.script.unread];
  // Steps can be nested inside choices and modes, so look through the whole script.
  const search = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return;
    const step = value as { op?: string; text?: string };
    if (step.op === 'manual' && step.text) text.push(step.text);
    Object.values(value).forEach(search);
  };
  search(face.script);
  return text.map((line) => line.replace(/~/g, face.name));
}

export interface Automation {
  full: number;
  total: number;
  byHand: { name: string; text: string[] }[];
}

/** How much of the deck the engine runs by itself. */
export function automation(deck: Deck): Automation {
  const cards = [...deck.commanders, ...deck.rows.map((row) => row.def)].map(getDef);
  const byHand = cards
    .map(({ name, faces }) => ({ name, text: [...new Set(faces.flatMap(byHandText))] }))
    .filter(({ text }) => text.length);
  return { full: cards.length - byHand.length, total: cards.length, byHand };
}
