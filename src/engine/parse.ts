// Reads Oracle text and turns the common patterns into effects the engine can run.
// Rule of thumb: if a phrase isn't fully understood it becomes a `manual` step that shows the
// player the exact words, rather than a guess.
import type {
  Activated,
  Cost,
  Effect,
  Filter,
  ManaAbility,
  Amount,
  Reference,
  Script,
  Selector,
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
const n1 = (v: number): Amount => ({ kind: 'number', value: v });
export const toNum = (text: string): Amount =>
  text.toLowerCase() === 'x' ? { kind: 'x' } : n1(NUMS[text.toLowerCase()] ?? parseInt(text, 10));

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
const cap = (text: string) => text[0].toUpperCase() + text.slice(1);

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
  const filter: Filter = {};
  let text = src
    .trim()
    .replace(/\bcards?\b/gi, ' ')
    .replace(/\bpermanents?\b/gi, ' permanent ')
    .replace(/\btokens?\b/gi, ' token ');
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const match = text.match(re);
    if (match) {
      fn(match);
      text = text.replace(re, ' ');
    }
  };
  take(/,? ?\b(?:that )?you (?:don't|do not) control\b/i, () => (filter.controller = 'notYou'));
  take(
    /\b(?:an opponent controls|your opponents control|each opponent controls|opponents control|controlled by an opponent)\b/i,
    () => (filter.controller = 'opponent'),
  );
  take(/\b(?:that )?you control\b/i, () => (filter.controller = 'you'));
  take(/\bon the battlefield\b/i, () => {});
  take(
    /\bwith (?:mana value|converted mana cost) (\d+) or less\b/i,
    (match) => (filter.maxManaValue = +match[1]),
  );
  take(
    /\bwith (?:mana value|converted mana cost) (\d+) or greater\b/i,
    (match) => (filter.minManaValue = +match[1]),
  );
  take(/\bwith mana value (\d+)\b/i, (match) => (filter.minManaValue = filter.maxManaValue = +match[1]));
  take(/\bwith power (\d+) or less\b/i, (match) => (filter.maxPower = +match[1]));
  take(/\bwith power (\d+) or greater\b/i, (match) => (filter.minPower = +match[1]));
  take(/\bwith toughness (\d+) or less\b/i, (match) => (filter.maxToughness = +match[1]));
  take(
    new RegExp(`\\bwith (${KEYWORDS.join('|')})\\b`, 'i'),
    (match) => (filter.keyword = match[1].toLowerCase()),
  );
  take(
    new RegExp(`\\bwithout (${KEYWORDS.join('|')})\\b`, 'i'),
    (match) => (filter.notKeyword = match[1].toLowerCase()),
  );
  take(/\b(?:another|other)\b/i, () => (filter.other = true));
  // "artifact creature" means both; "artifact or creature" means either. Mixed type/subtype unions aren't modelled.
  const T = '(?:creature|artifact|enchantment|land|planeswalker|instant|sorcery)s?';
  if (
    new RegExp(`\\b${T},? (?:or|and|and/or) (?:an? )?[A-Z]`).test(text) ||
    new RegExp(`\\b[A-Z][a-z]+,? (?:or|and|and/or) (?:an? )?${T}\\b`).test(text)
  )
    return null;
  if (!/\b(or|and|and\/or)\b|,/.test(text)) filter.allTypes = true;
  const push = (
    k:
      | 'types'
      | 'notTypes'
      | 'subtypes'
      | 'notSubtypes'
      | 'supertypes'
      | 'notSupertypes'
      | 'colors'
      | 'notColors',
    v: string,
  ) => (filter[k] ??= []).push(v);
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    if (/^(or|and|and\/or|a|an|the)$/i.test(raw)) continue;
    const w = raw.toLowerCase();
    if (w === 'permanent') continue;
    if (w === 'token') {
      filter.token = true;
      continue;
    }
    if (w === 'nontoken') {
      filter.token = false;
      continue;
    }
    if (w === 'tapped') {
      filter.tapped = true;
      continue;
    }
    if (w === 'untapped') {
      filter.untapped = true;
      continue;
    }
    if (w === 'attacking') {
      filter.attacking = true;
      continue;
    }
    if (w === 'blocking') {
      filter.blocking = true;
      continue;
    }
    if (w === 'commander' || w === 'commanders') {
      filter.commander = true;
      continue;
    }
    if (w === 'colorless') {
      filter.colorless = true;
      continue;
    }
    const ty = w === 'sorceries' ? 'sorcery' : w.replace(/s$/, '');
    if (TYPES.includes(ty)) {
      push('types', cap(ty));
      continue;
    }
    if (['legendary', 'basic', 'snow'].includes(w)) {
      push('supertypes', cap(w));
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
      else if (['legendary', 'basic', 'snow'].includes(x)) push('notSupertypes', cap(x));
      else if (/^[A-Z]/.test(non[1])) push('notSubtypes', singular(non[1]));
      else return null;
      continue;
    }
    if (/^[A-Z][A-Za-z'-]+$/.test(raw)) {
      push('subtypes', singular(raw));
      continue;
    }
    return null;
  }
  if (!filter.types || filter.types.length < 2) delete filter.allTypes;
  return filter;
}

interface Ctx {
  it: Reference;
  who: Who;
  text: string;
  trigger: boolean;
  /** something new was made or chosen, so "it" no longer means what we were tracking */ lost?: boolean;
}

function kwList(text: string): string[] | null {
  const out: string[] = [];
  for (const p of text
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
    text = src.trim(),
    match: RegExpMatchArray | null;
  if ((match = text.match(new RegExp(`^(?:each of )?up to (${N}) (?:other )?(?:target )?(.*)$`, 'i')))) {
    min = 0;
    max = NUMS[match[1].toLowerCase()] ?? +match[1];
    text = match[2].startsWith('targets') ? 'any target' : 'target ' + match[2];
  } else if ((match = text.match(new RegExp(`^(two|three|four) target (.*)$`, 'i')))) {
    min = max = NUMS[match[1].toLowerCase()];
    text = 'target ' + match[2];
  }
  text = text.replace(/^another target /i, 'target other ').replace(/^any other target$/i, 'any target');
  if (/^any targets?$/i.test(text))
    return { filter: { types: ['Creature', 'Planeswalker'] }, players: 'any', min, max };
  if (!/^target /i.test(text)) return null;
  text = text.slice(7);
  if (/^players?$/i.test(text)) return { players: 'any', min, max };
  if (/^opponents?$/i.test(text)) return { players: 'opponent', min, max };
  if (/^player or planeswalker$/i.test(text))
    return { players: 'any', filter: { types: ['Planeswalker'] }, min, max };
  if (/^opponent or planeswalker$/i.test(text))
    return { players: 'opponent', filter: { types: ['Planeswalker'] }, min, max };
  if (/^creature or player$/i.test(text))
    return { players: 'any', filter: { types: ['Creature'] }, min, max };
  if (/graveyard|spell|ability|\bcards?\b/.test(text)) return null;
  const filter = parseFilter(text);
  return filter && { filter, min, max };
}

function parseSel(src: string, context: Ctx): Selector | null {
  const text = src.trim();
  if (/^(~|itself)$/i.test(text)) return { sel: 'ref', ref: 'self' };
  if (
    /^(it|that creature|that permanent|that artifact|that token|them|they|those creatures|that land|this token)$/i.test(
      text,
    )
  )
    return { sel: 'ref', ref: context.it };
  if (/^(equipped|enchanted) (creature|permanent|land|artifact)$/i.test(text))
    return { sel: 'ref', ref: 'attached' };
  const spec = parseTarget(text);
  if (spec) return { sel: 'target', spec };
  const match = text.match(/^(?:all|each) (.+)$/i);
  if (match) {
    const filter = parseFilter(match[1]);
    return filter && { sel: 'all', filter };
  }
  return null;
}
const plural = (text: string) => {
  const filter = /^(other )?[a-zA-Z' -]+s\b.*(you control|opponents? controls?)?$/.test(text)
    ? parseFilter(text)
    : null;
  return filter;
};

function numExpr(text: string, context: Ctx): Amount | null {
  text = text.trim();
  let match: RegExpMatchArray | null;
  if (new RegExp(`^${N}$`, 'i').test(text)) return toNum(text);
  if (
    (match = text.match(
      /^(?:its|~'s|that creature's|that permanent's|the creature's|that card's|this creature's) (power|toughness|mana value)$/i,
    ))
  )
    return {
      kind: 'stat',
      stat: match[1].toLowerCase() === 'mana value' ? 'manaValue' : (match[1].toLowerCase() as 'power'),
      of: /~|this/.test(text) ? 'self' : context.it,
    };
  if ((match = text.match(/^(?:the number of|the total number of) cards in your (hand|graveyard)$/i)))
    return { kind: 'count', filter: {}, zone: match[1] as 'hand' };
  if ((match = text.match(/^the number of (.+?) cards in your graveyard$/i))) {
    const filter = parseFilter(match[1]);
    return filter && { kind: 'count', filter, zone: 'graveyard' };
  }
  if (/^the number of opponents you have$/i.test(text)) return { kind: 'opponentCount' };
  if ((match = text.match(/^the number of (.+)$/i))) {
    const filter = parseFilter(match[1]);
    return filter && { kind: 'count', filter };
  }
  if ((match = text.match(/^twice the number of (.+)$/i))) {
    const filter = parseFilter(match[1]);
    return filter && { kind: 'count', filter, times: 2 };
  }
  return null;
}

const SUBJ =
  /^(you|target player|target opponent|each opponent|each player|each other player|that player|its controller|that creature's controller|that permanent's controller|they|their controller|defending player) (?:may )?(?=\w)/i;
const whoOf = (text: string): Who => {
  text = text.toLowerCase();
  if (text === 'you') return 'you';
  if (text === 'target player') return 'target';
  if (text === 'target opponent') return 'targetOpponent';
  if (text === 'each opponent' || text === 'each other player') return 'eachOpponent';
  if (text === 'each player') return 'each';
  if (/controller/.test(text)) return 'controller';
  return 'that';
};

const NOOP =
  /^(it can't be regenerated|they can't be regenerated|shuffle|then shuffle|that player shuffles|shuffle your library|activate only as a sorcery|this ability triggers only once each turn_)$/i;

function clauseOf(src: string, context: Ctx): Effect[] | null {
  let text = src
    .trim()
    .replace(/\.$/, '')
    .replace(/^then /i, '');
  let match: RegExpMatchArray | null;
  if (!text) return [];
  if (NOOP.test(text)) return [];
  const setIt = (sel: Selector | null) => {
    if (sel?.sel === 'target') context.it = 'target';
    return sel;
  };

  // Player-subject clauses
  const subj = text.match(SUBJ);
  let who = context.who;
  let body = text;
  if (subj) {
    who = whoOf(subj[1]);
    body = text.slice(subj[0].length);
    context.who = who;
  }
  const opt = subj && /may $/i.test(subj[0]);
  const wrap = (effect: Effect): Effect[] =>
    opt && who === 'you' ? [{ op: 'may', effects: [effect], text }] : [effect];
  const v = body.replace(
    /^(draw|discard|lose|gain|mill|sacrifice|create|put|search|scrie|surveil|exile|return|get)s\b/i,
    '$1',
  );
  if ((match = v.match(/^get ((?:\{E\})+)$/)))
    return wrap({ op: 'playerCounter', kind: 'energy', amount: n1(match[1].length / 3), who });
  if ((match = v.match(new RegExp(`^get (${N}) (poison|experience|rad|energy) counters?$`, 'i'))))
    return wrap({ op: 'playerCounter', kind: match[2].toLowerCase(), amount: toNum(match[1]), who });

  if ((match = v.match(new RegExp(`^draw (${N}) (?:additional )?cards?$`, 'i'))))
    return wrap({ op: 'draw', amount: toNum(match[1]), who });
  if ((match = v.match(/^draw a card for each (.+)$/i))) {
    if (/^card discarded this way$/i.test(match[1]))
      return wrap({ op: 'draw', amount: { kind: 'previous' }, who });
    const filter = parseFilter(match[1]);
    if (filter) return wrap({ op: 'draw', amount: { kind: 'count', filter }, who });
  }
  if ((match = v.match(/^draw cards equal to (.+)$/i))) {
    const amount = numExpr(match[1], context);
    if (amount) return wrap({ op: 'draw', amount, who });
  }
  if ((match = v.match(new RegExp(`^mill (${N}) cards?$`, 'i'))))
    return wrap({ op: 'mill', amount: toNum(match[1]), who });
  if ((match = v.match(new RegExp(`^(scry|surveil) (${N})$`, 'i'))))
    return [{ op: match[1].toLowerCase() as 'scry', amount: toNum(match[2]), who: 'you' }];
  if ((match = v.match(new RegExp(`^(gain|lose) (${N}) life(?: for each (.+))?$`, 'i')))) {
    const op = match[1].toLowerCase() as 'gain';
    if (!match[3]) return wrap({ op, amount: toNum(match[2]), who });
    const filter = parseFilter(match[3]);
    if ((filter && NUMS[match[2].toLowerCase()] !== undefined) || (filter && /^\d+$/.test(match[2])))
      return wrap({
        op,
        amount: { kind: 'count', filter, times: NUMS[match[2].toLowerCase()] ?? +match[2] },
        who,
      });
  }
  if ((match = v.match(/^(gain|lose) life equal to (.+)$/i))) {
    const amount = numExpr(match[2], context);
    if (amount) return wrap({ op: match[1].toLowerCase() as 'gain', amount, who });
  }
  if ((match = v.match(new RegExp(`^discard (${N}) cards?( at random)?$`, 'i'))))
    return wrap({ op: 'discard', amount: toNum(match[1]), who, random: !!match[2] });
  if (/^discard (?:their|your) hand$/i.test(v))
    return wrap({ op: 'discard', amount: n1(99), who, hand: true });
  if (/^sacrifice (it|~)$/i.test(v) && who === 'you')
    return wrap({ op: 'sacrificeIt', to: { sel: 'ref', ref: /~/.test(v) ? 'self' : context.it } });
  if (
    (match = v.match(
      new RegExp(
        `^sacrifice (${N}) (.+?)(?: of (?:their|his or her|your) choice)?( with the greatest power among creatures (?:they control|that player controls|he or she controls))?$`,
        'i',
      ),
    ))
  ) {
    const filter = parseFilter(match[2]);
    if (filter) return wrap({ op: 'sacrifice', amount: toNum(match[1]), who, filter, greatest: !!match[3] });
  }
  if (
    (match = v.match(
      /^exile (?:all cards from )?(target player|target opponent|each player|each opponent)'s graveyard$/i,
    ))
  )
    return [{ op: 'exileGraveyard', who: whoOf(match[1]) }];
  if (/^exile all graveyards$/i.test(v)) return [{ op: 'exileGraveyard', who: 'each' }];
  if (
    (match = v.match(
      new RegExp(
        `^search (?:your|their) library for (?:up to )?(${N}) (.*?)(?:, reveal (?:it|them|that card|those cards),?)?(?:,| and) (?:and )?(?:put (?:it|them|that card|those cards) )(onto the battlefield|into your hand|into their hand|into your graveyard|on top of your library)( tapped)?$`,
        'i',
      ),
    ))
  ) {
    const filter = match[2].trim() === 'card' || match[2].trim() === 'cards' ? {} : parseFilter(match[2]);
    if (
      filter &&
      (filter.subtypes || filter.types || filter.supertypes || !match[2].replace(/cards?/, '').trim())
    )
      return wrap({
        op: 'search',
        filter,
        amount: NUMS[match[1].toLowerCase()] ?? +match[1],
        destination: /battlefield/.test(match[3])
          ? 'battlefield'
          : /hand/.test(match[3])
            ? 'hand'
            : /top/.test(match[3])
              ? 'top'
              : 'graveyard',
        tapped: !!match[4],
        who,
      });
  }
  if (
    (match = text.match(
      /^(?:you may )?search your library for (an?) (.*?)(?:, reveal it)?, then shuffle and put (?:it|that card) on top$/i,
    ))
  ) {
    const filter = parseFilter(match[2]);
    if (filter) return [{ op: 'search', filter, amount: 1, destination: 'top', who: 'you' }];
  }
  if (
    (match = v.match(
      /^put an? (.+?) card from your hand onto the battlefield( tapped)?( and attacking(?: that (?:opponent|player))?)?$/i,
    ))
  ) {
    const filter = parseFilter(match[1]);
    if (filter) return [{ op: 'fromHand', filter, tapped: !!match[2], attacking: !!match[3] }];
  }
  if (
    /^search your library for up to two basic land cards, reveal (?:those cards|them), put one onto the battlefield tapped and the other into your hand$/i.test(
      v,
    )
  ) {
    const filter: Filter = { supertypes: ['Basic'], types: ['Land'] };
    return [
      { op: 'search', filter, amount: 1, destination: 'battlefield', tapped: true, who: 'you' },
      { op: 'search', filter, amount: 1, destination: 'hand', who: 'you' },
    ];
  }
  // Graveyard recursion
  if (
    (match = v.match(
      new RegExp(
        `^return (?:(up to) (${N}) )?target (.+?) cards? from your graveyard to (your hand|the battlefield|the top of your library)( tapped)?(?: under your control)?$`,
        'i',
      ),
    )) ||
    (match = v.match(
      /^put ()()target (.+?) card from (?:a|your|any) graveyard onto (the battlefield)( tapped)?(?: under your control)?$/i,
    ))
  ) {
    const filter = match[3] === 'permanent' ? { notTypes: ['Instant', 'Sorcery'] } : parseFilter(match[3]);
    const max = match[2] ? (NUMS[match[2].toLowerCase()] ?? +match[2]) : 1;
    if (filter) {
      context.it = 'target';
      return wrap({
        op: 'returnFromGraveyard',
        spec: {
          graveyard: { filter, whose: / a graveyard| any graveyard/.test(v) ? 'any' : 'you' },
          min: match[1] ? 0 : 1,
          max,
        },
        destination: /hand/.test(match[4]) ? 'hand' : /top/.test(match[4]) ? 'top' : 'battlefield',
        tapped: !!match[5],
      });
    }
  }
  if (/^return target card from your graveyard to your hand$/i.test(v))
    return wrap({
      op: 'returnFromGraveyard',
      spec: { graveyard: { filter: {}, whose: 'you' }, min: 1, max: 1 },
      destination: 'hand',
    });

  // Tokens
  if (
    (match = v.match(
      new RegExp(
        `^create (${N}) (tapped )?(Treasure|Food|Clue|Blood|Map|Gold|Powerstone|Junk) tokens?$`,
        'i',
      ),
    ))
  ) {
    const name = cap(match[3].toLowerCase());
    return wrap({
      op: 'token',
      amount: toNum(match[1]),
      token: {
        name,
        colors: [],
        types: ['Artifact'],
        subtypes: [name],
        keywords: [],
        text: TOKEN_TEXT[name],
      },
      tapped: !!match[2] || name === 'Powerstone',
      who,
    });
  }
  if (/^investigate$/i.test(v))
    return [
      {
        op: 'token',
        amount: n1(1),
        token: {
          name: 'Clue',
          colors: [],
          types: ['Artifact'],
          subtypes: ['Clue'],
          keywords: [],
          text: TOKEN_TEXT.Clue,
        },
        who: 'you',
      },
    ];
  if (
    (match = v.match(
      new RegExp(
        `^create (${N}|a number of) (tapped )?(\\d+|X)\\/(\\d+|X) ((?:(?:white|blue|black|red|green|colorless)(?:, | and |,? and )?)+) ((?:[A-Z][\\w'-]+ ?)+)((?:artifact |enchantment )*)creature tokens?(?: with ([a-z, ]+?))?( that(?:'s| are) (?:tapped and )?attacking)?(?: for each (.+)| equal to (.+)|, where X is (.+))?$`,
        'i',
      ),
    ))
  ) {
    const kw = match[8] ? kwList(match[8]) : [];
    let amount: Amount | null = match[1] === 'a number of' ? null : toNum(match[1]);
    if (match[10]) {
      const filter = parseFilter(match[10]);
      amount = filter && { kind: 'count', filter };
    }
    if (match[11]) amount = numExpr(match[11], context);
    if (match[12]) amount = match[1].toLowerCase() === 'x' ? numExpr(match[12], context) : null;
    if (kw && amount && !/x/i.test(match[3] + match[4])) {
      const words = match[6].trim().split(/\s+/);
      const subs = words.filter((w) => /^[A-Z]/.test(w));
      const extra = [...words.filter((w) => /^[a-z]/.test(w)), ...match[7].trim().split(/\s+/)]
        .filter(Boolean)
        .map(cap);
      return wrap({
        op: 'token',
        amount,
        token: {
          name: subs.join(' '),
          power: +match[3],
          toughness: +match[4],
          colors: Object.keys(COLOR)
            .filter((k) => match![5].toLowerCase().includes(k))
            .map((k) => COLOR[k]),
          types: [...extra, 'Creature'],
          subtypes: subs,
          keywords: kw,
        },
        tapped: !!match[2] || !!match[9],
        attacking: !!match[9],
        who,
      });
    }
  }

  // Damage
  if (
    (match = text.match(
      new RegExp(
        `^(?:(~|it|that creature|this creature) )?deals? (${N}) damage divided as you choose among (?:any number of|one, two, or three|one or two|up to ${N}) targets?(?: creatures?)?$`,
        'i',
      ),
    ))
  ) {
    const cr = /creatures?$/i.test(text);
    return [
      {
        op: 'damage',
        amount: toNum(match[2]),
        divided: true,
        to: {
          sel: 'target',
          spec: {
            filter: { types: cr ? ['Creature'] : ['Creature', 'Planeswalker'] },
            players: cr ? undefined : 'any',
            min: 1,
            max: 9,
          },
        },
      },
    ];
  }
  if (
    (match = text.match(
      new RegExp(
        `^(?:(~|it|that creature|enchanted creature|equipped creature) )?deals? (?:(${N}) damage|damage equal to (.+?)) to (.+?)(?:, where X is (.+)| for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    const src = match[1]?.toLowerCase();
    const from: Reference =
      !src || src === '~'
        ? 'self'
        : src === 'it'
          ? context.it === 'target'
            ? 'first'
            : context.it
          : /enchanted|equipped/.test(src)
            ? 'attached'
            : context.it === 'target'
              ? 'first'
              : context.it;
    let amount: Amount | null = match[2] ? toNum(match[2]) : numExpr(match[3], { ...context, it: from });
    if (match[5]) amount = numExpr(match[5], { ...context, it: from });
    if (match[6]) {
      const filter = parseFilter(match[6]);
      amount =
        filter && match[2]
          ? { kind: 'count', filter, times: NUMS[match[2].toLowerCase()] ?? +match[2] }
          : null;
    }
    const to = match[4];
    if (amount) {
      if (
        /^(each opponent|each player|you|that player|each other player|its controller|that creature's controller|defending player)$/i.test(
          to,
        )
      )
        return [{ op: 'damage', amount, from, to: { sel: 'who', who: whoOf(to) } }];
      const both = to.match(/^each (.+?) and each (opponent|player)$/i);
      if (both) {
        const filter = parseFilter(both[1]);
        if (filter)
          return [
            { op: 'damage', amount, from, to: { sel: 'all', filter } },
            {
              op: 'damage',
              amount,
              from,
              to: { sel: 'who', who: both[2] === 'player' ? 'each' : 'eachOpponent' },
            },
          ];
      }
      const split = to.match(new RegExp(`^(.+?) and (${N}) damage to (.+)$`, 'i'));
      if (split) {
        const a = parseSel(split[1], context) ?? null,
          b = clause(`deals ${split[2]} damage to ${split[3]}`, context);
        if (a && b) {
          setIt(a);
          return [{ op: 'damage', amount, from, to: a }, ...b];
        }
      }
      const sel = setIt(parseSel(to, context));
      if (sel) return [{ op: 'damage', amount, from, to: sel }];
    }
  }
  if ((match = text.match(/^target creature you control deals damage equal to its power to (target .+)$/i))) {
    const spec = parseTarget(match[1]);
    if (spec)
      return [
        {
          op: 'pick',
          to: { sel: 'target', spec: { filter: { types: ['Creature'], controller: 'you' }, min: 1, max: 1 } },
        },
        {
          op: 'damage',
          amount: { kind: 'stat', stat: 'power', of: 'first' },
          from: 'first',
          to: { sel: 'target', spec },
        },
      ];
  }
  if ((match = text.match(/^(~|it|target creature you control) fights (.+)$/i))) {
    const spec = parseTarget(match[2]);
    if (spec) {
      if (/^target/i.test(match[1]))
        return [
          {
            op: 'pick',
            to: {
              sel: 'target',
              spec: { filter: { types: ['Creature'], controller: 'you' }, min: 1, max: 1 },
            },
          },
          { op: 'fight', fighter: 'first', to: { sel: 'target', spec } },
        ];
      return [
        { op: 'fight', fighter: context.it === 'target' ? 'first' : context.it, to: { sel: 'target', spec } },
      ];
    }
  }

  // Permanents
  if ((match = v.match(/^(destroy|exile|tap|untap|gain control of) (.+)$/i)) && (!subj || who === 'you')) {
    const op = match[1].toLowerCase();
    const sel = parseSel(match[2], context);
    if (sel && !(op === 'gain control of' && sel.sel !== 'target')) {
      setIt(sel);
      return wrap({ op: op === 'gain control of' ? 'steal' : (op as 'destroy'), to: sel });
    }
  }
  if ((match = v.match(/^return (.+?) to (?:its owner's hand|their owners' hands|their owner's hand)$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return wrap({ op: 'bounce', to: sel });
  }
  if ((match = v.match(/^put (target .+?) on (?:top|the bottom) of its owner's library$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return [{ op: 'tuck', to: sel }];
  }
  if (
    (match = v.match(
      new RegExp(
        `^put (${N}) ([+-]\\d\\/[+-]\\d|loyalty|charge|[a-z]+) counters? on (.+?)(?: for each (.+))?$`,
        'i',
      ),
    ))
  ) {
    const sel = setIt(parseSel(match[3], context));
    let amount: Amount | null = toNum(match[1]);
    if (match[4]) {
      const filter = parseFilter(match[4]);
      amount = filter && { kind: 'count', filter };
    }
    if (sel && amount) return wrap({ op: 'counters', amount, kind: match[2].toLowerCase(), to: sel });
  }
  if (
    (match = text.match(
      /^(.+?) (?:gets?|get) ([+-])(\d+|X)\/([+-])(\d+|X)(?: and (?:gains?|gain) ([a-z, ]+?))? until end of turn(?:, where X is (.+)| for each (.+))?$/i,
    ))
  ) {
    const sel = setIt(parseSel(match[1], context) ?? wrapAll(plural(match[1])));
    let amount: Amount | null = toNum(match[3]),
      t: Amount | null = toNum(match[5]);
    const kw = match[6] ? kwList(match[6]) : [];
    if (match[7]) {
      const x = numExpr(match[7], context);
      if (amount.kind === 'x') amount = x;
      if (t && t.kind === 'x') t = x;
    }
    if (match[8]) {
      const filter = parseFilter(match[8]);
      const g = (q: Amount | null): Amount | null =>
        filter && q?.kind === 'number' ? (q.value ? { kind: 'count', filter, times: q.value } : q) : null;
      amount = g(amount);
      t = g(t);
    }
    if (sel && kw && amount && t)
      return [
        {
          op: 'pump',
          power: amount,
          toughness: t,
          negative: [match[2] === '-', match[4] === '-'],
          keywords: kw,
          to: sel,
        },
      ];
  }
  if ((match = text.match(/^(.+?) (?:gains?|gain) ([a-z, ]+?) until end of turn$/i))) {
    const kw = kwList(match[2]);
    const sel = kw && setIt(parseSel(match[1], context) ?? wrapAll(plural(match[1])));
    if (sel && kw) return [{ op: 'pump', power: n1(0), toughness: n1(0), keywords: kw, to: sel }];
  }
  if ((match = text.match(/^(.+?) can't be blocked this turn$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return [{ op: 'pump', power: n1(0), toughness: n1(0), keywords: ['unblockable'], to: sel }];
  }
  if ((match = text.match(/^(target .+?|up to one target .+?) can't block this turn$/i))) {
    const sel = setIt(parseSel(match[1], context));
    if (sel) return [{ op: 'pump', power: n1(0), toughness: n1(0), keywords: ['cantblock'], to: sel }];
  }
  if (
    (match = text.match(
      new RegExp(`^counter target (.*?)spell(?: unless its controller pays \\{(\\d+)\\})?$`, 'i'),
    ))
  ) {
    const filter = match[1].trim() ? parseFilter(match[1]) : {};
    if (filter)
      return [
        { op: 'counter', spec: { spell: filter, min: 1, max: 1 }, unless: match[2] ? +match[2] : undefined },
      ];
  }
  if ((match = text.match(/^monstrosity (\d+)$/i)))
    return [{ op: 'counters', amount: n1(+match[1]), kind: '+1/+1', to: { sel: 'ref', ref: 'self' } }];
  if ((match = v.match(/^add (.+)$/i))) {
    const u = manaUnits(match[1]);
    if (u) return [{ op: 'mana', units: u }];
  }
  if (/^proliferate$/i.test(v)) return [{ op: 'proliferate' }];
  if (/^you win the game$/i.test(text)) return [{ op: 'win' }];
  if (/^(?:you )?take an extra turn after this one$/i.test(text)) return [{ op: 'extraTurn' }];
  if (
    /^after this (?:main )?phase, there is an additional combat phase(?: followed by an additional main phase)?$/i.test(
      text,
    )
  )
    return [{ op: 'extraCombat' }];
  if (/^play an additional land this turn$/i.test(v)) return [{ op: 'extraLand' }];
  return null;
}
const wrapAll = (filter: Filter | null): Selector | null =>
  filter && (filter.types || filter.subtypes || filter.token !== undefined) ? { sel: 'all', filter } : null;

/** A pronoun that can't be tied to one card for certain makes the clause unknown. Asking is better than guessing. */
function clause(text: string, context: Ctx): Effect[] | null {
  const own =
    /^(?:you )?(?:search|create|creates|target|return target|exile target)\b|\btarget\b.*\b(?:it|its|that)\b/i.test(
      text.trim(),
    );
  if (
    !own &&
    (context.lost
      ? /\b(?:it|its|them|they|those|that (?:creature|permanent|artifact|token|card|land)(?:'s)?)\b/i.test(
          text,
        )
      : context.it === 'self' && /\bthat (?:creature|permanent|artifact|land)\b/i.test(text))
  )
    return null;
  const effects = clauseOf(text, context);
  if (effects)
    for (const effect of effects) {
      if (effect.op === 'token' || effect.op === 'sacrifice' || effect.op === 'search') context.lost = true;
      else if ('to' in effect && effect.to?.sel === 'target') context.lost = false;
    }
  return effects;
}
function parts(text: string, context: Ctx): Effect[] | null {
  const save = { lost: false, ...context };
  const whole = clause(text, context);
  if (whole) return whole;
  Object.assign(context, save);
  for (const sep of [/,? then /gi, /,? and /gi, /, /g]) {
    for (const m of text.matchAll(sep)) {
      const a = clause(text.slice(0, m.index), context);
      if (!a) {
        Object.assign(context, save);
        continue;
      }
      const b = parts(text.slice(m.index! + m[0].length), context);
      if (b) return [...a, ...b];
      Object.assign(context, save);
    }
  }
  return null;
}

/** A run of sentences. Unknown sentences become manual steps; if later text depends on them, the whole thing does. */
export function parseEffects(
  text: string,
  trigger = false,
  item: Reference = 'self',
): { effects: Effect[]; ready: boolean } {
  const bullets = text.split('\n• ');
  if (bullets.length > 1 && !/\bat random\b/i.test(bullets[0])) {
    const match = bullets[0].match(
      /^(.*?)choose (one or both|one or more|up to one|up to two|one|two|three)\b[^—]*—?\s*$/is,
    );
    if (match) {
      const head = match[1].trim() ? parseEffects(match[1], trigger, item) : { effects: [], ready: true };
      const modes = bullets.slice(1).map((b) => {
        const t = b.replace(/^[^—]{1,40} — /, '').trim();
        return { text: b.trim(), effects: parseEffects(t, trigger, item).effects };
      });
      const w = match[2].toLowerCase();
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
  const context: Ctx = { it: item, who: 'you', text, trigger };
  const out: Effect[] = [];
  let ready = true;
  let failed = false;
  const sentences = text
    .replace(/\n/g, ' ')
    .split(/(?<=\.)\s+(?=[A-Z~{])/)
    .map((x) => x.trim())
    .filter(Boolean);
  for (const text of sentences) {
    let match: RegExpMatchArray | null;
    context.who = 'you';
    if (
      (match =
        text.match(/^You may exert ~ as it attacks$/i) ?? text.match(/^You may exert ~ as it attacks\.$/i))
    ) {
      out.push({
        op: 'may',
        effects: [{ op: 'exert', to: { sel: 'ref', ref: 'self' } }],
        text: 'Exert it? It hits harder now but stays tapped on your next untap step.',
      });
      continue;
    }
    if ((match = text.match(/^(?:If|When) you do, (.+)$/i)) && out.at(-1)?.op === 'may') {
      const sub = parts(cleanup(match[1]), context);
      const last = out.at(-1) as Extract<Effect, { op: 'may' }>;
      if (sub) {
        last.effects = [...last.effects, ...sub];
        continue;
      }
      last.effects = [...last.effects, { op: 'manual', text: match[1] }];
      ready = false;
      continue;
    }
    if (
      (match = text.match(/^you may (.+)$/i)) ||
      (match = text.match(/^(?:its controller|that player) may (search .+)$/i) as null)
    ) {
      const own = /^you/i.test(text);
      const sub = parts(own ? cleanup(match![1]) : cleanup(text.replace(' may ', ' ')), context);
      if (sub) {
        if (own) out.push({ op: 'may', effects: sub, text: cap(match![1]) });
        else out.push(...sub);
        continue;
      }
    } else {
      const effects = parts(cleanup(text), context);
      if (effects) {
        out.push(...effects);
        continue;
      }
    }
    if (/^(Activate|This ability costs|Spend this mana|Cast this spell only)/i.test(text)) continue;
    out.push({ op: 'manual', text });
    ready = false;
    if (
      failed ||
      /\b(if|instead|unless|would|this way|those|repeat|copy|until)\b/i.test(text) ||
      (sentences.length > 1 &&
        /\b(that|it|them|they)\b/i.test(sentences.slice(sentences.indexOf(text) + 1).join(' ')))
    )
      failed = true;
  }
  if (failed) return { effects: [{ op: 'manual', text }], ready: false };
  return { effects: out, ready };
}
const cleanup = (text: string) =>
  text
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

export function manaUnits(text: string): string[][] | null {
  text = text.trim().replace(/\.$/, '');
  let match: RegExpMatchArray | null;
  if (/^(\{[WUBRGC]\})+$/.test(text)) return symbols(text).map((x) => [x]);
  if (/^\{[WUBRGC]\}(?:(?:, | or |, or )\{[WUBRGC]\})+$/.test(text)) return [symbols(text)];
  if (/^one mana of any (?:color|type) (?:in your commander's color identity)$/i.test(text)) return [['ID']];
  if (/^one mana of any (?:color|type) that a land an opponent controls could produce$/i.test(text))
    return [['OPP']];
  if (/^one mana of any (?:color|type) that a land you control could produce$/i.test(text)) return [['ID']];
  if (/^one mana of any color$/i.test(text)) return [['W', 'U', 'B', 'R', 'G']];
  if ((match = text.match(/^(two|three) mana (?:of any one color|in any combination of colors)$/i)))
    return Array.from({ length: NUMS[match[1].toLowerCase()] }, () => ['W', 'U', 'B', 'R', 'G']);
  if ((match = text.match(/^(two|three) mana in any combination of (.+)$/i))) {
    const u = symbols(match[2]);
    if (u.length) return Array.from({ length: NUMS[match[1].toLowerCase()] }, () => u);
  }
  return null;
}

function parseCost(text: string): Cost | null {
  const cost: Cost = { mana: [] };
  for (const p of text.split(/, (?![^{]*\})/).map((x) => x.trim())) {
    let match: RegExpMatchArray | null;
    if (/^(\{[^}]+\})+$/.test(p)) {
      for (const x of symbols(p)) {
        if (x === 'T') cost.tap = true;
        else if (x === 'Q') return null;
        else cost.mana.push(x);
      }
    } else if (/^sacrifice ~$/i.test(p) || /^sacrifice this \w+$/i.test(p)) cost.sacrificeSelf = true;
    else if ((match = p.match(new RegExp(`^sacrifice (${N}|another) (.+)$`, 'i')))) {
      const filter = parseFilter(match[2]);
      if (!filter) return null;
      if (/another/i.test(match[1])) filter.other = true;
      cost.sacrifice = filter;
      cost.sacrificeCount = /another/i.test(match[1]) ? 1 : (NUMS[match[1].toLowerCase()] ?? +match[1]);
    } else if ((match = p.match(/^pay (\d+) life$/i))) cost.life = +match[1];
    else if ((match = p.match(new RegExp(`^discard (${N}) cards?$`, 'i'))))
      cost.discard = NUMS[match[1].toLowerCase()] ?? +match[1];
    else return null;
  }
  return cost;
}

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

function parseTrigger(line: string): Trigger | null {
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

function parseStatic(line: string, script: Script): boolean {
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

const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseScript(name: string, typeLine: string, text: string): Script {
  const script: Script = {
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

  if (/^Battle\b/.test(typeLine)) script.unread.push('Battles can be attacked, and flip over when defeated.');
  const spell: string[] = [];
  for (const raw of lines) {
    let match: RegExpMatchArray | null;
    const limit = raw.match(/\b(?:Cast this spell only|This ability costs)[^.]*\./i);
    if (limit) script.unread.push(limit[0]);
    if (/^(?:Max speed|Boast|Solved|Visit|Forecast|Companion|Kicker|Squad|Reconfigure)\b.* — /.test(raw)) {
      script.unread.push(raw);
      continue;
    } // keywords with rules of their own, not just a label
    const ever = /^(?:Exhaust|Power-up) — /.test(raw);
    if (/^Power-up/.test(raw)) script.unread.push('Power-up costs less on the turn this enters.');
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
      let found: RegExpMatchArray | null;
      if (
        (found = l.match(
          /^protection from (white|blue|black|red|green)(?: and from (white|blue|black|red|green))?$/,
        ))
      ) {
        later.push(() => {
          script.protection.push(COLOR[found![1]]);
          if (found![2]) script.protection.push(COLOR[found![2]]);
        });
        return true;
      }
      if ((found = l.match(/^toxic (\d+)$/))) {
        later.push(() => (script.toxic = (script.toxic ?? 0) + +found![1]));
        return true;
      }
      if ((found = l.match(/^ward \{(\d+)\}$/))) {
        later.push(() => (script.ward = +found![1]));
        return true;
      }
      return false;
    });
    if (okKw) {
      script.keywords.push(...kws);
      later.forEach((f) => f());
      continue;
    }
    if ((match = line.match(/^Enchant (.+)$/i)) && /Aura/.test(typeLine)) {
      const filter = match[1] === 'player' ? null : parseFilter(match[1]);
      if (filter) script.enchant = { filter, min: 1, max: 1 };
      else script.unread.push(raw);
      continue;
    }
    if ((match = line.match(/^Equip (\{.+\})$/i) ?? line.match(/^Equip—(.+)$/i))) {
      const cost = parseCost(match[1].replace(/\.$/, ''));
      if (cost) {
        script.activated.push({
          text: raw,
          label: 'Equip',
          cost,
          sorcerySpeed: true,
          effects: [
            {
              op: 'attach',
              to: {
                sel: 'target',
                spec: { filter: { types: ['Creature'], controller: 'you' }, min: 1, max: 1 },
              },
            },
          ],
        });
        continue;
      }
    }
    if ((match = line.match(/^Cycling (\{.+\})$/i))) {
      script.activated.push({
        text: raw,
        label: 'Cycle',
        zone: 'hand',
        cost: { mana: symbols(match[1]), discard: -1 },
        effects: [{ op: 'draw', amount: n1(1), who: 'you' }],
      });
      continue;
    }
    if ((match = line.match(/^Crew (\d+)$/i))) {
      script.activated.push({
        text: raw,
        label: `Crew ${match[1]}`,
        cost: { mana: [] },
        effects: [{ op: 'crew', amount: +match[1] }],
      });
      continue;
    }
    if ((match = line.match(/^Flashback |^Kicker |^Overload |^Buyback /i))) {
      script.unread.push(raw);
      continue;
    }
    // Triggers
    if (/^(When|Whenever|At the beginning)/.test(line)) {
      const trigger = parseTrigger(line);
      if (trigger) {
        script.triggers.push(trigger);
        for (const e of (trigger as Trigger & { extra?: TriggerOn[] }).extra ?? [])
          script.triggers.push({ ...trigger, on: e });
      } else script.unread.push(raw);
      continue;
    }
    if (/^You may exert ~ as it attacks/i.test(line)) {
      const r = parseEffects(line, true);
      script.triggers.push({ on: 'attacks', subject: 'self', text: raw, ...r });
      continue;
    }
    // Loyalty
    if (isPw && (match = line.match(/^([+-]?\d+|-X): (.+)$/s))) {
      if (match[1] === '-X') {
        script.unread.push(raw);
        continue;
      }
      script.activated.push({
        text: raw,
        label: match[1],
        cost: { mana: [], loyalty: +match[1] },
        sorcerySpeed: true,
        oncePerTurn: true,
        effects: parseEffects(match[2]).effects,
      });
      continue;
    }
    // Activated: "cost: effect"
    if (!isSpell && (match = line.match(/^([^:"“]+): (.+)$/s))) {
      const cost = parseCost(match[1]);
      let body = match[2];
      if (!cost) {
        script.unread.push(raw);
        continue;
      }
      const found = body.match(/^Add ([^.]+)\.?(.*)$/s);
      const units = found && manaUnits(found[1]);
      if (units) {
        const pain = found![2].match(/~ deals (\d) damage to you/i);
        script.mana.push({ units, cost, pain: pain ? +pain[1] : cost.life });
        let rest = found![2].replace(/~ deals \d damage to you\.?/i, '').trim();
        const ability = script.mana.at(-1)!;
        const inner = rest.match(
          new RegExp(`^Activate only if you control (?:(${N}) or more|an?) (.+?)\\.?$`, 'i'),
        );
        const filter = inner && parseFilter(inner[2].replace(/ or an? /g, ' or '));
        if (filter) {
          filter.controller = 'you';
          ability.requires = { filter, min: inner![1] ? (NUMS[inner![1].toLowerCase()] ?? +inner![1]) : 1 };
          rest = '';
        }
        if (/^Activate/i.test(rest)) {
          script.mana.pop();
          script.unread.push(raw);
        } else if (rest) script.unread.push(rest);
        continue;
      }
      const sorcery = /Activate only as a sorcery/i.test(body),
        once = /Activate only once each turn/i.test(body);
      body = body.replace(
        /\s*Activate only (as a sorcery|once each turn|as a sorcery and only once each turn)\.?/gi,
        '',
      );
      if (/Activate (this ability )?only/i.test(body)) {
        script.unread.push(raw);
        continue;
      }
      script.activated.push({
        text: raw,
        cost,
        sorcerySpeed: sorcery,
        oncePerTurn: once,
        ...(ever && { onceEver: ever }),
        effects: parseEffects(body).effects,
      });
      continue;
    }
    if (parseStatic(line, script)) continue;
    if (isSpell) {
      spell.push(line);
      continue;
    }
    script.unread.push(raw);
  }
  if (spell.length) script.spell = spell.flatMap((l) => parseEffects(l).effects);
  if (!script.mana.length)
    for (const [b, c] of [
      ['Plains', 'W'],
      ['Island', 'U'],
      ['Swamp', 'B'],
      ['Mountain', 'R'],
      ['Forest', 'G'],
    ])
      if (/Land/.test(typeLine) && new RegExp(`—.*\\b${b}\\b`).test(typeLine))
        script.mana.push({ units: [[c]], cost: { mana: [], tap: true } });
  if (script.keywords.includes('dethrone'))
    script.triggers.push({
      on: 'attacks',
      subject: 'self',
      text: 'Dethrone: attacking the player with the most life puts a +1/+1 counter on it.',
      condition: { mostLife: true },
      ready: true,
      effects: [{ op: 'counters', amount: n1(1), kind: '+1/+1', to: { sel: 'ref', ref: 'self' } }],
    });
  if (script.keywords.includes('prowess'))
    script.triggers.push({
      on: 'cast',
      turn: 'you',
      subject: { notTypes: ['Creature'] },
      text: 'Prowess: gets +1/+1 this turn.',
      ready: true,
      effects: [
        { op: 'pump', power: n1(1), toughness: n1(1), keywords: [], to: { sel: 'ref', ref: 'self' } },
      ],
    });
  return script;
}
