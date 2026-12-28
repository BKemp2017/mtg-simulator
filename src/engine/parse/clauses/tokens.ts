// Clauses that make tokens.
import type { Amount, CopyChanges, Effect, TokenSpec } from '../../types.ts';
import { readAmount } from '../amounts.ts';
import { TOKEN_TEXT } from '../costs.ts';
import { parseFilter } from '../filters.ts';
import { parseSelector, remember } from '../targets.ts';
import { COLORS_BY_NAME, NUMBER, capitalize, fixed, pattern, readKeywords, readNumber } from '../words.ts';
import type { ClauseRule } from './rules.ts';
import { action, whole } from './rules.ts';

export const artifactToken = (name: string): TokenSpec => ({
  name,
  colors: [],
  types: ['Artifact'],
  subtypes: [name],
  keywords: name === 'Vibranium' ? ['indestructible'] : [],
  text: TOKEN_TEXT[name],
});

const colorsIn = (text: string) =>
  Object.keys(COLORS_BY_NAME)
    .filter((color) => text.toLowerCase().includes(color))
    .map((color) => COLORS_BY_NAME[color]);

const splitWords = (text: string) => text.trim().split(/\s+/).filter(Boolean);

const NOT_LEGENDARY =
  /^(?:the token|the tokens|it|they)?(?:'s| is|'re| are)?(?:n't| not) legendary(?: if (?:equipped|that) creature is legendary)?$/i;

/** Reads "it isn't legendary, it has haste, and it's an Illusion in addition to its other types". */
function readChanges(text: string): CopyChanges | null {
  const changes: CopyChanges = {};
  for (const part of text.split(/,? and (?=it|the token|they|isn't)|, /)) {
    const keywords = part.match(/^(?:it|the token|they) (?:has|have) (.+)$/i)?.[1];
    const subtype = part.match(/^(?:it's|the token is) an? ([A-Z]\w+) in addition to its other types$/)?.[1];
    if (NOT_LEGENDARY.test(part)) changes.notLegendary = true;
    else if (keywords) {
      const known = readKeywords(keywords);
      if (!known) return null;
      changes.keywords = known;
    } else if (subtype) changes.subtypes = [subtype];
    else return null;
  }
  return changes;
}

export const tokenRules: ClauseRule[] = [
  // "Create a tapped and attacking token that's a copy of target creature, except it isn't legendary"
  whole(
    pattern`^(?:(for each card you've discarded this turn), )?(?:you (may )?)?create (${NUMBER}) (tapped )?(and attacking )?tokens? that(?:'s a copy| are copies) of (.+?)(?:, except (.+))?$`,
    (match, { context }) => {
      const [, perDiscard, optional, count, tapped, attacking, what, exceptions] = match;
      const pointsBack = /\b(?:it|that|those|them)\b/i.test(what);
      if (pointsBack && (context.lost || (context.it === 'self' && !/^it$/i.test(what)))) return null;
      const changes = exceptions ? readChanges(exceptions) : {};
      const of = remember(parseSelector(what, context), context);
      if (!changes || !of || of.sel === 'all' || (perDiscard && !/^an?$/i.test(count))) return null;
      const effect: Effect = {
        op: 'copyToken',
        of,
        amount: perDiscard ? { kind: 'discarded' } : readNumber(count),
        changes,
        tapped: !!tapped,
        attacking: !!attacking,
        who: 'you',
      };
      return optional ? [{ op: 'may', effects: [effect], text: capitalize(match[0]) }] : [effect];
    },
  ),
  action(
    pattern`^create (${NUMBER}) (tapped )?(Treasure|Food|Clue|Blood|Map|Gold|Powerstone|Vibranium|Junk) tokens?$`,
    ([, count, tapped, kind], { asChoice, who }) => {
      const name = capitalize(kind.toLowerCase());
      return asChoice({
        op: 'token',
        amount: readNumber(count),
        token: artifactToken(name),
        tapped: !!tapped || name === 'Powerstone',
        who,
      });
    },
  ),
  action(/^investigate$/i, () => [
    { op: 'token', amount: fixed(1), token: artifactToken('Clue'), who: 'you' },
  ]),
  // "Create two 1/1 white Soldier creature tokens with flying that are tapped and attacking"
  action(
    pattern`^create (${NUMBER}|a number of) (tapped )?(\d+|X)\/(\d+|X) ((?:(?:white|blue|black|red|green|colorless)(?:, | and |,? and )?)+) ((?:[A-Z][\w'-]+ ?)+)((?:artifact |enchantment )*)creature tokens?(?: with ([a-z, ]+?))?( that(?:'s| are) (?:tapped and )?attacking)?(?: for each (.+)| equal to (.+)|, where X is (.+))?$`,
    (match, { asChoice, who, context }) => {
      const [, count, tapped, power, toughness, colors, name, moreTypes, abilities, attacking] = match;
      const [, , , , , , , , , , forEach, equalTo, whereX] = match;
      const keywords = abilities ? readKeywords(abilities) : [];
      let amount: Amount | null = count === 'a number of' ? null : readNumber(count);
      if (forEach) {
        const filter = parseFilter(forEach);
        amount = filter && { kind: 'count', filter };
      }
      if (equalTo) amount = readAmount(equalTo, context);
      if (whereX) amount = count.toLowerCase() === 'x' ? readAmount(whereX, context) : null;
      const sizeIsX = /x/i.test(power + toughness);
      if (!keywords || !amount || sizeIsX) return null;

      const words = splitWords(name);
      const subtypes = words.filter((word) => /^[A-Z]/.test(word));
      const lowerCase = words.filter((word) => /^[a-z]/.test(word));
      const extraTypes = [...lowerCase, ...splitWords(moreTypes)].map(capitalize);
      return asChoice({
        op: 'token',
        amount,
        token: {
          name: subtypes.join(' '),
          power: +power,
          toughness: +toughness,
          colors: colorsIn(colors),
          types: [...extraTypes, 'Creature'],
          subtypes,
          keywords,
        },
        tapped: !!tapped || !!attacking,
        attacking: !!attacking,
        who,
      });
    },
  ),
];
