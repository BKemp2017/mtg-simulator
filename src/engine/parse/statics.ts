// Reads abilities that are always on, such as "Other Elves you control get +1/+1".
import type { Amount, Filter, Script } from '../types.ts';
import type { Context } from './amounts.ts';
import { readAmount } from './amounts.ts';
import { parseCost } from './costs.ts';
import { parseFilter } from './filters.ts';
import { NUMBER, fixed, pattern, readKeywords, readNumber, toCount } from './words.ts';

/** Adds the ability to the script. Returns false if some word in it isn't understood. */
type StaticRule = [pattern: RegExp, add: (match: RegExpMatchArray, script: Script) => boolean | void];

const yours = (text: string): Filter | null => {
  const filter = parseFilter(text);
  if (filter) filter.controller = 'you';
  return filter;
};

/** Keywords that only exist inside this engine, for abilities that have no name of their own. */
const keywordRule = (sentence: RegExp, keyword: string): StaticRule => [
  sentence,
  (_, script) => void script.keywords.push(keyword),
];

const RULES: StaticRule[] = [
  // How it enters
  [/^~ enters(?: the battlefield)? tapped$/i, (_, { enters }) => void (enters.tapped = true)],
  [
    /^~ enters tapped unless you have two or more opponents$/i,
    (_, { enters }) => {
      enters.tapped = true;
      enters.unless = 'twoOpponents';
    },
  ],
  [
    pattern`^~ enters tapped unless you control (${NUMBER}) or (more|fewer) (.+)$`,
    ([, number, direction, what], { enters }) => {
      const count = yours(what);
      if (!count) return false;
      enters.tapped = true;
      enters.unless =
        direction === 'more' ? { count, min: toCount(number) } : { count, max: toCount(number) };
    },
  ],
  [
    /^~ enters tapped unless you control an? (.+)$/i,
    ([, what], { enters }) => {
      const count = yours(what.replace(/ or an? /g, ' or '));
      if (!count) return false;
      enters.tapped = true;
      enters.unless = { count, min: 1 };
    },
  ],
  [
    /^As ~ enters, you may reveal an? (.+?) card from your hand\. If you don't, (?:~|it) enters tapped$/i,
    ([, what], { enters }) => {
      const reveal = parseFilter(what);
      if (!reveal) return false;
      enters.tapped = true;
      enters.unless = { reveal };
    },
  ],
  [
    /^As ~ enters, you may pay (\d) life\. If you don't, it enters tapped$/i,
    ([, life], { enters }) => void (enters.shock = +life),
  ],
  [
    pattern`^~ enters with (${NUMBER}) (\+1/\+1|charge|loyalty|[a-z]+) counters? on it(?: for each (.+))?$`,
    ([, number, kind, forEach], { enters }) => {
      let amount: Amount | null = readNumber(number);
      if (forEach) {
        const filter = parseFilter(forEach);
        // The type is only chosen once it has entered, which is too late to count.
        amount = filter && !filter.chosenType ? { kind: 'count', filter } : null;
      }
      if (!amount) return false;
      enters.counters = { amount, kind: kind.toLowerCase() };
    },
  ],

  // What things cost
  [
    /^This spell costs \{(\d+)\} less to cast for each (.+)$/i,
    ([, less, what], { statics }) => {
      const filter = parseFilter(what);
      if (!filter) return false;
      statics.push({ kind: 'selfReduce', amount: +less, per: { kind: 'count', filter } });
    },
  ],
  [
    /^(.+?) spells you cast (with .+?) cost \{(\d+)\} less to cast$/i,
    ([, what, quality, less], { statics }) => {
      const filter = parseFilter(`${what} ${quality}`);
      if (!filter) return false;
      statics.push({ kind: 'reduce', filter, amount: +less });
    },
  ],
  [
    /^(?:(.+?) )?spells you cast cost \{(\d+)\} less to cast$/i,
    ([, what, less], { statics }) => {
      const filter = what ? parseFilter(what) : {};
      if (!filter) return false;
      statics.push({ kind: 'reduce', filter, amount: +less });
    },
  ],
  [
    /^As an additional cost to cast this spell, (.+)$/i,
    ([, text], script) => {
      if (/ or pay /.test(text)) return false; // a choice of costs is left to the player
      const cost = parseCost(text);
      if (!cost) return false;
      script.additionalCost = cost;
    },
  ],

  // Permissions and limits
  [
    /^You may play (an|two) additional lands? on each of your turns$/i,
    ([, count], { statics }) => void statics.push({ kind: 'extraLand', amount: toCount(count) }),
  ],
  [/^As ~ enters, choose a creature type$/i, (_, { enters }) => void (enters.chooseType = true)],
  [
    /^~ is the chosen type in addition to its other types$/i,
    (_, script) => {
      if (!script.enters.chooseType) return false;
      script.isChosenType = true;
    },
  ],
  [
    /^(?:(.+?) )?spells you cast (of the chosen creature type) cost \{(\d+)\} less to cast$/i,
    ([, what = '', chosen, less], { statics }) => {
      const filter = parseFilter(`${what} ${chosen}`);
      if (!filter) return false;
      statics.push({ kind: 'reduce', filter, amount: +less });
    },
  ],
  [/^Skip your draw step$/i, (_, { statics }) => void statics.push({ kind: 'skipDraw' })],
  [
    /^You may play lands from your graveyard$/i,
    (_, { statics }) => void statics.push({ kind: 'landsFromGraveyard' }),
  ],
  [
    /^Each nonland card in your graveyard has mayhem\. The mayhem cost is equal to its mana cost$/i,
    (_, { statics }) => void statics.push({ kind: 'mayhemForAll' }),
  ],
  [
    /^(?:(.+?) )?spells you cast from (your graveyard|exile) cost \{(\d+)\} less to cast$/i,
    ([, what, where, less], { statics }) => {
      const filter = what ? parseFilter(what) : {};
      if (!filter) return false;
      const from = where === 'exile' ? 'exile' : 'graveyard';
      statics.push({ kind: 'reduce', filter, amount: +less, from });
    },
  ],
  [
    pattern`^Your maximum hand size is (${NUMBER})$`,
    ([, cards], { statics }) => void statics.push({ kind: 'maxHand', cards: toCount(cards) }),
  ],
  [
    /^If a creature you control would connive, instead you draw a card, then that creature connives$/i,
    (_, { statics }) => void statics.push({ kind: 'drawBeforeConnive' }),
  ],
  [
    /^Creatures can't attack you unless their controller pays \{(\d+)\} for each creature they control that's attacking you$/i,
    ([, amount], { statics }) => void statics.push({ kind: 'attackTax', amount: +amount }),
  ],
  [
    /^You may have ~ enter(?: the battlefield)? as a copy of (?:an?|any) (.+?), except (?:his|her|its|their) name is ~$/i,
    ([, what], script) => entersAs(script, what, { keepsName: true }),
  ],
  [
    /^You may have ~ enter(?: the battlefield)? as a copy of (?:an?|any) ([^,]+)$/i,
    ([, what], script) => entersAs(script, what, {}),
  ],
  [
    /^You may have ~ enter(?: the battlefield)? as a copy of an? (.+?), except it enters with an additional \+1\/\+1 counter on it if it's a creature, it enters with an additional loyalty counter on it if it's a planeswalker, and it isn't legendary(?: if that permanent is legendary)?$/i,
    ([, what], script) => entersAs(script, what, { notLegendary: true, extraCounter: true }),
  ],
  [/^You have no maximum hand size$/i, (_, { statics }) => void statics.push({ kind: 'noMaxHand' })],
  keywordRule(/^~ can't be blocked$/i, 'unblockable'),
  keywordRule(/^~ can't block$/i, 'cantblock'),
  keywordRule(/^~ can block only creatures with flying$/i, 'blockfly'),
  keywordRule(/^(?:~|This spell) can't be countered$/i, 'uncounterable'),
  keywordRule(/^~ attacks each (?:combat|turn) if able$/i, 'mustattack'),
  keywordRule(/^~ doesn't untap during your untap step$/i, 'nountap'),
  [
    /^enchanted creature can't attack or block(?:, and its activated abilities can't be activated)?$/i,
    (_, { statics }) =>
      void statics.push({
        kind: 'anthem',
        filter: 'attached',
        power: fixed(0),
        toughness: fixed(0),
        keywords: ['pacified'],
      }),
  ],

  // Power, toughness and keywords
  [
    /^~'s (power and toughness are each|power is|toughness is) equal to (.+)$/i,
    ([text, which, number], { statics }) => {
      const context: Context = { it: 'self', who: 'you', text, trigger: false };
      const amount = readAmount(number, context);
      if (!amount) return false;
      statics.push({
        kind: 'setPowerToughness',
        amount,
        power: !/^tough/i.test(which),
        toughness: !/^power is/i.test(which),
      });
    },
  ],
  [
    /^(.+?) (?:gets?|get) ([+-])(\d+)\/([+-])(\d+)(?: for each (.+?))?(?: and (?:has|have) (.+))?$/i,
    ([, what, powerSign, power, toughnessSign, toughness, forEach, abilities], script) => {
      const keywords = abilities ? readKeywords(abilities) : [];
      const filter = whoBenefits(what);
      const thing = forEach ? parseFilter(forEach) : null;
      if (!keywords || !filter || (forEach && !thing)) return false;
      const size = (number: string): Amount =>
        thing ? { kind: 'count', filter: thing, times: +number } : fixed(+number);
      script.statics.push({
        kind: 'anthem',
        filter,
        power: size(power),
        toughness: size(toughness),
        negative: [powerSign === '-', toughnessSign === '-'],
        keywords,
      });
    },
  ],
  [
    /^(.+?) (?:has|have) (.+)$/i,
    ([, what, abilities], { statics }) => {
      const keywords = readKeywords(abilities);
      const filter = keywords && whoBenefits(what);
      if (!filter) return false;
      statics.push({
        kind: 'anthem',
        filter,
        power: fixed(0),
        toughness: fixed(0),
        negative: [false, false],
        keywords,
      });
    },
  ],
];

/** "A creature or planeswalker you control" */
function entersAs(script: Script, what: string, changes: Partial<NonNullable<Script['entersAs']>>): boolean {
  const filter = parseFilter(what.replace(/ on the battlefield$/i, ''));
  if (!filter) return false;
  script.entersAs = { filter, ...changes };
  return true;
}

/** Reads the start of "Other Elves you control get +1/+1". Null if it isn't a clear group of permanents. */
function whoBenefits(text: string): Filter | 'attached' | 'self' | null {
  if (/^(equipped|enchanted) (creature|permanent|land)$/i.test(text)) return 'attached';
  if (text === '~') return 'self';
  const all = text.match(/^(?:each|all) (.+)$/i);
  if (!all && /^(target|each|you|it|all\b)/i.test(text)) return null;
  const filter = parseFilter(all ? all[1] : text);
  const isClear =
    filter && (filter.types || filter.subtypes || filter.token !== undefined || filter.commander);
  return isClear ? filter : null;
}

/** Returns false if the line isn't an always-on ability, or has a part that isn't understood. */
export function parseStatic(line: string, script: Script): boolean {
  const text = line.replace(/\.$/, '');
  for (const [sentence, add] of RULES) {
    const match = text.match(sentence);
    if (match) return add(match, script) !== false;
  }
  return false;
}
