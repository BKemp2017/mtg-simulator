// Reads "whenever", "when" and "at the beginning of" abilities.
import type { Effect, Reference, Trigger, TriggerOn } from '../types.ts';
import { parseEffects } from './effects.ts';
import { parseFilter } from './filters.ts';
import { N, NUMS, cap } from './words.ts';

const PHASES: [RegExp, TriggerOn, 'you' | 'opponent' | 'any'][] = [
  [/^the beginning of your upkeep/i, 'upkeep', 'you'],
  [/^the beginning of each (?:player's )?upkeep/i, 'upkeep', 'any'],
  [/^the beginning of each opponent's upkeep/i, 'upkeep', 'opponent'],
  [/^the beginning of your draw step/i, 'draw', 'you'],
  [/^the beginning of combat on your turn/i, 'combat', 'you'],
  [/^the beginning of each combat/i, 'combat', 'any'],
  [/^the beginning of your (?:precombat |first )?main phase/i, 'main', 'you'],
  [/^the beginning of (?:your end step)/i, 'end', 'you'],
  [/^the beginning of (?:the|each) end step/i, 'end', 'any'],
  [/^the beginning of each opponent's end step/i, 'end', 'opponent'],
];

export function parseTrigger(line: string): Trigger | null {
  const match = line.match(/^(When|Whenever|At) (.+)$/s);
  if (!match) return null;
  const rest = match[2];
  let on: TriggerOn | null = null;
  let subj: Trigger['subject'];
  let turn: Trigger['turn'];
  let selfToo = false;
  let combatOnly = false;
  let used = '';
  let item: Reference = 'self';
  const batch = /^one or more/i.test(rest);
  let found: RegExpMatchArray | null;
  const F = (text: string) =>
    parseFilter(text.replace(/^(an?|one or more|another) /i, (q) => (/another/i.test(q) ? 'another ' : '')));
  for (const [re, p, t] of PHASES)
    if ((found = rest.match(re))) {
      on = p;
      turn = t;
      used = found[0];
      break;
    }
  const T = (re: RegExp, f: (x: RegExpMatchArray) => boolean | void) => {
    if (on) return;
    const q = rest.match(re);
    if (q && f(q) !== false) used = q[0];
    else if (q) on = null;
  };
  const extra: TriggerOn[] = [];
  T(/^~ enters(?: the battlefield)? or attacks/i, () => {
    on = 'enters';
    subj = 'self';
    extra.push('attacks');
  });
  T(/^~ enters(?: the battlefield)? or dies/i, () => {
    on = 'enters';
    subj = 'self';
    extra.push('dies');
  });
  T(/^~ enters(?: the battlefield)?(?=,)/i, () => {
    on = 'enters';
    subj = 'self';
  });
  T(/^~ (?:dies|is put into a graveyard from the battlefield)(?=,)/i, () => {
    on = 'dies';
    subj = 'self';
  });
  T(/^~ attacks(?: a player| an opponent)?(?=,)/i, () => {
    on = 'attacks';
    subj = 'self';
  });
  T(/^~ blocks(?=,)/i, () => {
    on = 'blocks';
    subj = 'self';
  });
  T(/^~ deals (combat )?damage to (?:a player|an opponent)(?=,)/i, (q) => {
    on = 'damagesPlayer';
    subj = 'self';
    combatOnly = !!q[1];
  });
  T(/^(?:equipped|enchanted) creature (attacks|dies|deals combat damage to a player)(?=,)/i, (q) => {
    on = q[1] === 'attacks' ? 'attacks' : q[1] === 'dies' ? 'dies' : 'damagesPlayer';
    subj = 'attached';
    item = 'cause';
  });
  T(/^~ or (another [^,]+?) (enters|dies|attacks)(?: under your control)?(?=,)/i, (q) => {
    const filter = F(q[1]);
    if (!filter) return false;
    delete filter.other;
    subj = filter;
    selfToo = true;
    on = q[2] === 'enters' ? 'enters' : q[2] === 'dies' ? 'dies' : 'attacks';
    item = 'cause';
  });
  T(
    /^((?:an?|another|one or more) [^,]+?) (?:enters?)(?: the battlefield)?( under your control)?(?=,)/i,
    (q) => {
      const filter = F(q[1]);
      if (!filter) return false;
      if (q[2]) filter.controller = 'you';
      subj = filter;
      on = 'enters';
      item = 'cause';
    },
  );
  T(/^((?:an?|another|one or more) (?:[^,]+?)) (dies|die)(?=,)/i, (q) => {
    const filter = F(q[1]);
    if (!filter) return false;
    subj = filter;
    on = 'dies';
    item = 'cause';
  });
  T(/^((?:an?|another|one or more) [^,]+?) (?:attacks?)(?=,)/i, (q) => {
    const filter = F(q[1]);
    if (!filter) return false;
    subj = filter;
    on = 'attacks';
    item = 'cause';
  });
  T(/^(an? [^,]+?) deals combat damage to (?:a player|an opponent|one of your opponents)(?=,)/i, (q) => {
    const filter = F(q[1]);
    if (!filter) return false;
    subj = filter;
    on = 'damagesPlayer';
    combatOnly = true;
    item = 'cause';
  });
  T(/^you attack(?: with one or more creatures)?(?=,)/i, () => {
    on = 'youAttack';
  });
  T(/^(you|an opponent|a player) casts? (an?|another) (.*?)spell(?=,)/i, (q) => {
    const filter = q[3].trim() ? F(q[3]) : {};
    if (!filter) return false;
    on = 'cast';
    subj = filter;
    turn = /you/i.test(q[1]) ? 'you' : /opp/i.test(q[1]) ? 'opponent' : 'any';
    item = 'cause';
  });
  T(/^you gain life(?=,)/i, () => {
    on = 'gainLife';
    turn = 'you';
  });
  T(/^(you|an opponent) draws? a card(?=,)/i, (q) => {
    on = 'draws';
    turn = /you/i.test(q[1]) ? 'you' : 'opponent';
  });
  T(/^(you|an opponent) discards? a card(?=,)/i, (q) => {
    on = 'discards';
    turn = /you/i.test(q[1]) ? 'you' : 'opponent';
  });
  T(/^you sacrifice (an?|another) ([^,]+?)(?=,)/i, (q) => {
    const filter = F(q[1] + ' ' + q[2]);
    if (!filter) return false;
    subj = filter;
    on = 'sacrificed';
  });
  if (!on || !used) return null;
  let body = rest.slice(used.length).replace(/^,\s*/, '');
  let cond: Trigger['condition'];
  const inner =
    body.match(new RegExp(`^if you control (${N}) or more ([^,]+), `, 'i')) ??
    body.match(/^if you control (an?) ([^,]+), /i);
  if (inner) {
    const filter = parseFilter(inner[2]);
    if (!filter) return null;
    filter.controller = 'you';
    cond = { count: filter, min: NUMS[inner[1].toLowerCase()] ?? +inner[1] };
    body = body.slice(inner[0].length);
  }
  const oc = body.match(/^(if [^,]+), /i);
  const { effects, ready } = oc
    ? { effects: [{ op: 'manual', text: line }] as Effect[], ready: false }
    : parseEffects(cap(body), true, item);
  const trigger: Trigger = {
    on,
    text: line,
    effects,
    subject: subj,
    orSelf: selfToo,
    turn,
    condition: cond,
    combatOnly,
    ready,
    batch,
  };
  (trigger as Trigger & { extra?: TriggerOn[] }).extra = extra;
  return trigger;
}
