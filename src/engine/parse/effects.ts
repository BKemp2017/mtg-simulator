// Reads whole sentences and paragraphs, and decides which parts have to be done by hand.
import type { Effect, Reference, TargetSpec } from '../types.ts';
import type { Context } from './amounts.ts';
import { clauseOf } from './clauses.ts';
import { parseFilter } from './filters.ts';
import { readWholeText } from './wholeText.ts';
import { addToCastNow, addToExile, isAboutSuspend, readSuspendTarget } from './exile.ts';
import { NUMBER, capitalize, pattern, readKeywords, toCount } from './words.ts';

const PRONOUN = /\b(?:it|its|them|they|those|that (?:creature|permanent|artifact|token|card|land)(?:'s)?)\b/i;
const THAT_CARD = /\bthat (?:creature|permanent|artifact|land)\b/i;
/** These clauses explain their own pronouns: "search for a card and put it into your hand". */
const EXPLAINS_ITSELF =
  /^(?:you )?(?:search|create|creates|target|return target|exile target)\b|\btarget\b.*\b(?:it|its|that)\b/i;

/** Is there an "it" or "that creature" here that could mean the wrong card? */
function isUnclear(text: string, context: Context): boolean {
  if (context.group && /\b(?:them|they|those creatures)\b/i.test(text) && !/\b(?:it|its|that)\b/i.test(text))
    return false;
  if (EXPLAINS_ITSELF.test(text.trim())) return false;
  return context.lost ? PRONOUN.test(text) : context.it === 'self' && THAT_CARD.test(text);
}

/** On a card about one person, "he", "she" and "her power" always mean the card itself. */
const nameHeAndShe = (text: string) =>
  text
    .replace(/^s?he (?=gets|gains|connives|deals|can't)/i, '~ ')
    .replace(/\b(?:his|her) (?=power|toughness)/gi, "~'s ")
    .replace(/\bon (?:him|her)$/i, 'on ~');

/** "Until end of turn, it gains flying and gets +2/+0" is easier to read the other way around. */
const putDurationLast = (text: string) =>
  text
    .replace(/^until end of turn, (.+?)(, where X is .+| for each .+)?$/i, '$1 until end of turn$2')
    .replace(/^(.+?) gains ([a-z, ]+?) and gets ([+-]\S+)(?= until end of turn)/i, '$1 gets $3 and gains $2');

/** A pronoun that can't be tied to one card for certain makes the clause unknown. Asking beats guessing. */
export function clause(source: string, context: Context): Effect[] | null {
  const named = putDurationLast(nameHeAndShe(source));
  const text = context.aboutSelf ? named.replace(/^it (?=gains|gets|can't)/i, '~ ') : named;
  if (isUnclear(text, context)) return null;
  const effects = clauseOf(text, context);
  const last = effects?.at(-1);
  context.aboutSelf =
    !!last && 'to' in last && last.to.sel === 'ref' && last.to.ref === 'self' && context.it === 'cause';
  for (const effect of effects ?? []) {
    if ('to' in effect && effect.to.sel === 'all') {
      // Tapping "all untapped creatures" would leave none to look back at.
      const { tapped, untapped } = effect.to.filter;
      if (effect.op === 'steal') context.group = { sel: 'ref', ref: 'everyTarget' };
      else context.group = tapped || untapped ? undefined : effect.to;
    } else if ('to' in effect && effect.to.sel === 'target') context.group = undefined;
    if (
      effect.op === 'token' ||
      effect.op === 'copyToken' ||
      effect.op === 'sacrifice' ||
      effect.op === 'search'
    )
      context.lost = true;
    else if ('to' in effect && effect.to?.sel === 'target') context.lost = false;
  }
  return effects;
}

/** Reads a sentence, splitting it at "then", "and" or a comma if it holds more than one clause. */
function readSentence(text: string, context: Context): Effect[] | null {
  const before = { lost: false, aboutSelf: false, group: undefined, ...context };
  const single = clause(text, context);
  if (single) return single;
  Object.assign(context, before);
  for (const joint of [/,? then /gi, /,? and /gi, /, /g]) {
    for (const match of text.matchAll(joint)) {
      const first = clause(text.slice(0, match.index), context);
      const after = text.slice(match.index + match[0].length);
      // "Put a +1/+1 counter on it and a plan counter on ~"
      const morePutting = /^put\b/i.test(text) && /^an? \S+ counter on\b/i.test(after);
      // "~ gets +2/+0 until end of turn and can't be blocked this turn": still about the same creature.
      const sameSubject =
        /^(?:can't|gains|gets) /i.test(after) && text.match(/^(~|target creature)(?= )/i)?.[1];
      const subject = sameSubject === '~' ? '~ ' : 'it ';
      const more = morePutting ? `put ${after}` : sameSubject ? subject + after : after;
      const rest = first && readSentence(more, context);
      if (rest) return [...first, ...rest];
      Object.assign(context, before);
    }
  }
  return null;
}

const tidy = (text: string) =>
  text
    .replace(/\.$/, '')
    .replace(/, then shuffle$/i, '')
    .replace(/^then /i, '');

export interface ParsedEffects {
  effects: Effect[];
  /** False if any part has to be done by hand. */
  ready: boolean;
}

/**
 * Reads a run of sentences. A sentence that isn't understood becomes a step the player does by hand.
 * If later sentences depend on it, the whole text does.
 */
export function parseEffects(text: string, trigger = false, it: Reference = 'self'): ParsedEffects {
  const whole = readWholeText(text);
  if (whole) return { effects: whole, ready: true };
  const modal = readModes(text, trigger, it);
  if (modal) return modal;

  const context: Context = { it, who: 'you', text, trigger };
  const effects: Effect[] = [];
  let ready = true;
  const sentences = text
    .replace(/\n/g, ' ')
    .split(/(?<=\.)\s+(?=[A-Z~{])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  for (const [i, sentence] of sentences.entries()) {
    context.who = 'you';
    if (
      addToCopy(effects, sentence) ||
      addToExile(effects, sentence) ||
      addToCastNow(effects, sentence) ||
      isAboutSuspend(effects, sentence)
    )
      continue;
    const ifYouDo = sentence.match(/^(?:If|When) you do, (.+)$/i)?.[1];
    const choice = effects.at(-1);
    const ifCast = sentence.match(/^If you cast a spell this way, (.+)$/i)?.[1];
    if (ifCast && choice?.op === 'castNow') {
      const after = readSentence(tidy(ifCast), context);
      if (after) {
        choice.after = after;
        continue;
      }
    }
    if (ifYouDo && choice?.op === 'sacrificeIt') {
      const after = readSentence(tidy(ifYouDo), context);
      if (after) {
        choice.after = after;
        continue;
      }
    }
    if (ifYouDo && choice?.op === 'may') {
      if (addToExile(effects, ifYouDo)) continue;
      const followUp = readSentence(tidy(ifYouDo), context);
      choice.effects = [...choice.effects, ...(followUp ?? [{ op: 'manual' as const, text: ifYouDo }])];
      if (!followUp) ready = false;
      continue;
    }
    if (choice?.op === 'may' && /^Do this only once each turn\.?$/i.test(sentence)) {
      choice.oncePerTurn = true;
      continue;
    }
    const read = readIfYouControl(sentence, sentences[i + 1], context) ?? readOptional(sentence, context);
    if (read) {
      effects.push(...read);
      continue;
    }
    if (IS_A_LIMIT.test(sentence)) continue;
    if (othersDependOn(sentence, sentences.slice(i + 1)))
      return { effects: [{ op: 'manual', text }], ready: false };
    effects.push({ op: 'manual', text: sentence });
    ready = false;
  }
  // Paying without knowing what for is no use to anyone.
  if (effects.some((effect) => effect.op === 'may' && effect.effects.every(({ op }) => op === 'pay')))
    return { effects: [{ op: 'manual', text }], ready: false };
  return { effects, ready };
}

const THE_TOKENS = '(?:it|that token|the token|them|those tokens|the tokens|they)';
const GAINS = new RegExp(`^${THE_TOKENS} gains? ([a-z, ]+?)\\.?$`, 'i');
const ENTERS_ATTACKING = new RegExp(`^${THE_TOKENS} enters? tapped and attacking\\.?$`, 'i');
const LEAVES = new RegExp(`^(exile|sacrifice) ${THE_TOKENS} at the beginning of the next end step\\.?$`, 'i');

/** Sentences after "create a token that's a copy…" that say more about the token. */
function addToCopy(effects: Effect[], sentence: string): boolean {
  const last = effects.at(-1);
  const copy = last?.op === 'may' ? last.effects.at(-1) : last;
  if (copy?.op !== 'copyToken') return false;
  const keywords = readKeywords(sentence.match(GAINS)?.[1] ?? '');
  const leaves = sentence.match(LEAVES)?.[1].toLowerCase();
  if (keywords) copy.changes.keywords = [...(copy.changes.keywords ?? []), ...keywords];
  else if (ENTERS_ATTACKING.test(sentence)) copy.tapped = copy.attacking = true;
  else if (leaves) copy.atEnd = leaves as 'exile';
  else return false;
  return true;
}

/** These say when something can be used. script.ts deals with them. */
const IS_A_LIMIT = /^(Activate|This ability costs|Spend this mana|Cast this spell only)/i;

/** Is this unread sentence tied up with the ones around it? */
const othersDependOn = (sentence: string, later: string[]) =>
  /\b(if|instead|unless|would|this way|those|repeat|copy|until)\b/i.test(sentence) ||
  /\b(that|it|them|they)\b/i.test(later.join(' '));

const CAST_FROM_GRAVEYARD =
  /^you may cast target (.+? card)( with mana value less than or equal to (?:his|her|its|~'s) power)? from your graveyard( without paying its mana cost)?\.?$/i;

const IF_YOU_CONTROL = pattern`^(?:Then )?if you control (?:(${NUMBER}) or more|an?) ([^,]+), (.+)$`;

/** "Then if you control six or more Humans, draw a card." */
function readIfYouControl(sentence: string, next: string | undefined, context: Context): Effect[] | null {
  const match = sentence.match(IF_YOU_CONTROL);
  // "An artifact and an enchantment" asks for both, which one count can't say.
  if (!match || / and an? /i.test(match[2]) || /\binstead\b/i.test(sentence)) return null;
  if (/^(?:otherwise|if you do)\b/i.test(next ?? '')) return null;
  const filter = parseFilter(match[2]);
  const effects = filter && readSentence(tidy(match[3]), context);
  // Targets are picked before anyone counts, so those are left alone.
  if (!effects || JSON.stringify(effects).includes('"sel":"target"')) return null;
  filter.controller = 'you';
  return [{ op: 'ifYouControl', filter, min: match[1] ? toCount(match[1]) : 1, effects }];
}

/** Reads one sentence, including "You may…". */
function readOptional(sentence: string, context: Context): Effect[] | null {
  if (/^You may exert ~ as it attacks\.?$/i.test(sentence))
    return [
      {
        op: 'may',
        effects: [{ op: 'exert', to: { sel: 'ref', ref: 'self' } }],
        text: 'Exert it? It hits harder now but stays tapped on your next untap step.',
      },
    ];
  const suspended = readSuspendTarget(sentence);
  if (suspended) return [suspended];
  const castTarget = sentence.match(CAST_FROM_GRAVEYARD);
  const what = castTarget && parseFilter(castTarget[1]);
  if (castTarget && what) {
    const [, , byPower, free] = castTarget;
    const spec: TargetSpec = { graveyard: { filter: what, whose: 'you' }, min: 0, max: 1 };
    if (byPower) spec.maxManaValue = { kind: 'stat', stat: 'power', of: 'self' };
    return [{ op: 'castNow', spec, most: 1, free: !!free }];
  }
  const youMay = sentence.match(/^you may (.+)$/i)?.[1];
  if (youMay) {
    const effects = readSentence(tidy(youMay), context);
    return effects && [{ op: 'may', effects, text: capitalize(youMay) }];
  }
  // "Its controller may search": the search itself lets them find nothing, so it needs no extra question.
  const theyMay = /^(?:its controller|that player) may search /i.test(sentence);
  return readSentence(tidy(theyMay ? sentence.replace(' may ', ' ') : sentence), context);
}

const HOW_MANY: Record<string, number> = {
  one: 1,
  'up to one': 1,
  two: 2,
  'up to two': 2,
  'one or both': 2,
  three: 3,
};

/** The game rolls for you, unless the card says a discard lets you pick. */
const AT_RANDOM =
  /^choose one at random(?: —|\.)?( If you discarded a card this turn, you choose one instead\.)?\s*$/i;

/** "Choose one —" and the bullet points under it. */
function readModes(text: string, trigger: boolean, it: Reference): ParsedEffects | null {
  const [heading, ...bullets] = text.split('\n• ');
  if (!bullets.length) return null;
  const byChance = heading.match(AT_RANDOM);
  if (!byChance && /\bat random\b/i.test(heading)) return null;
  const match = (byChance ? 'choose one —' : heading).match(
    /^(.*?)choose (one or both|one or more|up to one|up to two|one|two|three)\b[^—]*—?\s*$/is,
  );
  if (!match) return null;
  const [, before, howMany] = match;
  const first = before.trim() ? parseEffects(before, trigger, it) : { effects: [], ready: true };
  const modes = bullets.map((bullet) => {
    const withoutLabel = bullet.replace(/^[^—]{1,40} — /, '').trim();
    return { text: bullet.trim(), effects: parseEffects(withoutLabel, trigger, it).effects };
  });
  const count = howMany.toLowerCase();
  return {
    effects: [
      ...first.effects,
      {
        op: 'modal',
        choose: HOW_MANY[count] ?? modes.length,
        upTo: /or|up/.test(count),
        ...(byChance && { random: byChance[1] ? 'unlessDiscarded' : 'always' }),
        modes,
      },
    ],
    ready: first.ready,
  };
}
