// Everything else: counterspells, mana, extra turns and combats.
import { manaUnits, symbols } from '../costs.ts';
import { parseFilter } from '../filters.ts';
import { fixed } from '../words.ts';
import type { ClauseRule } from './rules.ts';
import { action, whole } from './rules.ts';

export const otherRules: ClauseRule[] = [
  whole(/^counter target (.*?)spell(?: unless its controller pays \{(\d+)\})?$/i, ([, what, price]) => {
    const spell = what.trim() ? parseFilter(what) : {};
    return spell && [{ op: 'counter', spec: { spell, min: 1, max: 1 }, unless: price ? +price : undefined }];
  }),
  whole(/^monstrosity (\d+)$/i, ([, count]) => [
    { op: 'counters', amount: fixed(+count), kind: '+1/+1', to: { sel: 'ref', ref: 'self' } },
  ]),
  action(/^add (.+)$/i, ([, mana]) => {
    const units = manaUnits(mana);
    return units && [{ op: 'mana', units }];
  }),
  // Only ever as part of "you may pay {1}. If you do, …"
  whole(/^pay ((?:\{[^}]+\})+)$/i, ([, price]) => {
    const mana = symbols(price);
    return mana.some((symbol) => /[XE]/.test(symbol)) ? null : [{ op: 'pay', mana }];
  }),
  whole(/^transform (~|it)$/i, ([, what], { context }) =>
    what === '~' || context.it === 'self' ? [{ op: 'transform', to: { sel: 'ref', ref: 'self' } }] : null,
  ),
  whole(/^choose a creature type$/i, () => [{ op: 'chooseType' }]),
  whole(
    /^the next spell of the chosen creature type you cast this turn can be cast as though it had flash$/i,
    () => [{ op: 'flashForType' }],
  ),
  whole(
    /^exile ~, then return it to the battlefield transformed under (?:your|its owner's) control$/i,
    () => [{ op: 'returnTransformed' }],
  ),
  action(/^proliferate$/i, () => [{ op: 'proliferate' }]),
  whole(/^you win the game$/i, () => [{ op: 'win' }]),
  whole(/^(?:you )?take an extra turn after this one$/i, () => [{ op: 'extraTurn', count: 1, who: 'you' }]),
  whole(/^you become the monarch$/i, () => [{ op: 'becomeMonarch', who: 'you' }]),
  whole(/^attach ~ to that player$/i, () => [{ op: 'attachToPlayer', who: 'that' }]),
  whole(/^each creature that convoked ~ connives$/i, () => [{ op: 'helpersConnive' }]),
  whole(
    /^after this (?:main )?phase, there is an additional combat phase(?: followed by an additional main phase)?$/i,
    () => [{ op: 'extraCombat' }],
  ),
  action(/^play an additional land this turn$/i, () => [{ op: 'extraLand' }]),
];
