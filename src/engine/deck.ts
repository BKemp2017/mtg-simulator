// Deck list text -> entries, and the Commander deck-building rules.
import type { CardDef, RawCard } from './types.ts';
import { getDef } from './cards.ts';
import rules from '../data/rules.json' with { type: 'json' };

export interface Entry {
  count: number;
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
    const match = l.match(/^(?:(\d+)\s*x?\s+)?(.+)$/i);
    if (!match) {
      bad.push(raw);
      continue;
    }
    let name = match[2].trim();
    let set: string | undefined, num: string | undefined;
    const found = name.match(/\s*[([]([A-Za-z0-9]{2,6})[)\]]\s*#?([A-Za-z0-9★-]*)\s*$/);
    if (found) {
      set = found[1].toLowerCase();
      num = found[2] || undefined;
      name = name.slice(0, found.index).trim();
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
    const had = entries.find(
      (entry) => entry.name.toLowerCase() === name.toLowerCase() && !!entry.commander === cmd,
    );
    const n = match[1] ? +match[1] : 1;
    if (had) had.count += n;
    else entries.push({ count: n, name, set, num, commander: cmd || undefined });
  }
  return { entries, bad };
}

const BASIC = /Basic/;
const anyNumber = (definition: CardDef) =>
  BASIC.test(definition.faces[0].typeLine) ||
  /A deck can have any number of cards named/i.test(definition.faces[0].text);
export const canCommand = (definition: CardDef) => {
  const face = definition.faces[0];
  return (
    (/Legendary/.test(face.typeLine) &&
      (/Creature/.test(face.typeLine) ||
        (/Vehicle|Spacecraft/.test(face.typeLine) && face.power !== undefined))) ||
    /can be your commander/i.test(face.text)
  );
};
const pairs = (a: CardDef, b: CardDef) => {
  const P = /^(Partner|Friends forever|Choose a Background|Doctor's companion)/m;
  const ok = (definition: CardDef) =>
    P.test(definition.faces[0].text) || /Background|Time Lord Doctor/.test(definition.faces[0].typeLine);
  return ok(a) && ok(b);
};

export interface DeckRow {
  def: string;
  count: number;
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
  if (first && first.e.count === 1 && canCommand(get(first.card))) {
    const s = entries[1];
    if (s && canCommand(get(s.card)) && pairs(get(first.card), get(s.card)))
      return [first.card.id, s.card.id];
    return [first.card.id];
  }
  // Otherwise the legend whose colors cover the whole deck.
  const need = new Set(entries.flatMap((x) => x.card.color_identity ?? []));
  const c = entries.filter(
    (x) =>
      x.e.count === 1 &&
      canCommand(get(x.card)) &&
      [...need].every((q) => x.card.color_identity?.includes(q)),
  );
  return c.length ? [c[0].card.id] : [];
}
/** Brackets are a guide to deck strength. Combos and intent can't be read from a list, so this is the lowest that fits. */
export function bracketOf(deck: Deck): {
  n: number;
  name: string;
  changers: string[];
  fast: string[];
  land: string[];
  date: string;
} {
  const R = rules.commander;
  const cs = [...deck.commanders, ...deck.rows.map((r) => r.def)].map(getDef);
  const live = cs.some((definition) => definition.raw.game_changer !== undefined);
  const changers = cs
      .filter((definition) => (live ? definition.raw.game_changer : R.gameChangers.includes(definition.name)))
      .map((definition) => definition.name),
    fast = changers.filter((n) => R.fastMana.includes(n)),
    land = cs
      .filter((definition) => R.massLand.includes(definition.name))
      .map((definition) => definition.name);
  const b = land.length
    ? R.brackets[4]
    : !changers.length
      ? R.brackets[1]
      : R.brackets.find((x) => changers.length <= x.gc && fast.length <= x.fast)!;
  return { n: b.n, name: b.name, changers, fast, land, date: R.date };
}
export function checkDeck(deck: Deck): Issue[] {
  const out: Issue[] = [];
  const cmd = deck.commanders.map(getDef);
  const id = new Set(cmd.flatMap((definition) => definition.identity));
  const total = deck.commanders.length + deck.rows.reduce((a, r) => a + r.count, 0);
  if (!cmd.length)
    out.push({
      level: 'error',
      text: 'Pick a commander. It needs to be a legendary creature, or a card that says it can be your commander.',
    });
  for (const definition of cmd)
    if (!canCommand(definition) && !/Background/.test(definition.faces[0].typeLine))
      out.push({ level: 'error', text: `${definition.name} can't be a commander.` });
  if (cmd.length === 2 && !pairs(cmd[0], cmd[1]))
    out.push({ level: 'error', text: `${cmd[0].name} and ${cmd[1].name} can't be commanders together.` });
  if (total !== 100)
    out.push({
      level: 'warn',
      text: `You have ${total} cards. A Commander deck is exactly 100, counting the commander.`,
    });
  for (const r of deck.rows) {
    const definition = getDef(r.def);
    if (r.count > 1 && !anyNumber(definition))
      out.push({
        level: 'warn',
        text: `${r.count} copies of ${definition.name}. You can have only one of each card, except basic lands.`,
      });
    if (cmd.length) {
      const off = definition.identity.filter((x) => !id.has(x));
      if (off.length)
        out.push({
          level: 'warn',
          text: `${definition.name} is outside your commander's colors.${cmd.some((cardDef) => /rulebreaker/i.test(cardDef.faces[0].text)) ? " Your commander's rulebreaker ability may allow it." : ''}`,
        });
    }
  }
  for (const r of [...deck.rows.map((x) => x.def), ...deck.commanders]) {
    const definition = getDef(r);
    if (definition.raw.legalities?.commander === 'banned')
      out.push({ level: 'warn', text: `${definition.name} is banned in Commander.` });
    else if (definition.raw.legalities?.commander === 'not_legal')
      out.push({ level: 'warn', text: `${definition.name} isn't legal in Commander.` });
  }
  return out;
}
export const deckCards = (deck: Deck): string[] =>
  deck.rows.flatMap((r) => Array.from({ length: r.count }, () => r.def));
/** How much of the deck the engine runs by itself. */
export function automation(deck: Deck): {
  full: number;
  total: number;
  byHand: { name: string; text: string[] }[];
} {
  let full = 0,
    total = 0;
  const byHand: { name: string; text: string[] }[] = [];
  for (const id of [...deck.commanders, ...deck.rows.map((r) => r.def)]) {
    const definition = getDef(id);
    total++;
    const t = definition.faces.flatMap((face) => {
      const m: string[] = face.script.unread.map((x) => x.replace(/~/g, face.name));
      JSON.stringify(face.script, (k, v) => {
        if (v && v.op === 'manual') m.push(v.text.replace(/~/g, face.name));
        return v;
      });
      return m;
    });
    if (t.length) byHand.push({ name: definition.name, text: [...new Set(t)] });
    else full++;
  }
  return { full, total, byHand };
}
