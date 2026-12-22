// Reads Oracle text and turns the common patterns into effects the engine can run.
// Rule of thumb: if a phrase isn't fully understood it becomes a `manual` step that shows the
// player the exact words, rather than a guess.
import type {
  Activated,
  Cost,
  Effect,
  Filter,
  ManaAbility,
  Num,
  Ref,
  Script,
  Sel,
  Static,
  TargetSpec,
  Trigger,
  TriggerOn,
  Who,
} from './types.ts';

const NUMS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  twenty: 20,
};
const N = '(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|twenty|\\d+|x)';
const n1 = (v: number): Num => ({ k: 'n', v });
export const toNum = (s: string): Num =>
  s.toLowerCase() === 'x' ? { k: 'x' } : n1(NUMS[s.toLowerCase()] ?? parseInt(s, 10));

export const KEYWORDS = [
  'flying',
  'first strike',
  'double strike',
  'deathtouch',
  'lifelink',
  'vigilance',
  'haste',
  'trample',
  'reach',
  'menace',
  'defender',
  'hexproof',
  'shroud',
  'indestructible',
  'flash',
  'fear',
  'intimidate',
  'prowess',
  'dethrone',
  'infect',
  'wither',
  'plainswalk',
  'islandwalk',
  'swampwalk',
  'mountainwalk',
  'forestwalk',
];
const TYPES = ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle', 'instant', 'sorcery'];
const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

const IRREGULAR: Record<string, string> = {
  Elves: 'Elf',
  Dwarves: 'Dwarf',
  Wolves: 'Wolf',
  Werewolves: 'Werewolf',
  Plains: 'Plains',
  Allies: 'Ally',
  Faeries: 'Faerie',
  Zombies: 'Zombie',
  Harpies: 'Harpy',
  Mercenaries: 'Mercenary',
  Oxen: 'Ox',
  Mice: 'Mouse',
  Thieves: 'Thief',
  Pegasus: 'Pegasus',
  Cyclops: 'Cyclops',
  Octopus: 'Octopus',
  Fungus: 'Fungus',
  Homunculus: 'Homunculus',
};
const ENDS_IN_S =
  /^(?:Astartes|Aurochs|Custodes|Cyclops|Fungus|Homunculus|Nautilus|Octopus|Pegasus|Platypus|Thalakos|Walrus|Plains|Urzas?|Locus)$/;
const singular = (w: string) =>
  IRREGULAR[w] ??
  (ENDS_IN_S.test(w) ? w : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** "nonblack creature with power 3 or less you control" -> Filter, or null if any word is unknown. */
export function parseFilter(src: string): Filter | null {
  const f: Filter = {};
  let s = src
    .trim()
    .replace(/\bcards?\b/gi, ' ')
    .replace(/\bpermanents?\b/gi, ' permanent ')
    .replace(/\btokens?\b/gi, ' token ');
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const m = s.match(re);
    if (m) {
      fn(m);
      s = s.replace(re, ' ');
    }
  };
  take(/,? ?\b(?:that )?you (?:don't|do not) control\b/i, () => (f.ctrl = 'notyou'));
  take(
    /\b(?:an opponent controls|your opponents control|each opponent controls|opponents control|controlled by an opponent)\b/i,
    () => (f.ctrl = 'opp'),
  );
  take(/\b(?:that )?you control\b/i, () => (f.ctrl = 'you'));
  take(/\bon the battlefield\b/i, () => {});
  take(/\bwith (?:mana value|converted mana cost) (\d+) or less\b/i, (m) => (f.maxMv = +m[1]));
  take(/\bwith (?:mana value|converted mana cost) (\d+) or greater\b/i, (m) => (f.minMv = +m[1]));
  take(/\bwith mana value (\d+)\b/i, (m) => (f.minMv = f.maxMv = +m[1]));
  take(/\bwith power (\d+) or less\b/i, (m) => (f.maxPow = +m[1]));
  take(/\bwith power (\d+) or greater\b/i, (m) => (f.minPow = +m[1]));
  take(/\bwith toughness (\d+) or less\b/i, (m) => (f.maxTou = +m[1]));
  take(new RegExp(`\\bwith (${KEYWORDS.join('|')})\\b`, 'i'), (m) => (f.kw = m[1].toLowerCase()));
  take(new RegExp(`\\bwithout (${KEYWORDS.join('|')})\\b`, 'i'), (m) => (f.notKw = m[1].toLowerCase()));
  take(/\b(?:another|other)\b/i, () => (f.other = true));
  // "artifact creature" means both; "artifact or creature" means either. Mixed type/subtype unions aren't modelled.
  const T = '(?:creature|artifact|enchantment|land|planeswalker|instant|sorcery)s?';
  if (
    new RegExp(`\\b${T},? (?:or|and|and/or) (?:an? )?[A-Z]`).test(s) ||
    new RegExp(`\\b[A-Z][a-z]+,? (?:or|and|and/or) (?:an? )?${T}\\b`).test(s)
  )
    return null;
  if (!/\b(or|and|and\/or)\b|,/.test(s)) f.allTypes = true;
  const push = (
    k: 'types' | 'notTypes' | 'subs' | 'notSubs' | 'supers' | 'notSupers' | 'colors' | 'notColors',
    v: string,
  ) => (f[k] ??= []).push(v);
  for (const raw of s.split(/[\s,]+/).filter(Boolean)) {
    if (/^(or|and|and\/or|a|an|the)$/i.test(raw)) continue;
    const w = raw.toLowerCase();
    if (w === 'permanent') continue;
    if (w === 'token') {
      f.token = true;
      continue;
    }
    if (w === 'nontoken') {
      f.token = false;
      continue;
    }
    if (w === 'tapped') {
      f.tapped = true;
      continue;
    }
    if (w === 'untapped') {
      f.untapped = true;
      continue;
    }
    if (w === 'attacking') {
      f.attacking = true;
      continue;
    }
    if (w === 'blocking') {
      f.blocking = true;
      continue;
    }
    if (w === 'commander' || w === 'commanders') {
      f.commander = true;
      continue;
    }
    if (w === 'colorless') {
      f.colorless = true;
      continue;
    }
    const ty = w === 'sorceries' ? 'sorcery' : w.replace(/s$/, '');
    if (TYPES.includes(ty)) {
      push('types', cap(ty));
      continue;
    }
    if (['legendary', 'basic', 'snow'].includes(w)) {
      push('supers', cap(w));
      continue;
    }
    if (COLOR[w]) {
      push('colors', COLOR[w]);
      continue;
    }
    const non = raw.match(/^non-?(.+)$/i);
    if (non) {
      const x = non[1].toLowerCase();
      if (TYPES.includes(x)) push('notTypes', cap(x));
      else if (COLOR[x]) push('notColors', COLOR[x]);
      else if (['legendary', 'basic', 'snow'].includes(x)) push('notSupers', cap(x));
      else if (/^[A-Z]/.test(non[1])) push('notSubs', singular(non[1]));
      else return null;
      continue;
    }
    if (/^[A-Z][A-Za-z'-]+$/.test(raw)) {
      push('subs', singular(raw));
      continue;
    }
    return null;
  }
  if (!f.types || f.types.length < 2) delete f.allTypes;
  return f;
}

interface Ctx {
  it: Ref;
  who: Who;
  text: string;
  trigger: boolean;
  /** something new was made or chosen, so "it" no longer means what we were tracking */ lost?: boolean;
}

function kwList(s: string): string[] | null {
  const out: string[] = [];
  for (const p of s
    .toLowerCase()
    .split(/,? and |, /)
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (KEYWORDS.includes(p)) out.push(p);
    else if (/^protection from (white|blue|black|red|green)$/.test(p)) out.push('pro' + COLOR[p.slice(16)]);
    else return null;
  }
  return out.length ? out : null;
}

function parseTarget(src: string): TargetSpec | null {
  let min = 1,
    max = 1,
    s = src.trim(),
    m: RegExpMatchArray | null;
  if ((m = s.match(new RegExp(`^(?:each of )?up to (${N}) (?:other )?(?:target )?(.*)$`, 'i')))) {
    min = 0;
    max = NUMS[m[1].toLowerCase()] ?? +m[1];
    s = m[2].startsWith('targets') ? 'any target' : 'target ' + m[2];
  } else if ((m = s.match(new RegExp(`^(two|three|four) target (.*)$`, 'i')))) {
    min = max = NUMS[m[1].toLowerCase()];
    s = 'target ' + m[2];
  }
  s = s.replace(/^another target /i, 'target other ').replace(/^any other target$/i, 'any target');
  if (/^any targets?$/i.test(s))
    return { f: { types: ['Creature', 'Planeswalker'] }, players: 'any', min, max };
  if (!/^target /i.test(s)) return null;
  s = s.slice(7);
  if (/^players?$/i.test(s)) return { players: 'any', min, max };
  if (/^opponents?$/i.test(s)) return { players: 'opp', min, max };
  if (/^player or planeswalker$/i.test(s))
    return { players: 'any', f: { types: ['Planeswalker'] }, min, max };
  if (/^opponent or planeswalker$/i.test(s))
    return { players: 'opp', f: { types: ['Planeswalker'] }, min, max };
  if (/^creature or player$/i.test(s)) return { players: 'any', f: { types: ['Creature'] }, min, max };
  if (/graveyard|spell|ability|\bcards?\b/.test(s)) return null;
  const f = parseFilter(s);
  return f && { f, min, max };
}

function parseSel(src: string, c: Ctx): Sel | null {
  const s = src.trim();
  if (/^(~|itself)$/i.test(s)) return { sel: 'ref', r: 'self' };
  if (
    /^(it|that creature|that permanent|that artifact|that token|them|they|those creatures|that land|this token)$/i.test(
      s,
    )
  )
    return { sel: 'ref', r: c.it };
  if (/^(equipped|enchanted) (creature|permanent|land|artifact)$/i.test(s))
    return { sel: 'ref', r: 'attached' };
  const t = parseTarget(s);
  if (t) return { sel: 'target', t };
  const m = s.match(/^(?:all|each) (.+)$/i);
  if (m) {
    const f = parseFilter(m[1]);
    return f && { sel: 'all', f };
  }
  return null;
}
const plural = (s: string) => {
  const f = /^(other )?[a-zA-Z' -]+s\b.*(you control|opponents? controls?)?$/.test(s) ? parseFilter(s) : null;
  return f;
};

function numExpr(s: string, c: Ctx): Num | null {
  s = s.trim();
  let m: RegExpMatchArray | null;
  if (new RegExp(`^${N}$`, 'i').test(s)) return toNum(s);
  if (
    (m = s.match(
      /^(?:its|~'s|that creature's|that permanent's|the creature's|that card's|this creature's) (power|toughness|mana value)$/i,
    ))
  )
    return {
      k: 'stat',
      s: m[1].toLowerCase() === 'mana value' ? 'mv' : (m[1].toLowerCase() as 'power'),
      of: /~|this/.test(s) ? 'self' : c.it,
    };
  if ((m = s.match(/^(?:the number of|the total number of) cards in your (hand|graveyard)$/i)))
    return { k: 'count', f: {}, zone: m[1] as 'hand' };
  if ((m = s.match(/^the number of (.+?) cards in your graveyard$/i))) {
    const f = parseFilter(m[1]);
    return f && { k: 'count', f, zone: 'graveyard' };
  }
  if (/^the number of opponents you have$/i.test(s)) return { k: 'opps' };
  if ((m = s.match(/^the number of (.+)$/i))) {
    const f = parseFilter(m[1]);
    return f && { k: 'count', f };
  }
  if ((m = s.match(/^twice the number of (.+)$/i))) {
    const f = parseFilter(m[1]);
    return f && { k: 'count', f, mul: 2 };
  }
  return null;
}

const SUBJ =
  /^(you|target player|target opponent|each opponent|each player|each other player|that player|its controller|that creature's controller|that permanent's controller|they|their controller|defending player) (?:may )?(?=\w)/i;
const whoOf = (s: string): Who => {
  s = s.toLowerCase();
  if (s === 'you') return 'you';
  if (s === 'target player') return 'target';
  if (s === 'target opponent') return 'targetOpp';
  if (s === 'each opponent' || s === 'each other player') return 'eachOpp';
  if (s === 'each player') return 'each';
  if (/controller/.test(s)) return 'controller';
  return 'that';
};

const NOOP =
  /^(it can't be regenerated|they can't be regenerated|shuffle|then shuffle|that player shuffles|shuffle your library|activate only as a sorcery|this ability triggers only once each turn_)$/i;

function clauseOf(src: string, c: Ctx): Effect[] | null {
  let s = src
    .trim()
    .replace(/\.$/, '')
    .replace(/^then /i, '');
  let m: RegExpMatchArray | null;
  if (!s) return [];
  if (NOOP.test(s)) return [];
  const setIt = (sel: Sel | null) => {
    if (sel?.sel === 'target') c.it = 'target';
    return sel;
  };

  // Player-subject clauses
  const subj = s.match(SUBJ);
  let who = c.who;
  let body = s;
  if (subj) {
    who = whoOf(subj[1]);
    body = s.slice(subj[0].length);
    c.who = who;
  }
  const opt = subj && /may $/i.test(subj[0]);
  const wrap = (e: Effect): Effect[] => (opt && who === 'you' ? [{ op: 'may', effects: [e], text: s }] : [e]);
  const v = body.replace(
    /^(draw|discard|lose|gain|mill|sacrifice|create|put|search|scrie|surveil|exile|return|get)s\b/i,
    '$1',
  );
  if ((m = v.match(/^get ((?:\{E\})+)$/)))
    return wrap({ op: 'pcounter', kind: 'energy', n: n1(m[1].length / 3), who });
  if ((m = v.match(new RegExp(`^get (${N}) (poison|experience|rad|energy) counters?$`, 'i'))))
    return wrap({ op: 'pcounter', kind: m[2].toLowerCase(), n: toNum(m[1]), who });

  if ((m = v.match(new RegExp(`^draw (${N}) (?:additional )?cards?$`, 'i'))))
    return wrap({ op: 'draw', n: toNum(m[1]), who });
  if ((m = v.match(/^draw a card for each (.+)$/i))) {
    if (/^card discarded this way$/i.test(m[1])) return wrap({ op: 'draw', n: { k: 'prev' }, who });
    const f = parseFilter(m[1]);
    if (f) return wrap({ op: 'draw', n: { k: 'count', f }, who });
  }
  if ((m = v.match(/^draw cards equal to (.+)$/i))) {
    const n = numExpr(m[1], c);
    if (n) return wrap({ op: 'draw', n, who });
  }
  if ((m = v.match(new RegExp(`^mill (${N}) cards?$`, 'i'))))
    return wrap({ op: 'mill', n: toNum(m[1]), who });
  if ((m = v.match(new RegExp(`^(scry|surveil) (${N})$`, 'i'))))
    return [{ op: m[1].toLowerCase() as 'scry', n: toNum(m[2]), who: 'you' }];
  if ((m = v.match(new RegExp(`^(gain|lose) (${N}) life(?: for each (.+))?$`, 'i')))) {
    const op = m[1].toLowerCase() as 'gain';
    if (!m[3]) return wrap({ op, n: toNum(m[2]), who });
    const f = parseFilter(m[3]);
    if ((f && NUMS[m[2].toLowerCase()] !== undefined) || (f && /^\d+$/.test(m[2])))
      return wrap({ op, n: { k: 'count', f, mul: NUMS[m[2].toLowerCase()] ?? +m[2] }, who });
  }
  if ((m = v.match(/^(gain|lose) life equal to (.+)$/i))) {
    const n = numExpr(m[2], c);
    if (n) return wrap({ op: m[1].toLowerCase() as 'gain', n, who });
  }
  if ((m = v.match(new RegExp(`^discard (${N}) cards?( at random)?$`, 'i'))))
    return wrap({ op: 'discard', n: toNum(m[1]), who, random: !!m[2] });
  if (/^discard (?:their|your) hand$/i.test(v)) return wrap({ op: 'discard', n: n1(99), who, hand: true });
  if (/^sacrifice (it|~)$/i.test(v) && who === 'you')
    return wrap({ op: 'sacIt', to: { sel: 'ref', r: /~/.test(v) ? 'self' : c.it } });
  if (
    (m = v.match(
      new RegExp(
        `^sacrifice (${N}) (.+?)(?: of (?:their|his or her|your) choice)?( with the greatest power among creatures (?:they control|that player controls|he or she controls))?$`,
        'i',
      ),
    ))
  ) {
    const f = parseFilter(m[2]);
    if (f) return wrap({ op: 'sacrifice', n: toNum(m[1]), who, f, greatest: !!m[3] });
  }
  if (
    (m = v.match(
      /^exile (?:all cards from )?(target player|target opponent|each player|each opponent)'s graveyard$/i,
    ))
  )
    return [{ op: 'exileGy', who: whoOf(m[1]) }];
  if (/^exile all graveyards$/i.test(v)) return [{ op: 'exileGy', who: 'each' }];
  if (
    (m = v.match(
      new RegExp(
        `^search (?:your|their) library for (?:up to )?(${N}) (.*?)(?:, reveal (?:it|them|that card|those cards),?)?(?:,| and) (?:and )?(?:put (?:it|them|that card|those cards) )(onto the battlefield|into your hand|into their hand|into your graveyard|on top of your library)( tapped)?$`,
        'i',
      ),
    ))
  ) {
    const f = m[2].trim() === 'card' || m[2].trim() === 'cards' ? {} : parseFilter(m[2]);
    if (f && (f.subs || f.types || f.supers || !m[2].replace(/cards?/, '').trim()))
      return wrap({
        op: 'search',
        f,
        n: NUMS[m[1].toLowerCase()] ?? +m[1],
        dest: /battlefield/.test(m[3])
          ? 'battlefield'
          : /hand/.test(m[3])
            ? 'hand'
            : /top/.test(m[3])
              ? 'top'
              : 'graveyard',
        tapped: !!m[4],
        who,
      });
  }
  if (
    (m = s.match(
      /^(?:you may )?search your library for (an?) (.*?)(?:, reveal it)?, then shuffle and put (?:it|that card) on top$/i,
    ))
  ) {
    const f = parseFilter(m[2]);
    if (f) return [{ op: 'search', f, n: 1, dest: 'top', who: 'you' }];
  }
  if (
    (m = v.match(
      /^put an? (.+?) card from your hand onto the battlefield( tapped)?( and attacking(?: that (?:opponent|player))?)?$/i,
    ))
  ) {
    const f = parseFilter(m[1]);
    if (f) return [{ op: 'fromHand', f, tapped: !!m[2], attacking: !!m[3] }];
  }
  if (
    /^search your library for up to two basic land cards, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand$/i.test(
      v,
    )
  ) {
    const f: Filter = { supers: ['Basic'], types: ['Land'] };
    return [
      { op: 'search', f, n: 1, dest: 'battlefield', tapped: true, who: 'you' },
      { op: 'search', f, n: 1, dest: 'hand', who: 'you' },
    ];
  }
  // Graveyard recursion
  if (
    (m = v.match(
      new RegExp(
        `^return (?:(up to) (${N}) )?target (.+?) cards? from your graveyard to (your hand|the battlefield|the top of your library)( tapped)?(?: under your control)?$`,
        'i',
      ),
    )) ||
    (m = v.match(
      /^put ()()target (.+?) card from (?:a|your|any) graveyard onto (the battlefield)( tapped)?(?: under your control)?$/i,
    ))
  ) {
    const f = m[3] === 'permanent' ? { notTypes: ['Instant', 'Sorcery'] } : parseFilter(m[3]);
    const max = m[2] ? (NUMS[m[2].toLowerCase()] ?? +m[2]) : 1;
    if (f) {
      c.it = 'target';
      return wrap({
        op: 'recur',
        t: {
          gy: { f, whose: / a graveyard| any graveyard/.test(v) ? 'any' : 'you' },
          min: m[1] ? 0 : 1,
          max,
        },
        dest: /hand/.test(m[4]) ? 'hand' : /top/.test(m[4]) ? 'top' : 'battlefield',
        tapped: !!m[5],
      });
    }
  }
  if (/^return target card from your graveyard to your hand$/i.test(v))
    return wrap({ op: 'recur', t: { gy: { f: {}, whose: 'you' }, min: 1, max: 1 }, dest: 'hand' });

  // Tokens
  if (
    (m = v.match(
      new RegExp(
        `^create (${N}) (tapped )?(Treasure|Food|Clue|Blood|Map|Gold|Powerstone|Junk) tokens?$`,
        'i',
      ),
    ))
  ) {
    const name = cap(m[3].toLowerCase());
    return wrap({
      op: 'token',
      n: toNum(m[1]),
      tok: { name, colors: [], types: ['Artifact'], subs: [name], kw: [], text: TOKEN_TEXT[name] },
      tapped: !!m[2] || name === 'Powerstone',
      who,
    });
  }
  if (/^investigate$/i.test(v))
    return [
      {
        op: 'token',
        n: n1(1),
        tok: { name: 'Clue', colors: [], types: ['Artifact'], subs: ['Clue'], kw: [], text: TOKEN_TEXT.Clue },
        who: 'you',
      },
    ];
  if (
    (m = v.match(
      new RegExp(
        `^create (${N}|a number of) (tapped )?(\\d+|X)\\/(\\d+|X) ((?:(?:white|blue|black|red|green|colorless)(?:, | and |,? and )?)+) ((?:[A-Z][\\w'-]+ ?)+)((?:artifact |enchantment )*)creature tokens?(?: with ([a-z, ]+?))?( that(?:'s| are) (?:tapped and )?attacking)?(?: for each (.+)| equal to (.+)|, where X is (.+))?$`,
        'i',
      ),
    ))
  ) {
    const kw = m[8] ? kwList(m[8]) : [];
    let n: Num | null = m[1] === 'a number of' ? null : toNum(m[1]);
    if (m[10]) {
      const f = parseFilter(m[10]);
      n = f && { k: 'count', f };
    }
    if (m[11]) n = numExpr(m[11], c);
    if (m[12]) n = m[1].toLowerCase() === 'x' ? numExpr(m[12], c) : null;
    if (kw && n && !/x/i.test(m[3] + m[4])) {
      const words = m[6].trim().split(/\s+/);
      const subs = words.filter((w) => /^[A-Z]/.test(w));
      const extra = [...words.filter((w) => /^[a-z]/.test(w)), ...m[7].trim().split(/\s+/)]
        .filter(Boolean)
        .map(cap);
      return wrap({
        op: 'token',
        n,
        tok: {
          name: subs.join(' '),
          p: +m[3],
          t: +m[4],
          colors: Object.keys(COLOR)
            .filter((k) => m![5].toLowerCase().includes(k))
            .map((k) => COLOR[k]),
          types: [...extra, 'Creature'],
          subs,
          kw,
        },
        tapped: !!m[2] || !!m[9],
        attacking: !!m[9],
        who,
      });
    }
  }

  // Damage
  if (
    (m = s.match(
      new RegExp(
        `^(?:(~|it|that creature|this creature) )?deals? (${N}) damage divided as you choose among (?:any number of|one, two, or three|one or two|up to ${N}) targets?(?: creatures?)?$`,
        'i',
      ),
    ))
  ) {
    const cr = /creatures?$/i.test(s);
    return [
      {
        op: 'damage',
        n: toNum(m[2]),
        divided: true,
        to: {
          sel: 'target',
          t: {
            f: { types: cr ? ['Creature'] : ['Creature', 'Planeswalker'] },
            players: cr ? undefined : 'any',
            min: 1,
            max: 9,
          },
        },
      },
    ];
  }
  if (
    (m = s.match(
      new RegExp(
        `^(?:(~|it|that creature|enchanted creature|equipped creature) )?deals? (?:(${N}) damage|damage equal to (.+?)) to (.+?)(?:, where X is (.+)| for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    const src = m[1]?.toLowerCase();
    const from: Ref =
      !src || src === '~'
        ? 'self'
        : src === 'it'
          ? c.it === 'target'
            ? 'first'
            : c.it
          : /enchanted|equipped/.test(src)
            ? 'attached'
            : c.it === 'target'
              ? 'first'
              : c.it;
    let n: Num | null = m[2] ? toNum(m[2]) : numExpr(m[3], { ...c, it: from });
    if (m[5]) n = numExpr(m[5], { ...c, it: from });
    if (m[6]) {
      const f = parseFilter(m[6]);
      n = f && m[2] ? { k: 'count', f, mul: NUMS[m[2].toLowerCase()] ?? +m[2] } : null;
    }
    const to = m[4];
    if (n) {
      if (
        /^(each opponent|each player|you|that player|each other player|its controller|that creature's controller|defending player)$/i.test(
          to,
        )
      )
        return [{ op: 'damage', n, from, to: { sel: 'who', who: whoOf(to) } }];
      const both = to.match(/^each (.+?) and each (opponent|player)$/i);
      if (both) {
        const f = parseFilter(both[1]);
        if (f)
          return [
            { op: 'damage', n, from, to: { sel: 'all', f } },
            { op: 'damage', n, from, to: { sel: 'who', who: both[2] === 'player' ? 'each' : 'eachOpp' } },
          ];
      }
      const split = to.match(new RegExp(`^(.+?) and (${N}) damage to (.+)$`, 'i'));
      if (split) {
        const a = parseSel(split[1], c) ?? null,
          b = clause(`deals ${split[2]} damage to ${split[3]}`, c);
        if (a && b) {
          setIt(a);
          return [{ op: 'damage', n, from, to: a }, ...b];
        }
      }
      const sel = setIt(parseSel(to, c));
      if (sel) return [{ op: 'damage', n, from, to: sel }];
    }
  }
  if ((m = s.match(/^target creature you control deals damage equal to its power to (target .+)$/i))) {
    const t = parseTarget(m[1]);
    if (t)
      return [
        { op: 'pick', to: { sel: 'target', t: { f: { types: ['Creature'], ctrl: 'you' }, min: 1, max: 1 } } },
        { op: 'damage', n: { k: 'stat', s: 'power', of: 'first' }, from: 'first', to: { sel: 'target', t } },
      ];
  }
  if ((m = s.match(/^(~|it|target creature you control) fights (.+)$/i))) {
    const t = parseTarget(m[2]);
    if (t) {
      if (/^target/i.test(m[1]))
        return [
          {
            op: 'pick',
            to: { sel: 'target', t: { f: { types: ['Creature'], ctrl: 'you' }, min: 1, max: 1 } },
          },
          { op: 'fight', a: 'first', to: { sel: 'target', t } },
        ];
      return [{ op: 'fight', a: c.it === 'target' ? 'first' : c.it, to: { sel: 'target', t } }];
    }
  }

  // Permanents
  if ((m = v.match(/^(destroy|exile|tap|untap|gain control of) (.+)$/i)) && (!subj || who === 'you')) {
    const op = m[1].toLowerCase();
    const sel = parseSel(m[2], c);
    if (sel && !(op === 'gain control of' && sel.sel !== 'target')) {
      setIt(sel);
      return wrap({ op: op === 'gain control of' ? 'steal' : (op as 'destroy'), to: sel });
    }
  }
  if ((m = v.match(/^return (.+?) to (?:its owner's hand|their owners' hands|their owner's hand)$/i))) {
    const sel = setIt(parseSel(m[1], c));
    if (sel) return wrap({ op: 'bounce', to: sel });
  }
  if ((m = v.match(/^put (target .+?) on (?:top|the bottom) of its owner's library$/i))) {
    const sel = setIt(parseSel(m[1], c));
    if (sel) return [{ op: 'tuck', to: sel }];
  }
  if (
    (m = v.match(
      new RegExp(
        `^put (${N}) ([+-]\\d\\/[+-]\\d|loyalty|charge|[a-z]+) counters? on (.+?)(?: for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    const sel = setIt(parseSel(m[3], c));
    let n: Num | null = toNum(m[1]);
    if (m[4]) {
      const f = parseFilter(m[4]);
      n = f && { k: 'count', f };
    }
    if (sel && n) return wrap({ op: 'counters', n, kind: m[2].toLowerCase(), to: sel });
  }
  if (
    (m = s.match(
      /^(.+?) (?:gets?|get) ([+-])(\d+|X)\/([+-])(\d+|X)(?: and (?:gains?|gain) ([a-z, ]+?))? until end of turn(?:, where X is (.+)| for each (.+))?$/i,
    ))
  ) {
    const sel = setIt(parseSel(m[1], c) ?? wrapAll(plural(m[1])));
    let p: Num | null = toNum(m[3]),
      t: Num | null = toNum(m[5]);
    const kw = m[6] ? kwList(m[6]) : [];
    if (m[7]) {
      const x = numExpr(m[7], c);
      if (p.k === 'x') p = x;
      if (t && t.k === 'x') t = x;
    }
    if (m[8]) {
      const f = parseFilter(m[8]);
      const g = (q: Num | null): Num | null =>
        f && q?.k === 'n' ? (q.v ? { k: 'count', f, mul: q.v } : q) : null;
      p = g(p);
      t = g(t);
    }
    if (sel && kw && p && t) return [{ op: 'pump', p, t, neg: [m[2] === '-', m[4] === '-'], kw, to: sel }];
  }
  if ((m = s.match(/^(.+?) (?:gains?|gain) ([a-z, ]+?) until end of turn$/i))) {
    const kw = kwList(m[2]);
    const sel = kw && setIt(parseSel(m[1], c) ?? wrapAll(plural(m[1])));
    if (sel && kw) return [{ op: 'pump', p: n1(0), t: n1(0), kw, to: sel }];
  }
  if ((m = s.match(/^(.+?) can't be blocked this turn$/i))) {
    const sel = setIt(parseSel(m[1], c));
    if (sel) return [{ op: 'pump', p: n1(0), t: n1(0), kw: ['unblockable'], to: sel }];
  }
  if ((m = s.match(/^(target .+?|up to one target .+?) can't block this turn$/i))) {
    const sel = setIt(parseSel(m[1], c));
    if (sel) return [{ op: 'pump', p: n1(0), t: n1(0), kw: ['cantblock'], to: sel }];
  }
  if (
    (m = s.match(new RegExp(`^counter target (.*?)spell(?: unless its controller pays \\{(\\d+)\\})?$`, 'i')))
  ) {
    const f = m[1].trim() ? parseFilter(m[1]) : {};
    if (f) return [{ op: 'counter', t: { spell: f, min: 1, max: 1 }, unless: m[2] ? +m[2] : undefined }];
  }
  if ((m = s.match(/^monstrosity (\d+)$/i)))
    return [{ op: 'counters', n: n1(+m[1]), kind: '+1/+1', to: { sel: 'ref', r: 'self' } }];
  if ((m = v.match(/^add (.+)$/i))) {
    const u = manaUnits(m[1]);
    if (u) return [{ op: 'mana', units: u }];
  }
  if (/^proliferate$/i.test(v)) return [{ op: 'proliferate' }];
  if (/^you win the game$/i.test(s)) return [{ op: 'win' }];
  if (/^(?:you )?take an extra turn after this one$/i.test(s)) return [{ op: 'extraTurn' }];
  if (
    /^after this (?:main )?phase, there is an additional combat phase(?: followed by an additional main phase)?$/i.test(
      s,
    )
  )
    return [{ op: 'extraCombat' }];
  if (/^play an additional land this turn$/i.test(v)) return [{ op: 'extraLand' }];
  return null;
}
const wrapAll = (f: Filter | null): Sel | null =>
  f && (f.types || f.subs || f.token !== undefined) ? { sel: 'all', f } : null;

/** A pronoun that can't be tied to one card for certain makes the clause unknown. Asking is better than guessing. */
function clause(s: string, c: Ctx): Effect[] | null {
  const own =
    /^(?:you )?(?:search|create|creates|target|return target|exile target)\b|\btarget\b.*\b(?:it|its|that)\b/i.test(
      s.trim(),
    );
  if (
    !own &&
    (c.lost
      ? /\b(?:it|its|them|they|those|that (?:creature|permanent|artifact|token|card|land)(?:'s)?)\b/i.test(s)
      : c.it === 'self' && /\bthat (?:creature|permanent|artifact|land)\b/i.test(s))
  )
    return null;
  const r = clauseOf(s, c);
  if (r)
    for (const e of r) {
      if (e.op === 'token' || e.op === 'sacrifice' || e.op === 'search') c.lost = true;
      else if ('to' in e && e.to?.sel === 'target') c.lost = false;
    }
  return r;
}
function parts(s: string, c: Ctx): Effect[] | null {
  const save = { lost: false, ...c };
  const whole = clause(s, c);
  if (whole) return whole;
  Object.assign(c, save);
  for (const sep of [/,? then /gi, /,? and /gi, /, /g]) {
    for (const m of s.matchAll(sep)) {
      const a = clause(s.slice(0, m.index), c);
      if (!a) {
        Object.assign(c, save);
        continue;
      }
      const b = parts(s.slice(m.index! + m[0].length), c);
      if (b) return [...a, ...b];
      Object.assign(c, save);
    }
  }
  return null;
}

/** A run of sentences. Unknown sentences become manual steps; if later text depends on them, the whole thing does. */
export function parseEffects(
  text: string,
  trigger = false,
  it: Ref = 'self',
): { effects: Effect[]; ready: boolean } {
  const bullets = text.split('\n• ');
  if (bullets.length > 1 && !/\bat random\b/i.test(bullets[0])) {
    const m = bullets[0].match(
      /^(.*?)choose (one or both|one or more|up to one|up to two|one|two|three)\b[^—]*—?\s*$/is,
    );
    if (m) {
      const head = m[1].trim() ? parseEffects(m[1], trigger, it) : { effects: [], ready: true };
      const modes = bullets.slice(1).map((b) => {
        const t = b.replace(/^[^—]{1,40} — /, '').trim();
        return { text: b.trim(), effects: parseEffects(t, trigger, it).effects };
      });
      const w = m[2].toLowerCase();
      const choose =
        w === 'one' || w === 'up to one'
          ? 1
          : w === 'two' || w === 'up to two'
            ? 2
            : w === 'three'
              ? 3
              : w === 'one or both'
                ? 2
                : modes.length;
      return {
        effects: [...head.effects, { op: 'modal', choose, upTo: /or|up/.test(w), modes }],
        ready: head.ready,
      };
    }
  }
  const c: Ctx = { it, who: 'you', text, trigger };
  const out: Effect[] = [];
  let ready = true;
  let failed = false;
  const sentences = text
    .replace(/\n/g, ' ')
    .split(/(?<=\.)\s+(?=[A-Z~{])/)
    .map((x) => x.trim())
    .filter(Boolean);
  for (const s of sentences) {
    let m: RegExpMatchArray | null;
    c.who = 'you';
    if ((m = s.match(/^You may exert ~ as it attacks$/i) ?? s.match(/^You may exert ~ as it attacks\.$/i))) {
      out.push({
        op: 'may',
        effects: [{ op: 'exert', to: { sel: 'ref', r: 'self' } }],
        text: 'Exert it? It hits harder now but stays tapped on your next untap step.',
      });
      continue;
    }
    if ((m = s.match(/^(?:If|When) you do, (.+)$/i)) && out.at(-1)?.op === 'may') {
      const sub = parts(cleanup(m[1]), c);
      const last = out.at(-1) as Extract<Effect, { op: 'may' }>;
      if (sub) {
        last.effects = [...last.effects, ...sub];
        continue;
      }
      last.effects = [...last.effects, { op: 'manual', text: m[1] }];
      ready = false;
      continue;
    }
    if (
      (m = s.match(/^you may (.+)$/i)) ||
      (m = s.match(/^(?:its controller|that player) may (search .+)$/i) as null)
    ) {
      const own = /^you/i.test(s);
      const sub = parts(own ? cleanup(m![1]) : cleanup(s.replace(' may ', ' ')), c);
      if (sub) {
        if (own) out.push({ op: 'may', effects: sub, text: cap(m![1]) });
        else out.push(...sub);
        continue;
      }
    } else {
      const e = parts(cleanup(s), c);
      if (e) {
        out.push(...e);
        continue;
      }
    }
    if (/^(Activate|This ability costs|Spend this mana|Cast this spell only)/i.test(s)) continue;
    out.push({ op: 'manual', text: s });
    ready = false;
    if (
      failed ||
      /\b(if|instead|unless|would|this way|those|repeat|copy|until)\b/i.test(s) ||
      (sentences.length > 1 &&
        /\b(that|it|them|they)\b/i.test(sentences.slice(sentences.indexOf(s) + 1).join(' ')))
    )
      failed = true;
  }
  if (failed) return { effects: [{ op: 'manual', text }], ready: false };
  return { effects: out, ready };
}
const cleanup = (s: string) =>
  s
    .replace(/\.$/, '')
    .replace(/, then shuffle$/i, '')
    .replace(/^then /i, '');

export const TOKEN_TEXT: Record<string, string> = {
  Treasure: '{T}, Sacrifice this token: Add one mana of any color.',
  Gold: 'Sacrifice this token: Add one mana of any color.',
  Food: '{2}, {T}, Sacrifice this token: You gain 3 life.',
  Clue: '{2}, Sacrifice this token: Draw a card.',
  Blood: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.',
  Powerstone: '{T}: Add {C}.',
  Map: '{1}, {T}, Sacrifice this token: Target creature you control explores.',
  Junk: '{T}, Sacrifice this token: Exile the top card of your library. You may play that card this turn.',
};

export function symbols(cost: string): string[] {
  return [...cost.matchAll(/\{([^}]+)\}/g)].map((m) => m[1].toUpperCase());
}

export function manaUnits(s: string): string[][] | null {
  s = s.trim().replace(/\.$/, '');
  let m: RegExpMatchArray | null;
  if (/^(\{[WUBRGC]\})+$/.test(s)) return symbols(s).map((x) => [x]);
  if (/^\{[WUBRGC]\}(?:(?:, | or |, or )\{[WUBRGC]\})+$/.test(s)) return [symbols(s)];
  if (/^one mana of any (?:color|type) (?:in your commander's color identity)$/i.test(s)) return [['ID']];
  if (/^one mana of any (?:color|type) that a land an opponent controls could produce$/i.test(s))
    return [['OPP']];
  if (/^one mana of any (?:color|type) that a land you control could produce$/i.test(s)) return [['ID']];
  if (/^one mana of any color$/i.test(s)) return [['W', 'U', 'B', 'R', 'G']];
  if ((m = s.match(/^(two|three) mana (?:of any one color|in any combination of colors)$/i)))
    return Array.from({ length: NUMS[m[1].toLowerCase()] }, () => ['W', 'U', 'B', 'R', 'G']);
  if ((m = s.match(/^(two|three) mana in any combination of (.+)$/i))) {
    const u = symbols(m[2]);
    if (u.length) return Array.from({ length: NUMS[m[1].toLowerCase()] }, () => u);
  }
  return null;
}

function parseCost(s: string): Cost | null {
  const c: Cost = { mana: [] };
  for (const p of s.split(/, (?![^{]*\})/).map((x) => x.trim())) {
    let m: RegExpMatchArray | null;
    if (/^(\{[^}]+\})+$/.test(p)) {
      for (const x of symbols(p)) {
        if (x === 'T') c.tap = true;
        else if (x === 'Q') return null;
        else c.mana.push(x);
      }
    } else if (/^sacrifice ~$/i.test(p) || /^sacrifice this \w+$/i.test(p)) c.sacSelf = true;
    else if ((m = p.match(new RegExp(`^sacrifice (${N}|another) (.+)$`, 'i')))) {
      const f = parseFilter(m[2]);
      if (!f) return null;
      if (/another/i.test(m[1])) f.other = true;
      c.sac = f;
      c.sacN = /another/i.test(m[1]) ? 1 : (NUMS[m[1].toLowerCase()] ?? +m[1]);
    } else if ((m = p.match(/^pay (\d+) life$/i))) c.life = +m[1];
    else if ((m = p.match(new RegExp(`^discard (${N}) cards?$`, 'i'))))
      c.discard = NUMS[m[1].toLowerCase()] ?? +m[1];
    else return null;
  }
  return c;
}

const PHASES: [RegExp, TriggerOn, 'you' | 'opp' | 'any'][] = [
  [/^the beginning of your upkeep/i, 'upkeep', 'you'],
  [/^the beginning of each (?:player's )?upkeep/i, 'upkeep', 'any'],
  [/^the beginning of each opponent's upkeep/i, 'upkeep', 'opp'],
  [/^the beginning of your draw step/i, 'draw', 'you'],
  [/^the beginning of combat on your turn/i, 'combat', 'you'],
  [/^the beginning of each combat/i, 'combat', 'any'],
  [/^the beginning of your (?:precombat |first )?main phase/i, 'main', 'you'],
  [/^the beginning of (?:your end step)/i, 'end', 'you'],
  [/^the beginning of (?:the|each) end step/i, 'end', 'any'],
  [/^the beginning of each opponent's end step/i, 'end', 'opp'],
];

function parseTrigger(line: string): Trigger | null {
  const m = line.match(/^(When|Whenever|At) (.+)$/s);
  if (!m) return null;
  const rest = m[2];
  let on: TriggerOn | null = null;
  let subj: Trigger['subj'];
  let turn: Trigger['turn'];
  let selfToo = false;
  let combatOnly = false;
  let used = '';
  let it: Ref = 'self';
  const batch = /^one or more/i.test(rest);
  let x: RegExpMatchArray | null;
  const F = (s: string) =>
    parseFilter(s.replace(/^(an?|one or more|another) /i, (q) => (/another/i.test(q) ? 'another ' : '')));
  for (const [re, p, t] of PHASES)
    if ((x = rest.match(re))) {
      on = p;
      turn = t;
      used = x[0];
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
    on = 'etb';
    subj = 'self';
    extra.push('attacks');
  });
  T(/^~ enters(?: the battlefield)? or dies/i, () => {
    on = 'etb';
    subj = 'self';
    extra.push('dies');
  });
  T(/^~ enters(?: the battlefield)?(?=,)/i, () => {
    on = 'etb';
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
    on = 'dmgPlayer';
    subj = 'self';
    combatOnly = !!q[1];
  });
  T(/^(?:equipped|enchanted) creature (attacks|dies|deals combat damage to a player)(?=,)/i, (q) => {
    on = q[1] === 'attacks' ? 'attacks' : q[1] === 'dies' ? 'dies' : 'dmgPlayer';
    subj = 'attached';
    it = 'trig';
  });
  T(/^~ or (another [^,]+?) (enters|dies|attacks)(?: under your control)?(?=,)/i, (q) => {
    const f = F(q[1]);
    if (!f) return false;
    delete f.other;
    subj = f;
    selfToo = true;
    on = q[2] === 'enters' ? 'etb' : q[2] === 'dies' ? 'dies' : 'attacks';
    it = 'trig';
  });
  T(
    /^((?:an?|another|one or more) [^,]+?) (?:enters?)(?: the battlefield)?( under your control)?(?=,)/i,
    (q) => {
      const f = F(q[1]);
      if (!f) return false;
      if (q[2]) f.ctrl = 'you';
      subj = f;
      on = 'etb';
      it = 'trig';
    },
  );
  T(/^((?:an?|another|one or more) (?:[^,]+?)) (dies|die)(?=,)/i, (q) => {
    const f = F(q[1]);
    if (!f) return false;
    subj = f;
    on = 'dies';
    it = 'trig';
  });
  T(/^((?:an?|another|one or more) [^,]+?) (?:attacks?)(?=,)/i, (q) => {
    const f = F(q[1]);
    if (!f) return false;
    subj = f;
    on = 'attacks';
    it = 'trig';
  });
  T(/^(an? [^,]+?) deals combat damage to (?:a player|an opponent|one of your opponents)(?=,)/i, (q) => {
    const f = F(q[1]);
    if (!f) return false;
    subj = f;
    on = 'dmgPlayer';
    combatOnly = true;
    it = 'trig';
  });
  T(/^you attack(?: with one or more creatures)?(?=,)/i, () => {
    on = 'youAttack';
  });
  T(/^(you|an opponent|a player) casts? (an?|another) (.*?)spell(?=,)/i, (q) => {
    const f = q[3].trim() ? F(q[3]) : {};
    if (!f) return false;
    on = 'cast';
    subj = f;
    turn = /you/i.test(q[1]) ? 'you' : /opp/i.test(q[1]) ? 'opp' : 'any';
    it = 'trig';
  });
  T(/^you gain life(?=,)/i, () => {
    on = 'gainLife';
    turn = 'you';
  });
  T(/^(you|an opponent) draws? a card(?=,)/i, (q) => {
    on = 'drawCard';
    turn = /you/i.test(q[1]) ? 'you' : 'opp';
  });
  T(/^(you|an opponent) discards? a card(?=,)/i, (q) => {
    on = 'discards';
    turn = /you/i.test(q[1]) ? 'you' : 'opp';
  });
  T(/^you sacrifice (an?|another) ([^,]+?)(?=,)/i, (q) => {
    const f = F(q[1] + ' ' + q[2]);
    if (!f) return false;
    subj = f;
    on = 'sacrificed';
  });
  if (!on || !used) return null;
  let body = rest.slice(used.length).replace(/^,\s*/, '');
  let cond: Trigger['cond'];
  const cm =
    body.match(new RegExp(`^if you control (${N}) or more ([^,]+), `, 'i')) ??
    body.match(/^if you control (an?) ([^,]+), /i);
  if (cm) {
    const f = parseFilter(cm[2]);
    if (!f) return null;
    f.ctrl = 'you';
    cond = { count: f, min: NUMS[cm[1].toLowerCase()] ?? +cm[1] };
    body = body.slice(cm[0].length);
  }
  const oc = body.match(/^(if [^,]+), /i);
  const { effects, ready } = oc
    ? { effects: [{ op: 'manual', text: line }] as Effect[], ready: false }
    : parseEffects(cap(body), true, it);
  const t: Trigger = { on, text: line, effects, subj, selfToo, turn, cond, combatOnly, ready, batch };
  (t as Trigger & { extra?: TriggerOn[] }).extra = extra;
  return t;
}

function parseStatic(line: string, sc: Script): boolean {
  const s = line.replace(/\.$/, '');
  let m: RegExpMatchArray | null;
  const c: Ctx = { it: 'self', who: 'you', text: s, trigger: false };
  if (/^~ enters(?: the battlefield)? tapped$/i.test(s)) {
    sc.enters.tapped = true;
    return true;
  }
  if (/^~ enters tapped unless you have two or more opponents$/i.test(s)) {
    sc.enters.tapped = true;
    sc.enters.unless = 'twoOpps';
    return true;
  }
  if ((m = s.match(new RegExp(`^~ enters tapped unless you control (${N}) or (more|fewer) (.+)$`, 'i')))) {
    const f = parseFilter(m[3]);
    if (!f) return false;
    f.ctrl = 'you';
    const n = NUMS[m[1].toLowerCase()] ?? +m[1];
    sc.enters.tapped = true;
    sc.enters.unless = m[2] === 'more' ? { count: f, min: n } : { count: f, max: n };
    return true;
  }
  if ((m = s.match(/^~ enters tapped unless you control (?:an? )(.+)$/i))) {
    const f = parseFilter(m[1].replace(/ or an? /g, ' or '));
    if (!f) return false;
    f.ctrl = 'you';
    sc.enters.tapped = true;
    sc.enters.unless = { count: f, min: 1 };
    return true;
  }
  if (/^As ~ enters, you may pay (\d) life\. If you don't, it enters tapped$/i.test(s)) {
    sc.enters.shock = 2;
    return true;
  }
  if (
    (m = s.match(
      new RegExp(
        `^~ enters with (${N}) (\\+1/\\+1|charge|loyalty|[a-z]+) counters? on it(?: for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    let n: Num | null = toNum(m[1]);
    if (m[3]) {
      const f = parseFilter(m[3]);
      n = f && { k: 'count', f };
    }
    if (!n) return false;
    sc.enters.counters = { n, kind: m[2].toLowerCase() };
    return true;
  }
  if ((m = s.match(/^This spell costs \{(\d+)\} less to cast for each (.+)$/i))) {
    const f = parseFilter(m[2]);
    if (!f) return false;
    sc.statics.push({ s: 'selfReduce', n: +m[1], per: { k: 'count', f } });
    return true;
  }
  if ((m = s.match(/^(.+?) spells you cast (with .+?) cost \{(\d+)\} less to cast$/i))) {
    const f = parseFilter(`${m[1]} ${m[2]}`);
    if (!f) return false;
    sc.statics.push({ s: 'reduce', f, n: +m[3] });
    return true;
  }
  if ((m = s.match(/^(?:(.+?) )?spells you cast cost \{(\d+)\} less to cast$/i))) {
    const f = m[1] ? parseFilter(m[1]) : {};
    if (!f) return false;
    sc.statics.push({ s: 'reduce', f, n: +m[2] });
    return true;
  }
  if ((m = s.match(/^You may play (an|two) additional lands? on each of your turns$/i))) {
    sc.statics.push({ s: 'extraLand', n: m[1] === 'two' ? 2 : 1 });
    return true;
  }
  if (/^You have no maximum hand size$/i.test(s)) {
    sc.statics.push({ s: 'noMaxHand' });
    return true;
  }
  if ((m = s.match(/^As an additional cost to cast this spell, (.+)$/i))) {
    const k = parseCost(m[1].replace(/ or pay .*/, ''));
    if (!k || / or pay /.test(m[1])) return false;
    sc.addCost = k;
    return true;
  }
  if (/^~ can't be blocked$/i.test(s)) {
    sc.keywords.push('unblockable');
    return true;
  }
  if (/^~ can't block$/i.test(s)) {
    sc.keywords.push('cantblock');
    return true;
  }
  if (/^~ can block only creatures with flying$/i.test(s)) {
    sc.keywords.push('blockfly');
    return true;
  }
  if (/^(?:~|This spell) can't be countered$/i.test(s)) {
    sc.keywords.push('uncounterable');
    return true;
  }
  if (/^~ (?:attacks each (?:combat|turn) if able)$/i.test(s)) {
    sc.keywords.push('mustattack');
    return true;
  }
  if (/^~ doesn't untap during your untap step$/i.test(s)) {
    sc.keywords.push('nountap');
    return true;
  }
  if (
    /^enchanted creature can't attack or block(?:, and its activated abilities can't be activated)?$/i.test(s)
  ) {
    sc.statics.push({ s: 'anthem', f: 'attached', p: n1(0), t: n1(0), kw: ['pacified'] });
    return true;
  }
  if ((m = s.match(/^~'s (power and toughness are each|power is|toughness is) equal to (.+)$/i))) {
    const n = numExpr(m[2], c);
    if (!n) return false;
    sc.statics.push({ s: 'cdaPT', n, p: !/^tough/i.test(m[1]), t: !/^power is/i.test(m[1]) });
    return true;
  }
  if (
    (m = s.match(
      /^(.+?) (?:gets?|get) ([+-])(\d+)\/([+-])(\d+)(?: for each (.+?))?(?: and (?:has|have) (.+))?$/i,
    )) ||
    (m = s.match(/^(.+?)()()()()() (?:has|have) (.+)$/i))
  ) {
    const who = m[1];
    const kw = m[7] ? kwList(m[7]) : [];
    if (!kw) return false;
    let f: Filter | 'attached' | 'self' | null = /^(equipped|enchanted) (creature|permanent|land)$/i.test(who)
      ? 'attached'
      : who === '~'
        ? 'self'
        : null;
    if (!f) {
      if (/^(target|each|you|it|all\b)/i.test(who) && !/^(each|all) /i.test(who)) return false;
      f = parseFilter(who.replace(/^(each|all) /i, ''));
      if (!f || !(f.types || f.subs || f.token !== undefined || f.commander)) return false;
    }
    let p: Num = n1(+(m[3] || 0)),
      t: Num = n1(+(m[5] || 0));
    if (m[6]) {
      const q = parseFilter(m[6]);
      if (!q) return false;
      p = { k: 'count', f: q, mul: +m[3] };
      t = { k: 'count', f: q, mul: +m[5] };
    }
    sc.statics.push({ s: 'anthem', f, p, t, neg: [m[2] === '-', m[4] === '-'], kw });
    return true;
  }
  return false;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseScript(name: string, typeLine: string, text: string): Script {
  const sc: Script = {
    keywords: [],
    protection: [],
    triggers: [],
    activated: [],
    mana: [],
    statics: [],
    spell: [],
    enters: {},
    unread: [],
  };
  const isSpell = /Instant|Sorcery/.test(typeLine);
  const isPw = /Planeswalker/.test(typeLine);
  const short = name.split(/,| of the /)[0];
  let t = text.replace(/\s*\([^()]*\)/g, '').replace(/[−–](?=\d)/g, '-');
  t = t.replace(new RegExp(`(?<![\\w'-])${esc(name)}(?![\\w-])`, 'g'), '~');
  if (/Legendary/.test(typeLine) && short.length > 2)
    t = t.replace(new RegExp(`\\b${esc(short)}\\b`, 'g'), '~');
  t = t.replace(
    /\bthis (creature|artifact|land|enchantment|equipment|aura|vehicle|token|permanent|planeswalker|class|saga)\b/gi,
    '~',
  );
  const lines: string[] = [];
  for (const l of t
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (l.startsWith('•') && lines.length) lines[lines.length - 1] += '\n' + l;
    else lines.push(l);
  }

  if (/^Battle\b/.test(typeLine)) sc.unread.push('Battles can be attacked, and flip over when defeated.');
  const spell: string[] = [];
  for (const raw of lines) {
    let m: RegExpMatchArray | null;
    const limit = raw.match(/\b(?:Cast this spell only|This ability costs)[^.]*\./i);
    if (limit) sc.unread.push(limit[0]);
    if (/^(?:Max speed|Boast|Solved|Visit|Forecast|Companion|Kicker|Squad|Reconfigure)\b.* — /.test(raw)) {
      sc.unread.push(raw);
      continue;
    } // keywords with rules of their own, not just a label
    const ever = /^(?:Exhaust|Power-up) — /.test(raw);
    if (/^Power-up/.test(raw)) sc.unread.push('Power-up costs less on the turn this enters.');
    let line = raw.replace(/^(?!(?:Choose|Equip|Ward|Cycling)\b)[A-Z][\w'’!, -]{2,40} — (?=[A-Z{])/, '');
    // Keyword lines
    const items = line.replace(/\.$/, '').split(/[,;] (?![^{]*\})/);
    const kws: string[] = [];
    const later: (() => void)[] = [];
    const okKw = items.every((k) => {
      const l = k.trim().toLowerCase();
      if (KEYWORDS.includes(l)) {
        kws.push(l);
        return true;
      }
      let q: RegExpMatchArray | null;
      if (
        (q = l.match(
          /^protection from (white|blue|black|red|green)(?: and from (white|blue|black|red|green))?$/,
        ))
      ) {
        later.push(() => {
          sc.protection.push(COLOR[q![1]]);
          if (q![2]) sc.protection.push(COLOR[q![2]]);
        });
        return true;
      }
      if ((q = l.match(/^toxic (\d+)$/))) {
        later.push(() => (sc.toxic = (sc.toxic ?? 0) + +q![1]));
        return true;
      }
      if ((q = l.match(/^ward \{(\d+)\}$/))) {
        later.push(() => (sc.ward = +q![1]));
        return true;
      }
      return false;
    });
    if (okKw) {
      sc.keywords.push(...kws);
      later.forEach((f) => f());
      continue;
    }
    if ((m = line.match(/^Enchant (.+)$/i)) && /Aura/.test(typeLine)) {
      const f = m[1] === 'player' ? null : parseFilter(m[1]);
      if (f) sc.enchant = { f, min: 1, max: 1 };
      else sc.unread.push(raw);
      continue;
    }
    if ((m = line.match(/^Equip (\{.+\})$/i) ?? line.match(/^Equip—(.+)$/i))) {
      const k = parseCost(m[1].replace(/\.$/, ''));
      if (k) {
        sc.activated.push({
          text: raw,
          label: 'Equip',
          cost: k,
          sorcery: true,
          effects: [
            {
              op: 'attach',
              to: { sel: 'target', t: { f: { types: ['Creature'], ctrl: 'you' }, min: 1, max: 1 } },
            },
          ],
        });
        continue;
      }
    }
    if ((m = line.match(/^Cycling (\{.+\})$/i))) {
      sc.activated.push({
        text: raw,
        label: 'Cycle',
        zone: 'hand',
        cost: { mana: symbols(m[1]), discard: -1 },
        effects: [{ op: 'draw', n: n1(1), who: 'you' }],
      });
      continue;
    }
    if ((m = line.match(/^Crew (\d+)$/i))) {
      sc.activated.push({
        text: raw,
        label: `Crew ${m[1]}`,
        cost: { mana: [] },
        effects: [{ op: 'crew', n: +m[1] }],
      });
      continue;
    }
    if ((m = line.match(/^Flashback |^Kicker |^Overload |^Buyback /i))) {
      sc.unread.push(raw);
      continue;
    }
    // Triggers
    if (/^(When|Whenever|At the beginning)/.test(line)) {
      const tr = parseTrigger(line);
      if (tr) {
        sc.triggers.push(tr);
        for (const e of (tr as Trigger & { extra?: TriggerOn[] }).extra ?? [])
          sc.triggers.push({ ...tr, on: e });
      } else sc.unread.push(raw);
      continue;
    }
    if (/^You may exert ~ as it attacks/i.test(line)) {
      const r = parseEffects(line, true);
      sc.triggers.push({ on: 'attacks', subj: 'self', text: raw, ...r });
      continue;
    }
    // Loyalty
    if (isPw && (m = line.match(/^([+-]?\d+|-X): (.+)$/s))) {
      if (m[1] === '-X') {
        sc.unread.push(raw);
        continue;
      }
      sc.activated.push({
        text: raw,
        label: m[1],
        cost: { mana: [], loyalty: +m[1] },
        sorcery: true,
        once: true,
        effects: parseEffects(m[2]).effects,
      });
      continue;
    }
    // Activated: "cost: effect"
    if (!isSpell && (m = line.match(/^([^:"“]+): (.+)$/s))) {
      const cost = parseCost(m[1]);
      let body = m[2];
      if (!cost) {
        sc.unread.push(raw);
        continue;
      }
      const mm = body.match(/^Add ([^.]+)\.?(.*)$/s);
      const units = mm && manaUnits(mm[1]);
      if (units) {
        const pain = mm![2].match(/~ deals (\d) damage to you/i);
        sc.mana.push({ units, cost, pain: pain ? +pain[1] : cost.life });
        let rest = mm![2].replace(/~ deals \d damage to you\.?/i, '').trim();
        const ab = sc.mana.at(-1)!;
        const q = rest.match(
          new RegExp(`^Activate only if you control (?:(${N}) or more|an?) (.+?)\\.?$`, 'i'),
        );
        const f = q && parseFilter(q[2].replace(/ or an? /g, ' or '));
        if (f) {
          f.ctrl = 'you';
          ab.need = { f, min: q![1] ? (NUMS[q![1].toLowerCase()] ?? +q![1]) : 1 };
          rest = '';
        }
        if (/^Activate/i.test(rest)) {
          sc.mana.pop();
          sc.unread.push(raw);
        } else if (rest) sc.unread.push(rest);
        continue;
      }
      const sorcery = /Activate only as a sorcery/i.test(body),
        once = /Activate only once each turn/i.test(body);
      body = body.replace(
        /\s*Activate only (as a sorcery|once each turn|as a sorcery and only once each turn)\.?/gi,
        '',
      );
      if (/Activate (this ability )?only/i.test(body)) {
        sc.unread.push(raw);
        continue;
      }
      sc.activated.push({
        text: raw,
        cost,
        sorcery,
        once,
        ...(ever && { ever }),
        effects: parseEffects(body).effects,
      });
      continue;
    }
    if (parseStatic(line, sc)) continue;
    if (isSpell) {
      spell.push(line);
      continue;
    }
    sc.unread.push(raw);
  }
  if (spell.length) sc.spell = spell.flatMap((l) => parseEffects(l).effects);
  if (!sc.mana.length)
    for (const [b, c] of [
      ['Plains', 'W'],
      ['Island', 'U'],
      ['Swamp', 'B'],
      ['Mountain', 'R'],
      ['Forest', 'G'],
    ])
      if (/Land/.test(typeLine) && new RegExp(`—.*\\b${b}\\b`).test(typeLine))
        sc.mana.push({ units: [[c]], cost: { mana: [], tap: true } });
  if (sc.keywords.includes('dethrone'))
    sc.triggers.push({
      on: 'attacks',
      subj: 'self',
      text: 'Dethrone: attacking the player with the most life puts a +1/+1 counter on it.',
      cond: { mostLife: true },
      ready: true,
      effects: [{ op: 'counters', n: n1(1), kind: '+1/+1', to: { sel: 'ref', r: 'self' } }],
    });
  if (sc.keywords.includes('prowess'))
    sc.triggers.push({
      on: 'cast',
      turn: 'you',
      subj: { notTypes: ['Creature'] },
      text: 'Prowess: gets +1/+1 this turn.',
      ready: true,
      effects: [{ op: 'pump', p: n1(1), t: n1(1), kw: [], to: { sel: 'ref', r: 'self' } }],
    });
  return sc;
}
