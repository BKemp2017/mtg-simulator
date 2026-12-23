// Sentences about cards that were just exiled: "Until the end of your next turn, you may play that card."
import type { Effect, TargetSpec } from '../types.ts';
import { parseFilter } from './filters.ts';
import { NUMBER, pattern, toCount } from './words.ts';

type Duration = Extract<Effect, { op: 'mayPlay' }>['until'];
const DURATIONS: [RegExp, Duration][] = [
  [/^(?:this turn|until end of turn)$/i, 'turn'],
  [/^until the end of your next turn$/i, 'nextTurn'],
  [/^for as long as (?:it|they|that card|those cards) remains? exiled$/i, 'always'],
  [/^until you exile another card with ~$/i, 'replaced'],
];
const readDuration = (text: string) => DURATIONS.find(([words]) => words.test(text.trim()))?.[1];

const THE_CARDS = '(?:it|them|that card|those cards|the exiled cards?)';
const THE_SPELLS =
  '(?:it|them|that spell|those spells|a spell this way|spells this way|that card|those cards)';
const ANY_MANA = `(?:you may spend mana as though it were mana of any (?:color|type) to cast ${THE_SPELLS}|mana of any type can be spent to cast ${THE_SPELLS})`;
const MAY_PLAY = pattern`^(?:(until [^,]+), )?you may (?:look at and )?(play|cast) ${THE_CARDS}( this turn)?( without paying (?:its|their) mana costs?)?(?: (this turn|until .+?|for as long as .+?))?(, and ${ANY_MANA})?$`;
const ONLY_ANY_MANA = pattern`^(?:if you cast a spell this way, )?${ANY_MANA}$`;
const TIME_COUNTERS = pattern`^put (${NUMBER}) time counters? on (?:that card|it)$`;
const CAST_FREE = pattern`^you may cast (any number of|up to (${NUMBER})) spells from among (?:them|those cards|the exiled cards) without paying their mana costs$`;

function readAfterExile(sentence: string): Effect | null {
  const text = sentence.trim().replace(/\.$/, '');
  // No time limit means right now.
  if (/^you may cast (?:that card|it) without paying its mana cost$/i.test(text))
    return { op: 'castNow', free: true, most: 1 };
  const play = text.match(MAY_PLAY);
  if (play) {
    const [, before, verb, thisTurn, free, after, anyMana] = play;
    const said = [before, thisTurn, after].filter(Boolean);
    const until = said.length === 1 && readDuration(said[0]);
    if (!until) return null;
    return {
      op: 'mayPlay',
      until,
      castOnly: verb.toLowerCase() === 'cast',
      free: !!free,
      anyMana: !!anyMana,
    };
  }
  const cast = text.match(CAST_FREE);
  if (cast) return { op: 'castNow', free: true, most: cast[2] ? toCount(cast[2]) : 99 };
  const time = text.match(TIME_COUNTERS);
  if (time) return { op: 'suspend', amount: toCount(time[1]) };
  if (/^put that card into your hand at the beginning of your next end step$/i.test(text))
    return { op: 'handAtEnd' };
  if (/^put the rest into your hand$/i.test(text)) return { op: 'restToHand' };
  return null;
}

const exiles = ({ op }: Effect) =>
  ['exileTop', 'exileCause', 'searchToExile', 'exileUntilNonland'].includes(op);

/** Adds the sentence to what came before it, if that exiled something. Returns false if it's about something else. */
export function addToExile(effects: Effect[], sentence: string): boolean {
  const last = effects.at(-1);
  const inside = last?.op === 'may' ? last.effects : last?.op === 'sacrificeIt' ? last.after : undefined;
  const list = inside?.some(exiles) ? inside : effects;
  if (!list.some(exiles)) return false;
  const play = list.at(-1);
  if (play?.op === 'mayPlay' && ONLY_ANY_MANA.test(sentence.trim().replace(/\.$/, ''))) {
    play.anyMana = true;
    return true;
  }
  const more = readAfterExile(sentence);
  const until = list.find((effect) => effect.op === 'exileUntilNonland');
  if (more && until && /\b(?:those|them)\b/i.test(sentence)) until.all = true;
  if (more) list.push(more);
  return !!more;
}

/** "You may cast target instant card from your graveyard" and the sentences that belong to it. */
export function addToCastNow(effects: Effect[], sentence: string): boolean {
  const last = effects.at(-1);
  if (last?.op !== 'castNow' || !last.spec) return false;
  const isExiledAfter =
    /^If (?:that|the) spell would be put into (?:your|a) graveyard, exile it instead\.?$/i;
  if (!isExiledAfter.test(sentence)) return false;
  last.exileAfter = true;
  return true;
}

/** "Exile target nonland card from your graveyard with two time counters on it." */
export function readSuspendTarget(sentence: string): Effect | null {
  const match = sentence.match(SUSPEND_TARGET);
  if (!match) return null;
  const [, what, fromGraveyard, count] = match;
  const filter = parseFilter(what);
  if (!filter) return null;
  const spec: TargetSpec = fromGraveyard
    ? { graveyard: { filter, whose: 'you' }, min: 1, max: 1 }
    : { filter, min: 1, max: 1 };
  return { op: 'suspend', amount: toCount(count), spec };
}
const SUSPEND_TARGET = pattern`^exile target (.+?)(?:( from your graveyard) with| and put) (${NUMBER}) time counters? on it\.?$`;

/** Everything with time counters gets suspend here, so there's nothing left to do. */
export function isAboutSuspend(effects: Effect[], sentence: string): boolean {
  const last = effects.at(-1);
  const before = last?.op === 'may' ? last.effects.at(-1) : last;
  return (
    before?.op === 'suspend' &&
    /^If (?:it|that card) doesn't have suspend, it gains suspend\.?$/i.test(sentence)
  );
}
