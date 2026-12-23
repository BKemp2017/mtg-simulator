// Clauses that make tokens.
import type { Amount, TokenSpec } from '../../types.ts';
import { readAmount } from '../amounts.ts';
import { TOKEN_TEXT } from '../costs.ts';
import { parseFilter } from '../filters.ts';
import { COLORS_BY_NAME, NUMBER, capitalize, fixed, pattern, readKeywords, readNumber } from '../words.ts';
import type { ClauseRule } from './rules.ts';
import { action } from './rules.ts';

const artifactToken = (name: string): TokenSpec => ({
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

export const tokenRules: ClauseRule[] = [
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
