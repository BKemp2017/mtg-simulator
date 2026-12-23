// Reads one clause, such as "draw two cards", into an effect.
// To teach the game a new kind of sentence, add a rule to one of the lists in ./clauses.
import type { Effect } from '../types.ts';
import type { Context } from './amounts.ts';
import { cardRules } from './clauses/cards.ts';
import { damageRules } from './clauses/damage.ts';
import { otherRules } from './clauses/other.ts';
import { permanentRules } from './clauses/permanents.ts';
import { playerRules } from './clauses/players.ts';
import type { Clause, ClauseRule } from './clauses/rules.ts';
import { tokenRules } from './clauses/tokens.ts';
import { SUBJECT, whoOf } from './clauses/who.ts';

/** Tried from top to bottom. The first rule that understands the clause wins. */
const RULES: ClauseRule[] = [
  ...playerRules,
  ...cardRules,
  ...tokenRules,
  ...damageRules,
  ...permanentRules,
  ...otherRules,
];

/** Sentences the engine already takes care of, so there's nothing to do. */
const NOTHING_TO_DO =
  /^(it can't be regenerated|they can't be regenerated|shuffle|then shuffle|that player shuffles|shuffle your library|activate only as a sorcery)$/i;

/** "draws", "loses" and so on, as they appear after "each opponent". */
const THIRD_PERSON =
  /^(draw|discard|lose|gain|mill|sacrifice|create|put|search|scrie|surveil|exile|return|get)s\b/i;

/**
 * "For each opponent, exile up to one target creature that player controls" picks a target per
 * opponent. "For each opponent, create a Treasure token" just counts them.
 */
function readForEachOpponent(text: string, context: Context): Effect[] | null {
  const theirs = /\bthat (?:player|opponent) controls\b/i;
  const effects = clauseOf(text.replace(theirs, 'an opponent controls'), context);
  if (!effects) return null;
  if (theirs.test(text)) {
    context.lost = true; // "it" could be any of them
    context.group = { sel: 'ref', ref: 'everyTarget' };
    return [{ op: 'forEachOpponent', effects }];
  }
  const [effect] = effects;
  const makesOne =
    effects.length === 1 &&
    effect.op === 'token' &&
    effect.who === 'you' &&
    effect.amount.kind === 'number' &&
    effect.amount.value === 1;
  return makesOne ? [{ ...effect, amount: { kind: 'opponentCount' } }] : null;
}

/** Returns the clause's effects, or null if no rule understands it. */
export function clauseOf(source: string, context: Context): Effect[] | null {
  const text = source
    .trim()
    .replace(/\.$/, '')
    .replace(/^then /i, '');
  if (!text || NOTHING_TO_DO.test(text)) return [];

  const forEach = text.match(/^for each opponent, (.+)$/is)?.[1];
  if (forEach) return readForEachOpponent(forEach, context);

  const watching = text.match(
    /^until your next turn, whenever (?:any|one) of those creatures deals combat damage to a player, (.+)$/i,
  )?.[1];
  if (watching && context.group) {
    const effects = clauseOf(watching, context);
    return effects && [{ op: 'watch', to: context.group, effects, text }];
  }

  const subject = text.match(SUBJECT);
  if (subject) context.who = whoOf(subject[1]);
  const { who } = context;
  const youMay = subject?.[2] && who === 'you';
  const clause: Clause = {
    text,
    action: text.slice(subject?.[0].length ?? 0).replace(THIRD_PERSON, '$1'),
    who,
    hasSubject: !!subject,
    context,
    asChoice: (effect) => (youMay ? [{ op: 'may', effects: [effect], text }] : [effect]),
  };
  for (const rule of RULES) {
    const match = clause[rule.part].match(rule.pattern);
    const effects = match && rule.read(match, clause);
    if (effects) return effects;
  }
  return null;
}
