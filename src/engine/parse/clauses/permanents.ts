// Clauses about things already on the battlefield: destroying, bouncing, counters, and "until end of turn".
import type { Amount, Effect } from '../../types.ts';
import { readAmount, readEach } from '../amounts.ts';
import { allOf, parseSelector, pluralFilter, remember } from '../targets.ts';
import { NUMBER, fixed, pattern, readKeywords, readNumber, singular } from '../words.ts';
import type { Clause, ClauseRule } from './rules.ts';
import { action, whole } from './rules.ts';

/** "target creature" and also "creatures you control". */
const readSubject = (text: string, { context }: Clause) =>
  remember(parseSelector(text, context) ?? allOf(pluralFilter(text)), context);

/** Until end of turn, with no change in size. */
const giveKeywords = (to: Extract<Effect, { op: 'pump' }>['to'], keywords: string[]): Effect[] => [
  { op: 'pump', power: fixed(0), toughness: fixed(0), keywords, to },
];

/** "+1/+1 for each Elf": multiplies a plain number by a count. */
function perThing(amount: Amount | null, things: string): Amount | null {
  if (amount?.kind !== 'number') return null;
  const each = readEach(things, amount.value);
  return amount.value ? each : each && amount;
}

export const permanentRules: ClauseRule[] = [
  // "It connives", "target creature you control connives", "you may have it connive"
  whole(
    /^(?:you may )?(?:have )?(.+?) connives?(?: (\d+|X))?(?:, where X is (.+))?$/i,
    ([, what, count, whereX], { asChoice, context }) => {
      const to = remember(parseSelector(what, context), context);
      const amount = whereX ? readAmount(whereX, context) : count ? readNumber(count) : fixed(1);
      if (!to || to.sel === 'all' || !amount) return null;
      return asChoice({ op: 'connive', amount, to });
    },
  ),
  action(/^gain control of (.+) until end of turn$/i, ([, what], { asChoice, context }) => {
    const to = remember(parseSelector(what, context), context);
    return to && asChoice({ op: 'steal', to, untilEndOfTurn: true });
  }),
  whole(
    /^(.+?) becomes? (?:an? )?([A-Z]\w+) in addition to (?:its|their) other types(?: and gains? ([a-z, ]+?))? until end of turn$/,
    ([, what, type, abilities], clause) => {
      const to = readSubject(what, clause);
      const keywords = abilities ? readKeywords(abilities) : [];
      if (!to || !keywords) return null;
      const size = { power: fixed(0), toughness: fixed(0) };
      return [{ op: 'pump', ...size, keywords, types: [singular(type)], to }];
    },
  ),
  action(/^(destroy|exile|tap|untap|gain control of) (.+)$/i, ([, verb, what], clause) => {
    if (clause.hasSubject && clause.who !== 'you') return null;
    const selector = parseSelector(what, clause.context);
    const steals = verb.toLowerCase() === 'gain control of';
    if (!selector || (steals && selector.sel !== 'target')) return null;
    remember(selector, clause.context);
    return clause.asChoice({ op: steals ? 'steal' : (verb.toLowerCase() as 'destroy'), to: selector });
  }),
  action(
    /^return (.+?) to (?:its owner's hand|their owners' hands|their owner's hand)$/i,
    ([, what], { asChoice, context }) => {
      const to = remember(parseSelector(what, context), context);
      return to && asChoice({ op: 'bounce', to });
    },
  ),
  action(/^put (target .+?) on (?:top|the bottom) of its owner's library$/i, ([, what], { context }) => {
    const to = remember(parseSelector(what, context), context);
    return to && [{ op: 'tuck', to }];
  }),
  action(
    pattern`^put (${NUMBER}) ([+-]\d\/[+-]\d|loyalty|charge|[a-z]+) counters? on (.+?)(?: for each (.+))?$`,
    ([, count, kind, what, forEach], { asChoice, context }) => {
      const to = remember(parseSelector(what, context), context);
      let amount: Amount | null = readNumber(count);
      if (forEach) amount = readEach(forEach);
      return to && amount && asChoice({ op: 'counters', amount, kind: kind.toLowerCase(), to });
    },
  ),
  whole(
    /^(.+?) (?:gets?|get) ([+-])(\d+|X)\/([+-])(\d+|X)(?: and (?:gains?|gain) ([a-z, ]+?))? until end of turn(?:, where X is (.+)| for each (.+))?$/i,
    (match, clause) => {
      const [, what, powerSign, power, toughnessSign, toughness, abilities, whereX, forEach] = match;
      const to = readSubject(what, clause);
      const keywords = abilities ? readKeywords(abilities) : [];
      let sizes: (Amount | null)[] = [readNumber(power), readNumber(toughness)];
      if (whereX) {
        const x = readAmount(whereX, clause.context);
        sizes = sizes.map((size) => (size?.kind === 'x' ? x : size));
      }
      if (forEach) sizes = sizes.map((size) => perThing(size, forEach));
      const [powerChange, toughnessChange] = sizes;
      if (!to || !keywords || !powerChange || !toughnessChange) return null;
      return [
        {
          op: 'pump',
          power: powerChange,
          toughness: toughnessChange,
          negative: [powerSign === '-', toughnessSign === '-'],
          keywords,
          to,
        },
      ];
    },
  ),
  whole(/^(.+?) (?:gains?|gain) ([a-z, ]+?) until end of turn$/i, ([, what, abilities], clause) => {
    const keywords = readKeywords(abilities);
    const to = keywords && readSubject(what, clause);
    return to && giveKeywords(to, keywords);
  }),
  action(/^goad (.+)$/i, ([, what], { asChoice, context }) => {
    const to = remember(parseSelector(what, context), context);
    return to && asChoice({ op: 'goad', to });
  }),
  whole(/^until your next turn, (.+?) can't block$/i, ([, what], clause) => {
    const to = readSubject(what, clause);
    return to && [{ op: 'noBlocks', to }];
  }),
  whole(/^(.+?) can't be blocked this turn$/i, ([, what], { context }) => {
    const to = remember(parseSelector(what, context), context);
    return to && giveKeywords(to, ['unblockable']);
  }),
  whole(
    /^(target .+?|up to one target .+?|it|that creature|~) can't block this turn$/i,
    ([, what], { context }) => {
      const to = remember(parseSelector(what, context), context);
      return to && giveKeywords(to, ['cantblock']);
    },
  ),
];
