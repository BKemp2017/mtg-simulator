// Deck list text -> entries, and the Commander deck-building rules.
import type { CardDef, RawCard } from './types.ts';
import { getDef } from './cards.ts';
import rules from '../data/rules.json' with { type: 'json' };

export interface Entry {
  n: number;
  name: string;
  set?: string;
  num?: string;
  commander?: boolean;
}
export interface ParsedList {
  entries: Entry[];
  bad: string[];
}

/** Accepts TCGplayer Mass Entry, Moxfield, Archidekt and Arena style lines. */
export function parseList(text: string): ParsedList {
  const entries: Entry[] = [];
  const bad: string[] = [];
  let section = '';
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    let l = raw.trim();
    if (!l || l.startsWith('//') || l.startsWith('#')) continue;
    const head = l.match(
      /^\[?(commanders?|deck|main(?:board|deck)?|sideboard|maybeboard|companion|considering|tokens|about|name .*)\]?:?(?: \(\d+\))?$/i,
    );
    if (head) {
      section = head[1].toLowerCase();
      continue;
    }
    if (/^SB:/i.test(l) || /^(side|maybe|consid|tokens|about|name)/.test(section)) continue;
    const cmd = /\*CMDR\*|\[Commander[^\]]*\]/i.test(l) || section.startsWith('commander');
    l = l
      .replace(/\*(?:CMDR|F|E)\*/gi, '')
      .replace(/\[Commander[^\]]*\]/i, '')
      .replace(/\^[^^]*\^/g, '')
      .replace(/#.*$/, '')
      .trim();
    const m = l.match(/^(?:(\d+)\s*x?\s+)?(.+)$/i);
    if (!m) {
      bad.push(raw);
      continue;
    }
    let name = m[2].trim();
    let set: string | undefined, num: string | undefined;
    const p = name.match(/\s*[([]([A-Za-z0-9]{2,6})[)\]]\s*#?([A-Za-z0-9★-]*)\s*$/);
    if (p) {
      set = p[1].toLowerCase();
      num = p[2] || undefined;
      name = name.slice(0, p.index).trim();
    }
    name = name
      .replace(/\s*\((?:Extended Art|Borderless|Showcase|Foil|Retro Frame|\d+)\)/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/’/g, "'")
      .replace(/ ?\/\/? ?/, ' // ');
    if (!name || /^\d+$/.test(name)) {
      bad.push(raw);
      continue;
    }
    const had = entries.find((e) => e.name.toLowerCase() === name.toLowerCase() && !!e.commander === cmd);
    const n = m[1] ? +m[1] : 1;
    if (had) had.n += n;
    else entries.push({ n, name, set, num, commander: cmd || undefined });
  }
  return { entries, bad };
}

const BASIC = /Basic/;
const anyNumber = (d: CardDef) =>
  BASIC.test(d.faces[0].typeLine) || /A deck can have any number of cards named/i.test(d.faces[0].text);
export const canCommand = (d: CardDef) => {
  const f = d.faces[0];
  return (
    (/Legendary/.test(f.typeLine) &&
      (/Creature/.test(f.typeLine) || (/Vehicle|Spacecraft/.test(f.typeLine) && f.p !== undefined))) ||
    /can be your commander/i.test(f.text)
  );
};
const pairs = (a: CardDef, b: CardDef) => {
  const P = /^(Partner|Friends forever|Choose a Background|Doctor's companion)/m;
  const ok = (d: CardDef) =>
    P.test(d.faces[0].text) || /Background|Time Lord Doctor/.test(d.faces[0].typeLine);
  return ok(a) && ok(b);
};

export interface DeckRow {
  def: string;
  n: number;
}
export interface Deck {
  id: string;
  name: string;
  commanders: string[];
  rows: DeckRow[];
  text: string;
  missing: string[];
}
export interface Issue {
  level: 'error' | 'warn';
  text: string;
}
export function guessCommander(
  entries: { e: Entry; card: RawCard }[],
  get: (c: RawCard) => CardDef,
): string[] {
  const marked = entries.filter((x) => x.e.commander);
  if (marked.length) return marked.map((x) => x.card.id).slice(0, 2);
  const first = entries[0];
  if (first && first.e.n === 1 && canCommand(get(first.card))) {
    const s = entries[1];
    if (s && canCommand(get(s.card)) && pairs(get(first.card), get(s.card)))
      return [first.card.id, s.card.id];
    return [first.card.id];
  }
  // Otherwise the legend whose colors cover the whole deck.
  const need = new Set(entries.flatMap((x) => x.card.color_identity ?? []));
  const c = entries.filter(
    (x) =>
      x.e.n === 1 && canCommand(get(x.card)) && [...need].every((q) => x.card.color_identity?.includes(q)),
  );
  return c.length ? [c[0].card.id] : [];
}
/** Brackets are a guide to deck strength. Combos and intent can't be read from a list, so this is the lowest that fits. */
export function bracketOf(d: Deck): {
  n: number;
  name: string;
  changers: string[];
  fast: string[];
  land: string[];
  date: string;
} {
  const R = rules.commander;
  const cs = [...d.commanders, ...d.rows.map((r) => r.def)].map(getDef);
  const live = cs.some((c) => c.raw.game_changer !== undefined);
  const changers = cs
      .filter((c) => (live ? c.raw.game_changer : R.gameChangers.includes(c.name)))
      .map((c) => c.name),
    fast = changers.filter((n) => R.fastMana.includes(n)),
    land = cs.filter((c) => R.massLand.includes(c.name)).map((c) => c.name);
  const b = land.length
    ? R.brackets[4]
    : !changers.length
      ? R.brackets[1]
      : R.brackets.find((x) => changers.length <= x.gc && fast.length <= x.fast)!;
  return { n: b.n, name: b.name, changers, fast, land, date: R.date };
}
export function checkDeck(d: Deck): Issue[] {
  const out: Issue[] = [];
  const cmd = d.commanders.map(getDef);
  const id = new Set(cmd.flatMap((c) => c.identity));
  const total = d.commanders.length + d.rows.reduce((a, r) => a + r.n, 0);
  if (!cmd.length)
    out.push({
      level: 'error',
      text: 'Pick a commander. It needs to be a legendary creature, or a card that says it can be your commander.',
    });
  for (const c of cmd)
    if (!canCommand(c) && !/Background/.test(c.faces[0].typeLine))
      out.push({ level: 'error', text: `${c.name} can't be a commander.` });
  if (cmd.length === 2 && !pairs(cmd[0], cmd[1]))
    out.push({ level: 'error', text: `${cmd[0].name} and ${cmd[1].name} can't be commanders together.` });
  if (total !== 100)
    out.push({
      level: 'warn',
      text: `You have ${total} cards. A Commander deck is exactly 100, counting the commander.`,
    });
  for (const r of d.rows) {
    const c = getDef(r.def);
    if (r.n > 1 && !anyNumber(c))
      out.push({
        level: 'warn',
        text: `${r.n} copies of ${c.name}. You can have only one of each card, except basic lands.`,
      });
    if (cmd.length) {
      const off = c.identity.filter((x) => !id.has(x));
      if (off.length)
        out.push({
          level: 'warn',
          text: `${c.name} is outside your commander's colors.${cmd.some((q) => /rulebreaker/i.test(q.faces[0].text)) ? " Your commander's rulebreaker ability may allow it." : ''}`,
        });
    }
  }
  for (const r of [...d.rows.map((x) => x.def), ...d.commanders]) {
    const c = getDef(r);
    if (c.raw.legalities?.commander === 'banned')
      out.push({ level: 'warn', text: `${c.name} is banned in Commander.` });
    else if (c.raw.legalities?.commander === 'not_legal')
      out.push({ level: 'warn', text: `${c.name} isn't legal in Commander.` });
  }
  return out;
}
export const deckCards = (d: Deck): string[] =>
  d.rows.flatMap((r) => Array.from({ length: r.n }, () => r.def));
/** How much of the deck the engine runs by itself. */
export function automation(d: Deck): {
  full: number;
  total: number;
  byHand: { name: string; text: string[] }[];
} {
  let full = 0,
    total = 0;
  const byHand: { name: string; text: string[] }[] = [];
  for (const id of [...d.commanders, ...d.rows.map((r) => r.def)]) {
    const c = getDef(id);
    total++;
    const t = c.faces.flatMap((f) => {
      const m: string[] = f.script.unread.map((x) => x.replace(/~/g, f.name));
      JSON.stringify(f.script, (k, v) => {
        if (v && v.op === 'manual') m.push(v.text.replace(/~/g, f.name));
        return v;
      });
      return m;
    });
    if (t.length) byHand.push({ name: c.name, text: [...new Set(t)] });
    else full++;
  }
  return { full, total, byHand };
}
