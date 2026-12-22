// Clauses about damage and fighting.
import type { Amount, Effect, Reference } from '../../types.ts';
import type { Context } from '../amounts.ts';
import { readAmount } from '../amounts.ts';
import { clause } from '../effects.ts';
import { parseFilter } from '../filters.ts';
import { parseSelector, parseTarget, remember } from '../targets.ts';
import { NUMBER, pattern, readNumber, toCount } from '../words.ts';
import type { ClauseRule } from './rules.ts';
import { whole } from './rules.ts';
import { whoOf } from './who.ts';

/** Once something has been targeted, "it" is the first thing that was chosen. */
const currentIt = (context: Context): Reference => (context.it === 'target' ? 'first' : context.it);

function damageSource(subject: string | undefined, context: Context): Reference {
  if (!subject || subject === '~') return 'self';
  if (/^(?:enchanted|equipped)/i.test(subject)) return 'attached';
  return currentIt(context);
}

/** The creature you control that does the hitting, chosen before what it hits. */
const pickYourCreature: Effect = {
  op: 'pick',
  to: { sel: 'target', spec: { filter: { types: ['Creature'], controller: 'you' }, min: 1, max: 1 } },
};

const A_GROUP_OF_PLAYERS =
  /^(each opponent|each player|you|that player|each other player|its controller|that creature's controller|defending player)$/i;

/** Reads the end of "deals 3 damage to …". */
function readDamageTo(to: string, amount: Amount, from: Reference, context: Context): Effect[] | null {
  if (A_GROUP_OF_PLAYERS.test(to))
    return [{ op: 'damage', amount, from, to: { sel: 'who', who: whoOf(to) } }];

  const both = to.match(/^each (.+?) and each (opponent|player)$/i);
  const filter = both && parseFilter(both[1]);
  if (filter) {
    const who = both[2] === 'player' ? 'each' : 'eachOpponent';
    return [
      { op: 'damage', amount, from, to: { sel: 'all', filter } },
      { op: 'damage', amount, from, to: { sel: 'who', who } },
    ];
  }

  const split = to.match(pattern`^(.+?) and (${NUMBER}) damage to (.+)$`);
  if (split) {
    const first = parseSelector(split[1], context);
    const second = clause(`deals ${split[2]} damage to ${split[3]}`, context);
    if (first && second) return [{ op: 'damage', amount, from, to: remember(first, context)! }, ...second];
  }

  const selector = remember(parseSelector(to, context), context);
  return selector && [{ op: 'damage', amount, from, to: selector }];
}

export const damageRules: ClauseRule[] = [
  whole(
    pattern`^(?:(~|it|that creature|this creature) )?deals? (${NUMBER}) damage divided as you choose among (?:any number of|one, two, or three|one or two|up to ${NUMBER}) targets?( creatures?)?$`,
    ([, , count, onlyCreatures]) => [
      {
        op: 'damage',
        amount: readNumber(count),
        divided: true,
        to: {
          sel: 'target',
          spec: {
            filter: { types: onlyCreatures ? ['Creature'] : ['Creature', 'Planeswalker'] },
            players: onlyCreatures ? undefined : 'any',
            min: 1,
            max: 9,
          },
        },
      },
    ],
  ),
  whole(
    pattern`^(?:(~|it|that creature|enchanted creature|equipped creature) )?deals? (?:(${NUMBER}) damage|damage equal to (.+?)) to (.+?)(?:, where X is (.+)| for each (.+))?$`,
    ([, subject, count, equalTo, to, whereX, forEach], { context }) => {
      const from = damageSource(subject, context);
      const aboutSource = { ...context, it: from };
      let amount = count ? readNumber(count) : readAmount(equalTo, aboutSource);
      if (whereX) amount = readAmount(whereX, aboutSource);
      if (forEach) {
        const filter = parseFilter(forEach);
        amount = filter && count ? { kind: 'count', filter, times: toCount(count) } : null;
      }
      return amount && readDamageTo(to, amount, from, context);
    },
  ),
  whole(/^target creature you control deals damage equal to its power to (target .+)$/i, ([, to]) => {
    const spec = parseTarget(to);
    if (!spec) return null;
    const power: Amount = { kind: 'stat', stat: 'power', of: 'first' };
    return [pickYourCreature, { op: 'damage', amount: power, from: 'first', to: { sel: 'target', spec } }];
  }),
  whole(/^(~|it|target creature you control) fights (.+)$/i, ([, fighter, rival], { context }) => {
    const spec = parseTarget(rival);
    if (!spec) return null;
    if (/^target/i.test(fighter))
      return [pickYourCreature, { op: 'fight', fighter: 'first', to: { sel: 'target', spec } }];
    return [{ op: 'fight', fighter: currentIt(context), to: { sel: 'target', spec } }];
  }),
];
