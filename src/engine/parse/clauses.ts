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

/** Returns the clause's effects, or null if no rule understands it. */
export function clauseOf(source: string, context: Context): Effect[] | null {
  const text = source
    .trim()
    .replace(/\.$/, '')
    .replace(/^then /i, '');
  if (!text || NOTHING_TO_DO.test(text)) return [];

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
