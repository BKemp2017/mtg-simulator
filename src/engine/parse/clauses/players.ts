// Clauses about players: drawing, life, discarding, sacrificing.
import { readAmount, readEach } from '../amounts.ts';
import { parseFilter } from '../filters.ts';
import { NUMBER, fixed, pattern, readNumber, toCount } from '../words.ts';
import type { ClauseRule } from './rules.ts';
import { action } from './rules.ts';
import { whoOf } from './who.ts';

export const playerRules: ClauseRule[] = [
  // Counters on players
  action(/^get ((?:\{E\})+)$/, ([, symbols], { asChoice, who }) =>
    asChoice({ op: 'playerCounter', kind: 'energy', amount: fixed(symbols.length / '{E}'.length), who }),
  ),
  action(
    pattern`^get (${NUMBER}) (poison|experience|rad|energy) counters?$`,
    ([, count, kind], { asChoice, who }) =>
      asChoice({ op: 'playerCounter', kind: kind.toLowerCase(), amount: readNumber(count), who }),
  ),

  // Drawing and milling
  action(pattern`^draw (${NUMBER}) (?:additional )?cards?$`, ([, count], { asChoice, who }) =>
    asChoice({ op: 'draw', amount: readNumber(count), who }),
  ),
  action(/^draw a card for each (.+)$/i, ([, things], { asChoice, who }) => {
    const amount = readEach(things);
    return amount && asChoice({ op: 'draw', amount, who });
  }),
  action(/^draw cards equal to (.+)$/i, ([, number], { asChoice, who, context }) => {
    const amount = readAmount(number, context);
    return amount && asChoice({ op: 'draw', amount, who });
  }),
  action(pattern`^mill (${NUMBER}) cards?$`, ([, count], { asChoice, who }) =>
    asChoice({ op: 'mill', amount: readNumber(count), who }),
  ),
  action(pattern`^(scry|surveil) (${NUMBER})$`, ([, op, count]) => [
    { op: op.toLowerCase() as 'scry', amount: readNumber(count), who: 'you' },
  ]),

  // Life
  action(
    pattern`^(gain|lose) (${NUMBER}) life(?: for each (.+))?$`,
    ([, verb, count, things], { asChoice, who }) => {
      const op = verb.toLowerCase() as 'gain';
      if (!things) return asChoice({ op, amount: readNumber(count), who });
      const amount = count.toLowerCase() === 'x' ? null : readEach(things, toCount(count));
      return amount && asChoice({ op, amount, who });
    },
  ),
  action(/^(gain|lose) life equal to (.+)$/i, ([, verb, number], { asChoice, who, context }) => {
    const amount = readAmount(number, context);
    return amount && asChoice({ op: verb.toLowerCase() as 'gain', amount, who });
  }),

  // Discarding and sacrificing
  action(pattern`^discard (${NUMBER}) cards?( at random)?$`, ([, count, atRandom], { asChoice, who }) =>
    asChoice({ op: 'discard', amount: readNumber(count), who, random: !!atRandom }),
  ),
  action(/^discard (?:their|your) hand$/i, (_, { asChoice, who }) =>
    asChoice({ op: 'discard', amount: fixed(99), who, hand: true }),
  ),
  action(/^sacrifice (it|~)$/i, ([, what], { asChoice, who, context }) =>
    who === 'you'
      ? asChoice({ op: 'sacrificeIt', to: { sel: 'ref', ref: what === '~' ? 'self' : context.it } })
      : null,
  ),
  action(
    pattern`^sacrifice (${NUMBER}) (.+?)(?: of (?:their|his or her|your) choice)?( with the greatest power among creatures (?:they control|that player controls|he or she controls))?$`,
    ([, count, what, greatest], { asChoice, who }) => {
      const filter = parseFilter(what);
      return (
        filter && asChoice({ op: 'sacrifice', amount: readNumber(count), who, filter, greatest: !!greatest })
      );
    },
  ),
  action(
    /^exile (?:all cards from )?(target player|target opponent|each player|each opponent)'s graveyard$/i,
    ([, player]) => [{ op: 'exileGraveyard', who: whoOf(player) }],
  ),
  action(/^exile all graveyards$/i, () => [{ op: 'exileGraveyard', who: 'each' }]),
];
