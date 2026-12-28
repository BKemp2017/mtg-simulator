// Reads "whenever", "when" and "at the beginning of" abilities.
import type { Effect, Filter, Reference, Trigger, TriggerOn } from '../types.ts';
import type { ParsedEffects } from './effects.ts';
import { parseEffects } from './effects.ts';
import { parseFilter } from './filters.ts';
import { readWholeText } from './wholeText.ts';
import { NUMBER, capitalize, pattern, toCount } from './words.ts';

/** What the first half of a trigger says: which event it's waiting for. */
interface Event {
  on: TriggerOn;
  subject?: Trigger['subject'];
  turn?: Trigger['turn'];
  /** "~ or another creature": it counts itself too. */
  orSelf?: boolean;
  combatOnly?: boolean;
  attacksYou?: boolean;
  toOpponent?: boolean;
  /** What "it" means in the second half. */
  it?: Reference;
  /** "enters or attacks" is really two triggers. */
  alsoOn?: TriggerOn;
  /** "Your second card each turn" */
  nth?: number;
  counter?: string;
  from?: Trigger['from'];
}

const PHASES: [RegExp, TriggerOn, 'you' | 'opponent' | 'any'][] = [
  [/^the beginning of your upkeep/i, 'upkeep', 'you'],
  [/^the beginning of each (?:player's )?upkeep/i, 'upkeep', 'any'],
  [/^the beginning of each opponent's upkeep/i, 'upkeep', 'opponent'],
  [/^the beginning of your draw step/i, 'draw', 'you'],
  [/^the beginning of combat on your turn/i, 'combat', 'you'],
  [/^the beginning of each combat/i, 'combat', 'any'],
  [/^the beginning of your (?:precombat |first )?main phase/i, 'main', 'you'],
  [/^the beginning of your end step/i, 'end', 'you'],
  [/^the beginning of (?:the|each) end step/i, 'end', 'any'],
  [/^the beginning of each opponent's end step/i, 'end', 'opponent'],
];

/** "another creature you control" -> a filter. */
const subjectFilter = (text: string): Filter | null =>
  parseFilter(
    text.replace(/^(an?|one or more|another) /i, (word) => (/another/i.test(word) ? 'another ' : '')),
  );

/** An event that happens to some card, which "it" then refers to. Null if the card isn't understood. */
function eventFor(on: TriggerOn, text: string, more: Partial<Event> = {}): Event | null {
  const subject = subjectFilter(text);
  return subject && { on, subject, it: 'cause', ...more };
}

const whoseTurn = (text: string) => {
  if (/you/i.test(text)) return 'you';
  return /opp/i.test(text) ? 'opponent' : 'any';
};
const VERBS: Record<string, TriggerOn> = { enters: 'enters', dies: 'dies', attacks: 'attacks' };

const ORDER: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  tenth: 10,
};

/** Tried in order. Each one describes the words between "Whenever" and the first comma. */
const EVENTS: [RegExp, (match: RegExpMatchArray) => Event | null][] = [
  [
    /^~ enters(?: the battlefield)? or attacks/i,
    () => ({ on: 'enters', subject: 'self', alsoOn: 'attacks' }),
  ],
  [/^~ enters(?: the battlefield)? or dies/i, () => ({ on: 'enters', subject: 'self', alsoOn: 'dies' })],
  [/^~ enters(?: the battlefield)?(?=,)/i, () => ({ on: 'enters', subject: 'self' })],
  [/^~ (?:dies|is put into a graveyard from the battlefield)(?=,)/i, () => ({ on: 'dies', subject: 'self' })],
  [/^~ enters from (?:a|your) graveyard(?=,)/i, () => ({ on: 'enters', subject: 'self', from: 'graveyard' })],
  [/^you play a card from exile(?=,)/i, () => ({ on: 'played', turn: 'you', from: 'exile' })],
  [
    /^your commander (enters or attacks|enters|attacks|dies)(?=,)/i,
    ([, verb]) => ({
      on: VERBS[verb] ?? 'enters',
      subject: { commander: true, controller: 'you' },
      it: 'cause',
      ...(/ or /.test(verb) && { alsoOn: 'attacks' }),
    }),
  ],
  [
    /^the (\w+) (\w+) counter is put on ~(?=,)/i,
    ([, which, counter]) =>
      ORDER[which] ? { on: 'counterReached', subject: 'self', nth: ORDER[which], counter } : null,
  ],
  [/^~ attacks(?: a player| an opponent)?(?=,)/i, () => ({ on: 'attacks', subject: 'self' })],
  [/^~ blocks(?=,)/i, () => ({ on: 'blocks', subject: 'self' })],
  [
    /^~ deals (combat )?damage to (?:a player|an opponent)(?=,)/i,
    ([, combat]) => ({ on: 'damagesPlayer', subject: 'self', combatOnly: !!combat }),
  ],
  [
    /^(?:equipped|enchanted) creature (attacks|dies|deals combat damage to a player)(?=,)/i,
    ([, verb]) => ({ on: VERBS[verb] ?? 'damagesPlayer', subject: 'attached', it: 'cause' }),
  ],
  [
    /^~ or (another [^,]+?) (enters|dies|attacks)(?: under your control)?(?=,)/i,
    ([, who, verb]) => {
      const event = eventFor(VERBS[verb], who, { orSelf: true });
      if (event) delete (event.subject as Filter).other;
      return event;
    },
  ],
  [
    /^((?:an?|another|one or more) [^,]+?) enters?(?: the battlefield)?( under your control)?(?=,)/i,
    ([, who, yours]) => {
      const event = eventFor('enters', who);
      if (event && yours) (event.subject as Filter).controller = 'you';
      return event;
    },
  ],
  [/^((?:an?|another|one or more) [^,]+?) (?:dies|die)(?=,)/i, ([, who]) => eventFor('dies', who)],
  [/^(an? [^,]+?) attacks you(?=,)/i, ([, who]) => eventFor('attacks', who, { attacksYou: true })],
  [/^((?:an?|another|one or more) [^,]+?) attacks?(?=,)/i, ([, who]) => eventFor('attacks', who)],
  [
    /^(an? [^,]+?) deals combat damage to (?:a player|an opponent|one of your opponents)(?=,)/i,
    ([, who]) => eventFor('damagesPlayer', who, { combatOnly: true }),
  ],
  [
    /^(one or more [^,]+?) deal combat damage to (?:a player|an opponent)(?=,)/i,
    ({ 1: who, input = '' }) =>
      // Several creatures may have hit, so "them" and "that much" can't be tied to one.
      /\b(?:them|they|those|that many|that much|that damage)\b/i.test(input)
        ? null
        : eventFor('damagesPlayer', who, { combatOnly: true }),
  ],
  [/^(an? [^,]+?) connives(?=,)/i, ([, who]) => eventFor('connives', who)],
  [/^you attack enchanted player(?=,)/i, () => ({ on: 'attacksEnchanted' })],
  [/^a player attacks you(?=,)/i, () => ({ on: 'playerAttacksYou' })],
  [
    /^(?:enchanted|equipped) creature deals damage to an opponent(?=,)/i,
    () => ({ on: 'damagesPlayer', subject: 'attached', it: 'cause', toOpponent: true }),
  ],
  [
    /^~ becomes level (\d+)(?=,)/i,
    ([, level]) => ({ on: 'counterReached', subject: 'self', counter: 'level', nth: +level }),
  ],
  [/^you attack(?: with one or more creatures)?(?=,)/i, () => ({ on: 'youAttack' })],
  [
    /^(you|an opponent|a player) casts? (an?|another) (.*?)spell( with mana value \d+(?: or (?:greater|less))?| of the chosen creature type)?(?=,(?! \d))/i,
    ([, who, , what, size = '']) => {
      const description = (what + size).trim();
      const subject = description ? subjectFilter(description) : {};
      return subject && { on: 'cast', subject, turn: whoseTurn(who), it: 'cause' };
    },
  ],
  [
    /^(you|an opponent|a player) casts? (?:your|their) (first|second|third) (.*?)spell each turn(?=,)/i,
    ([, who, which, what]) => {
      const subject = what.trim() ? parseFilter(what.trim()) : {};
      return subject && { on: 'cast', subject, turn: whoseTurn(who), it: 'cause', nth: ORDER[which] };
    },
  ],
  [
    /^(you|an opponent|a player) draws? (?:your|their) (second|third) card each turn(?=,)/i,
    ([, who, which]) => ({ on: 'draws', turn: whoseTurn(who), nth: ORDER[which] }),
  ],
  [/^you cycle (?:~|this card)(?=,)/i, () => ({ on: 'cycled', subject: 'self' })],
  [
    /^you cycle or discard (a|another) card(?=,)/i,
    ([, which]) => ({ on: 'discards', turn: 'you', subject: which === 'another' ? { other: true } : {} }),
  ],
  [/^you gain life(?=,)/i, () => ({ on: 'gainLife', turn: 'you' })],
  [/^(you|an opponent) draws? a card(?=,)/i, ([, who]) => ({ on: 'draws', turn: whoseTurn(who) })],
  [/^(you|an opponent) discards? a card(?=,)/i, ([, who]) => ({ on: 'discards', turn: whoseTurn(who) })],
  [
    /^(you|an opponent) discards? (an?|one or more) (.*?)cards?(?=,)/i,
    ([, who, , what]) => {
      const subject = what.trim() ? parseFilter(what.trim()) : {};
      return subject && { on: 'discards', subject, turn: whoseTurn(who) };
    },
  ],
  [
    /^you sacrifice (an?|another) ([^,]+?)(?=,)/i,
    ([, article, what]) => eventFor('sacrificed', `${article} ${what}`, { it: 'self' }),
  ],
];

/** Finds the event, and how much of the text described it. */
function readEvent(text: string): { event: Event; length: number } | null {
  for (const [phase, on, turn] of PHASES) {
    const match = text.match(phase);
    if (match) return { event: { on, turn }, length: match[0].length };
  }
  for (const [words, read] of EVENTS) {
    const match = text.match(words);
    const event = match && read(match);
    if (event) return { event, length: match[0].length };
  }
  return null;
}

const COUNT_CONDITION = pattern`^if you control (?:(${NUMBER}) or more|an?) ([^,]+), `;

const ENTERED_CONDITION = pattern`^if (another|${NUMBER})(?: or more)? ([^,]+?) entered(?: the battlefield)? under your control this turn, `;

const ONCE_PER_TURN = /\s*This ability triggers only once each turn\.$/i;

/** "Defending player" is only certain when the card itself, or what it's attached to, is attacking. */
function readBody(body: string, { on, subject, it = 'self' }: Event): ParsedEffects {
  const isAttacker = ['attacks', 'damagesPlayer'].includes(on) && typeof subject === 'string';
  const known = body.replace(/\bdefending player controls\b/gi, 'the attacked player controls');
  if (isAttacker && known !== body) {
    const parsed = parseEffects(capitalize(known), true, it);
    if (parsed.ready) return parsed;
  }
  return parseEffects(capitalize(body), true, it);
}

/** Usually one trigger. Two for "enters or attacks". Null if the event isn't understood. */
export function parseTriggers(line: string): Trigger[] | null {
  const rest = line.match(/^(?:When|Whenever|At) (.+)$/s)?.[1];
  const found = rest && readEvent(rest);
  if (!found) return null;
  const { event, length } = found;
  let body = rest.slice(length).replace(/^,\s*/, '');

  // "Return this card from your graveyard": it works from there, and nowhere else.
  const diedItself = event.on === 'dies' && event.subject === 'self';
  const fromGraveyard = /\breturn (?:this card|~) from your graveyard\b/i.test(body) && !diedItself;

  // "if you control two or more Goblins, ..."
  let condition: Trigger['condition'];
  const counted = body.match(COUNT_CONDITION);
  if (counted) {
    const count = parseFilter(counted[2]);
    if (!count) return null;
    count.controller = 'you';
    condition = { count, min: counted[1] ? toCount(counted[1]) : 1 };
    body = body.slice(counted[0].length);
  }
  // "if another Human entered the battlefield under your control this turn, ..."
  const arrived = body.match(ENTERED_CONDITION);
  const entered = arrived && parseFilter(arrived[2]);
  if (arrived && entered && !condition) {
    if (/^another$/i.test(arrived[1])) entered.other = true;
    condition = { entered, min: /^another$/i.test(arrived[1]) ? 1 : toCount(arrived[1]) };
    body = body.slice(arrived[0].length);
  }
  const hasOtherCondition = /^if [^,]+, /i.test(body) && !readWholeText(body);
  const byHand: Effect[] = [{ op: 'manual', text: line }];
  const oncePerTurn = ONCE_PER_TURN.test(body);
  body = body.replace(ONCE_PER_TURN, '');
  const read = readBody(body, event);
  // An X from the cost of the spell isn't known anymore once the permanent is on the battlefield.
  const usesX = JSON.stringify(read.effects).includes('"kind":"x"');
  const { effects, ready } = hasOtherCondition || usesX ? { effects: byHand, ready: false } : read;

  if (fromGraveyard && !ready) return null;

  const trigger: Trigger = {
    on: event.on,
    text: line,
    effects,
    subject: event.subject,
    orSelf: !!event.orSelf,
    turn: event.turn,
    condition,
    combatOnly: !!event.combatOnly,
    ...(event.attacksYou && { attacksYou: true }),
    ...(event.toOpponent && { toOpponent: true }),
    ...(oncePerTurn && { oncePerTurn }),
    ...(event.nth && { nth: event.nth }),
    ...(event.counter && { counter: event.counter }),
    ...(event.from && { from: event.from }),
    ...(fromGraveyard && { zone: 'graveyard' }),
    ready,
    batch: /^(?:(?:you|an opponent) discards? )?one or more/i.test(rest),
  };
  return event.alsoOn ? [trigger, { ...trigger, on: event.alsoOn }] : [trigger];
}
