// Reads abilities that are always on, such as "Other Elves you control get +1/+1".
import type { Amount, Filter, Script } from '../types.ts';
import type { Ctx } from './amounts.ts';
import { numExpr } from './amounts.ts';
import { parseCost } from './costs.ts';
import { parseFilter } from './filters.ts';
import { N, NUMS, kwList, n1, toNum } from './words.ts';

export function parseStatic(line: string, script: Script): boolean {
  const text = line.replace(/\.$/, '');
  let match: RegExpMatchArray | null;
  const context: Ctx = { it: 'self', who: 'you', text, trigger: false };
  if (/^~ enters(?: the battlefield)? tapped$/i.test(text)) {
    script.enters.tapped = true;
    return true;
  }
  if (/^~ enters tapped unless you have two or more opponents$/i.test(text)) {
    script.enters.tapped = true;
    script.enters.unless = 'twoOpponents';
    return true;
  }
  if (
    (match = text.match(new RegExp(`^~ enters tapped unless you control (${N}) or (more|fewer) (.+)$`, 'i')))
  ) {
    const filter = parseFilter(match[3]);
    if (!filter) return false;
    filter.controller = 'you';
    const n = NUMS[match[1].toLowerCase()] ?? +match[1];
    script.enters.tapped = true;
    script.enters.unless = match[2] === 'more' ? { count: filter, min: n } : { count: filter, max: n };
    return true;
  }
  if ((match = text.match(/^~ enters tapped unless you control (?:an? )(.+)$/i))) {
    const filter = parseFilter(match[1].replace(/ or an? /g, ' or '));
    if (!filter) return false;
    filter.controller = 'you';
    script.enters.tapped = true;
    script.enters.unless = { count: filter, min: 1 };
    return true;
  }
  if (/^As ~ enters, you may pay (\d) life\. If you don't, it enters tapped$/i.test(text)) {
    script.enters.shock = 2;
    return true;
  }
  if (
    (match = text.match(
      new RegExp(
        `^~ enters with (${N}) (\\+1/\\+1|charge|loyalty|[a-z]+) counters? on it(?: for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    let amount: Amount | null = toNum(match[1]);
    if (match[3]) {
      const filter = parseFilter(match[3]);
      amount = filter && { kind: 'count', filter };
    }
    if (!amount) return false;
    script.enters.counters = { amount, kind: match[2].toLowerCase() };
    return true;
  }
  if ((match = text.match(/^This spell costs \{(\d+)\} less to cast for each (.+)$/i))) {
    const filter = parseFilter(match[2]);
    if (!filter) return false;
    script.statics.push({ kind: 'selfReduce', amount: +match[1], per: { kind: 'count', filter } });
    return true;
  }
  if ((match = text.match(/^(.+?) spells you cast (with .+?) cost \{(\d+)\} less to cast$/i))) {
    const filter = parseFilter(`${match[1]} ${match[2]}`);
    if (!filter) return false;
    script.statics.push({ kind: 'reduce', filter, amount: +match[3] });
    return true;
  }
  if ((match = text.match(/^(?:(.+?) )?spells you cast cost \{(\d+)\} less to cast$/i))) {
    const filter = match[1] ? parseFilter(match[1]) : {};
    if (!filter) return false;
    script.statics.push({ kind: 'reduce', filter, amount: +match[2] });
    return true;
  }
  if ((match = text.match(/^You may play (an|two) additional lands? on each of your turns$/i))) {
    script.statics.push({ kind: 'extraLand', amount: match[1] === 'two' ? 2 : 1 });
    return true;
  }
  if (/^You have no maximum hand size$/i.test(text)) {
    script.statics.push({ kind: 'noMaxHand' });
    return true;
  }
  if ((match = text.match(/^As an additional cost to cast this spell, (.+)$/i))) {
    const cost = parseCost(match[1].replace(/ or pay .*/, ''));
    if (!cost || / or pay /.test(match[1])) return false;
    script.additionalCost = cost;
    return true;
  }
  if (/^~ can't be blocked$/i.test(text)) {
    script.keywords.push('unblockable');
    return true;
  }
  if (/^~ can't block$/i.test(text)) {
    script.keywords.push('cantblock');
    return true;
  }
  if (/^~ can block only creatures with flying$/i.test(text)) {
    script.keywords.push('blockfly');
    return true;
  }
  if (/^(?:~|This spell) can't be countered$/i.test(text)) {
    script.keywords.push('uncounterable');
    return true;
  }
  if (/^~ (?:attacks each (?:combat|turn) if able)$/i.test(text)) {
    script.keywords.push('mustattack');
    return true;
  }
  if (/^~ doesn't untap during your untap step$/i.test(text)) {
    script.keywords.push('nountap');
    return true;
  }
  if (
    /^enchanted creature can't attack or block(?:, and its activated abilities can't be activated)?$/i.test(
      text,
    )
  ) {
    script.statics.push({
      kind: 'anthem',
      filter: 'attached',
      power: n1(0),
      toughness: n1(0),
      keywords: ['pacified'],
    });
    return true;
  }
  if ((match = text.match(/^~'s (power and toughness are each|power is|toughness is) equal to (.+)$/i))) {
    const amount = numExpr(match[2], context);
    if (!amount) return false;
    script.statics.push({
      kind: 'setPowerToughness',
      amount,
      power: !/^tough/i.test(match[1]),
      toughness: !/^power is/i.test(match[1]),
    });
    return true;
  }
  if (
    (match = text.match(
      /^(.+?) (?:gets?|get) ([+-])(\d+)\/([+-])(\d+)(?: for each (.+?))?(?: and (?:has|have) (.+))?$/i,
    )) ||
    (match = text.match(/^(.+?)()()()()() (?:has|have) (.+)$/i))
  ) {
    const who = match[1];
    const kw = match[7] ? kwList(match[7]) : [];
    if (!kw) return false;
    let f: Filter | 'attached' | 'self' | null = /^(equipped|enchanted) (creature|permanent|land)$/i.test(who)
      ? 'attached'
      : who === '~'
        ? 'self'
        : null;
    if (!f) {
      if (/^(target|each|you|it|all\b)/i.test(who) && !/^(each|all) /i.test(who)) return false;
      f = parseFilter(who.replace(/^(each|all) /i, ''));
      if (!f || !(f.types || f.subtypes || f.token !== undefined || f.commander)) return false;
    }
    let amount: Amount = n1(+(match[3] || 0)),
      t: Amount = n1(+(match[5] || 0));
    if (match[6]) {
      const filter = parseFilter(match[6]);
      if (!filter) return false;
      amount = { kind: 'count', filter, times: +match[3] };
      t = { kind: 'count', filter, times: +match[5] };
    }
    script.statics.push({
      kind: 'anthem',
      filter: f,
      power: amount,
      toughness: t,
      negative: [match[2] === '-', match[4] === '-'],
      keywords: kw,
    });
    return true;
  }
  return false;
}
