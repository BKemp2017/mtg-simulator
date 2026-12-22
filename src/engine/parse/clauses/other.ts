// Everything else: counterspells, mana, extra turns and combats.
import { manaUnits } from '../costs.ts';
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
  action(/^proliferate$/i, () => [{ op: 'proliferate' }]),
  whole(/^you win the game$/i, () => [{ op: 'win' }]),
  whole(/^(?:you )?take an extra turn after this one$/i, () => [{ op: 'extraTurn' }]),
  whole(
    /^after this (?:main )?phase, there is an additional combat phase(?: followed by an additional main phase)?$/i,
    () => [{ op: 'extraCombat' }],
  ),
  action(/^play an additional land this turn$/i, () => [{ op: 'extraLand' }]),
];
