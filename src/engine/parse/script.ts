// Reads a whole card, line by line. This is the way in.
import type { ManaAbility, Script } from '../types.ts';
import { manaUnits, parseCost, symbols } from './costs.ts';
import { parseEffects } from './effects.ts';
import { parseFilter } from './filters.ts';
import { parseStatic } from './statics.ts';
import { parseTriggers } from './triggers.ts';
import {
  COLORS_BY_NAME,
  KEYWORDS,
  NUMBER,
  capitalize,
  escapeRegExp,
  fixed,
  pattern,
  toCount,
} from './words.ts';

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
  const spellText: string[] = [];
  if (/^Battle\b/.test(typeLine)) script.unread.push('Battles can be attacked, and flip over when defeated.');

  let level = 1;
  for (const raw of splitLines(useTilde(name, typeLine, text))) {
    const next = typeLine.includes('Class') && raw.match(CLASS_LEVEL);
    if (next) {
      level = readLevel(next, script);
      continue;
    }
    if (level > 1) {
      readAtLevel(name, typeLine, raw, level, script);
      continue;
    }
    noteLimits(raw, script);
    if (HAS_ITS_OWN_RULES.test(raw)) {
      script.unread.push(raw);
      continue;
    }
    const line = raw.replace(ABILITY_WORD, '');
    const read = LINE_READERS.some((reader) => reader({ raw, line, typeLine, script }));
    if (read) continue;
    if (isSpell) spellText.push(line);
    else script.unread.push(raw);
  }
  script.spell = spellText.flatMap((line) => parseEffects(line).effects);
  readOverload(spellText, script);
  addBasicLandMana(typeLine, script);
  addKeywordTriggers(script);
  return script;
}

// ---- Classes ----

const CLASS_LEVEL = /^((?:\{[^}]+\})+): Level (\d+)$/;

/** "{1}{R}: Level 2" */
function readLevel([raw, price, number]: RegExpMatchArray, script: Script): number {
  const level = +number;
  script.topLevel = level;
  script.activated.push({
    text: raw,
    label: `Level ${level}`,
    cost: { mana: symbols(price) },
    sorcerySpeed: true,
    level: level - 1,
    effects: [{ op: 'levelUp', level }],
  });
  return level;
}

/** The lines under a level only work once the Class has reached it. */
function readAtLevel(name: string, typeLine: string, line: string, level: number, script: Script) {
  const part = parseScript(name, typeLine.replace('Class', ''), line);
  for (const kind of ['triggers', 'activated', 'statics'] as const)
    script[kind].push(...(part[kind].map((ability) => ({ ...ability, level })) as never[]));
  script.unread.push(...part.unread);
  // Nothing else can wait for a level.
  if (part.mana.length || part.keywords.length) script.unread.push(line);
}

/** Overload changes "target" to "each". */
function readOverload(spellText: string[], script: Script) {
  if (!script.overload) return;
  const parsed = spellText.map((line) => parseEffects(line.replace(/\btarget\b/gi, 'each')));
  script.overload.effects = parsed.flatMap(({ effects }) => effects);
  if (parsed.every(({ ready }) => ready)) return;
  script.overload = undefined;
  script.unread.push('Overload');
}

// ---- Getting the text ready ----

/** Drops reminder text, and writes "~" wherever the card talks about itself. */
function useTilde(name: string, typeLine: string, text: string): string {
  let result = text
    .replace(/\s*\([^()]*\)/g, '')
    .replace(/[−–](?=\d)/g, '-')
    // Not inside other words: a card called "Tox" shouldn't change "Toxic".
    .replace(new RegExp(`(?<![\\w'-])${escapeRegExp(name)}(?![\\w-])`, 'g'), '~');
  const shortName = name.split(/,| of the /)[0];
  if (/Legendary/.test(typeLine) && shortName.length > 2)
    result = result.replace(new RegExp(`\\b${escapeRegExp(shortName)}\\b`, 'g'), '~');
  // "It" is only sure to be this card when the sentence is about nothing else.
  result = result.replace(/^(When(?:ever)? ~ .*\bshares? a creature type with) it\b/gm, '$1 ~');
  const choosesType = /\bchoose a creature type\.?(?=\s|$)/im.test(result);
  if (choosesType && !/additional cost[^.]*choose a creature type/i.test(result))
    // Other cards choose a card type or a color, so it helps to say which kind this is.
    result = result.replace(/\bof (?:the chosen|that) type\b/gi, 'of the chosen creature type');
  return result.replace(
    /\bthis (creature|artifact|land|enchantment|equipment|aura|vehicle|token|permanent|planeswalker|class|saga)\b/gi,
    '~',
  );
}

/** One ability per line. Bullet points stay with the "Choose one" above them. */
function splitLines(text: string): string[] {
  const lines: string[] = [];
  for (const line of text.split('\n').map((piece) => piece.trim())) {
    if (!line) continue;
    if (line.startsWith('•') && lines.length) lines[lines.length - 1] += '\n' + line;
    else lines.push(line);
  }
  return lines;
}

/** Keywords that look like a label but change how the ability works, so they're done by hand. */
const HAS_ITS_OWN_RULES =
  /^(?:Max speed|Boast|Solved|Visit|Forecast|Companion|Kicker|Squad|Reconfigure)\b.* — /;

/** Labels with no rules meaning, such as "Landfall — ". */
const ABILITY_WORD = /^(?!(?:Choose|Equip|Ward|Cycling)\b)[A-Z][\w'’!, -]{2,40} — (?=[A-Z{])/;

/** Restrictions the engine doesn't enforce. The player gets told about them. */
function noteLimits(raw: string, script: Script) {
  const limit = raw.match(/\b(?:Cast this spell only|This ability costs)[^.]*\./i);
  if (limit) script.unread.push(limit[0]);
  if (raw.startsWith('Power-up')) script.unread.push('Power-up costs less on the turn this enters.');
}

// ---- One reader per kind of line ----

interface Line {
  /** The line as printed, apart from "~" for the card's name. */
  raw: string;
  /** The same line without its ability word. */
  line: string;
  typeLine: string;
  script: Script;
}
/** Returns true once the line is dealt with, even if that means adding it to `unread`. */
type LineReader = (line: Line) => boolean;

const CHAPTERS: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };

/** "I, II — Create a token": a trigger for each lore counter that starts this chapter. */
const readChapter: LineReader = ({ raw, typeLine, script }) => {
  const match = typeLine.includes('Saga') && raw.match(/^([IV]+(?:, [IV]+)*) — (.+)$/s);
  if (!match) return false;
  const [, numerals, body] = match;
  const { effects, ready } = parseEffects(body.replace(ABILITY_WORD, ''), true);
  for (const numeral of numerals.split(', ')) {
    const nth = CHAPTERS[numeral];
    script.lastChapter = Math.max(script.lastChapter ?? 0, nth);
    const text = `Chapter ${numeral} — ${body}`;
    script.triggers.push({
      on: 'counterReached',
      counter: 'lore',
      nth,
      subject: 'self',
      text,
      effects,
      ready,
    });
  }
  return true;
};

/** "Flying, first strike, ward {2}" */
const readKeywordLine: LineReader = ({ line, script }) => {
  const additions: (() => void)[] = [];
  const allKnown = line
    .replace(/\.$/, '')
    .split(/[,;] (?![^{]*\})/)
    .every((item) => {
      const word = item.trim().toLowerCase();
      const protection = word.match(
        /^protection from (white|blue|black|red|green)(?: and from (white|blue|black|red|green))?$/,
      );
      const toxic = word.match(/^toxic (\d+)$/);
      const ward = word.match(/^ward \{(\d+)\}$/);
      if (KEYWORDS.includes(word)) additions.push(() => script.keywords.push(word));
      else if (protection)
        additions.push(() => {
          const colors = protection.slice(1).filter(Boolean);
          script.protection.push(...colors.map((color) => COLORS_BY_NAME[color]));
        });
      else if (toxic) additions.push(() => (script.toxic = (script.toxic ?? 0) + +toxic[1]));
      else if (ward) additions.push(() => (script.ward = +ward[1]));
      else return false;
      return true;
    });
  if (allKnown) for (const add of additions) add();
  return allKnown;
};

const readEnchant: LineReader = ({ raw, line, typeLine, script }) => {
  const what = line.match(/^Enchant (.+)$/i)?.[1];
  if (!what || !typeLine.includes('Aura')) return false;
  const whom = what.match(/^(player|opponent)$/i)?.[1].toLowerCase();
  if (whom) {
    script.enchant = { players: whom === 'player' ? 'any' : 'opponent', min: 1, max: 1 };
    return true;
  }
  const filter = parseFilter(what);
  if (filter) script.enchant = { filter, min: 1, max: 1 };
  else script.unread.push(raw);
  return true;
};

const readEquip: LineReader = ({ raw, line, script }) => {
  const price = line.match(/^Equip (\{.+\})$/i) ?? line.match(/^Equip—(.+)$/i);
  const cost = price && parseCost(price[1].replace(/\.$/, ''));
  if (!cost) return false;
  const yourCreature = { filter: { types: ['Creature'], controller: 'you' as const }, min: 1, max: 1 };
  script.activated.push({
    text: raw,
    label: 'Equip',
    cost,
    sorcerySpeed: true,
    effects: [{ op: 'attach', to: { sel: 'target', spec: yourCreature } }],
  });
  return true;
};

const readCycling: LineReader = ({ raw, line, script }) => {
  const price = line.match(/^Cycling (\{.+\})$/i)?.[1];
  if (!price) return false;
  script.activated.push({
    text: raw,
    label: 'Cycle',
    zone: 'hand',
    cost: { mana: symbols(price), discard: -1 },
    effects: [{ op: 'draw', amount: fixed(1), who: 'you' }],
  });
  return true;
};

/** Other places to cast it from. A land's mayhem has no cost. */
const readGraveyardCost: LineReader = ({ line, script }) => {
  const [, keyword, price] = line.match(/^(Mayhem|Flashback)(?: ((?:\{[^}]+\})+))?$/i) ?? [];
  if (!keyword) return false;
  const isMayhem = /mayhem/i.test(keyword);
  if (!price && !isMayhem) return false;
  script[isMayhem ? 'mayhem' : 'flashback'] = symbols(price ?? '');
  return true;
};

const readUnearth: LineReader = ({ raw, line, script }) => {
  const price = line.match(/^Unearth ((?:\{[^}]+\})+)$/i)?.[1];
  if (!price) return false;
  script.activated.push({
    text: raw,
    label: 'Unearth',
    zone: 'graveyard',
    cost: { mana: symbols(price) },
    sorcerySpeed: true,
    effects: [{ op: 'returnSelf', destination: 'battlefield', unearth: true }],
  });
  return true;
};

const readSuspend: LineReader = ({ raw, line, typeLine, script }) => {
  const [, count, price] = line.match(/^Suspend (\d+)—((?:\{[^}]+\})+)$/i) ?? [];
  if (!count) return false;
  script.suspend = true;
  script.activated.push({
    text: raw,
    label: 'Suspend',
    zone: 'hand',
    cost: { mana: symbols(price) },
    sorcerySpeed: !typeLine.includes('Instant'),
    effects: [{ op: 'suspend', amount: +count, self: true }],
  });
  return true;
};

const readCrew: LineReader = ({ raw, line, script }) => {
  const power = line.match(/^Crew (\d+)$/i)?.[1];
  if (!power) return false;
  script.activated.push({
    text: raw,
    label: `Crew ${power}`,
    cost: { mana: [] },
    effects: [{ op: 'crew', amount: +power }],
  });
  return true;
};

const readConvoke: LineReader = ({ line, script }) => {
  if (!/^Convoke$/i.test(line)) return false;
  script.convoke = true;
  return true;
};

const readOverloadCost: LineReader = ({ line, script }) => {
  const price = line.match(/^Overload ((?:\{[^}]+\})+)$/i)?.[1];
  if (!price) return false;
  script.overload = { cost: symbols(price), effects: [] };
  return true;
};

/** Other ways to cast a card are done by hand. */
const readAlternativeCost: LineReader = ({ raw, line, script }) => {
  if (!/^(?:Flashback|Kicker|Overload|Buyback) /i.test(line)) return false;
  script.unread.push(raw);
  return true;
};

const readTrigger: LineReader = ({ raw, line, script }) => {
  if (!/^(When|Whenever|At the beginning)/.test(line)) return false;
  const triggers = parseTriggers(line);
  if (triggers) script.triggers.push(...triggers);
  else script.unread.push(raw);
  return true;
};

const readExert: LineReader = ({ raw, line, script }) => {
  if (!/^You may exert ~ as it attacks/i.test(line)) return false;
  script.triggers.push({ on: 'attacks', subject: 'self', text: raw, ...parseEffects(line, true) });
  return true;
};

const readLoyalty: LineReader = ({ raw, line, typeLine, script }) => {
  const match = typeLine.includes('Planeswalker') && line.match(/^([+-]?\d+|-X): (.+)$/s);
  if (!match) return false;
  const [, change, text] = match;
  if (change === '-X') script.unread.push(raw);
  else
    script.activated.push({
      text: raw,
      label: change,
      cost: { mana: [], loyalty: +change },
      sorcerySpeed: true,
      oncePerTurn: true,
      effects: parseEffects(text).effects,
    });
  return true;
};

const SPEND_ONLY =
  /^Spend this mana only to (?:cast (.+?)(?: or (?:to )?activate (?:an ability|abilities) of (.+?))?|activate (?:an ability|abilities)(?: of (.+?))?)\.?$/i;
const WHEN_SPENT = /^When that mana is spent to cast an? (.*?)spell( .+?)?, (.+)$/i;

/** What the mana may be spent on, or what happens when it is. Returns false if it isn't understood. */
function readSpending(text: string, ability: ManaAbility): boolean {
  const spent = text.match(WHEN_SPENT);
  if (spent) {
    const cast = parseFilter(`${spent[1]} ${spent[2] ?? ''}`);
    const { effects, ready } = parseEffects(capitalize(spent[3]));
    if (!cast || !ready) return false;
    ability.whenSpent = { cast, effects, text };
    return true;
  }
  const only = text.match(SPEND_ONLY);
  if (!only) return false;
  const [, spells, sources, onlySources] = only;
  const words = spells?.match(/^(?:an? )?(.*?)\bspells?( of the chosen creature type)?$/i);
  const cast = words && parseFilter(`${words[1]} ${words[2] ?? ''}`);
  // "a creature or creature card of the chosen type" only repeats itself.
  const users = (sources ?? onlySources ?? '')
    .replace(/^a creature or creature card/i, 'creature')
    .replace(/\bsources?\b/gi, '');
  const use = parseFilter(users);
  if ((spells && !cast) || !use) return false;
  const usesAbilities = !spells || !!sources;
  ability.onlyFor = { ...(cast && { cast }), ...(usesAbilities && { use }) };
  return true;
}

const ONLY_IF_YOU_CONTROL = pattern`^Activate only if you control (?:(${NUMBER}) or more|an?) (.+?)\.?$`;

/** "{T}: Add {G}." and whatever follows it. Returns false if it isn't a mana ability. */
const readManaAbility: LineReader = ({ raw, line, script }) => {
  const [, costText, body] = line.match(COST_AND_EFFECT) ?? [];
  const cost = costText && parseCost(costText);
  const [, mana, after] = body?.match(/^Add ([^.]+)\.?(.*)$/s) ?? [];
  const units = mana && manaUnits(mana);
  if (!cost || !units || cost.life === 'X') return false;
  const fixedLife = cost.life;

  const pain = after.match(/~ deals (\d) damage to you/i)?.[1];
  const rest = after.replace(/~ deals \d damage to you\.?/i, '').trim();
  const condition = rest.match(ONLY_IF_YOU_CONTROL);
  const filter = condition && parseFilter(condition[2].replace(/ or an? /g, ' or '));
  if (condition && filter) {
    filter.controller = 'you';
    const min = condition[1] ? toCount(condition[1]) : 1;
    script.mana.push({ units, cost, pain: pain ? +pain : fixedLife, requires: { filter, min } });
    return true;
  }
  // Better to leave the ability out than to give mana when the card wouldn't.
  if (/^Activate/i.test(rest)) {
    script.unread.push(raw);
    return true;
  }
  const made: ManaAbility = { units, cost, pain: pain ? +pain : fixedLife };
  script.mana.push(made);
  if (rest && !readSpending(rest, made)) script.unread.push(rest);
  return true;
};

const COST_AND_EFFECT = /^([^:"“]+): (.+)$/s;

/** "Cost: effect" */
const readActivated: LineReader = ({ raw, line, script }) => {
  const [, costText, text] = line.match(COST_AND_EFFECT) ?? [];
  if (!costText) return false;
  const cost = parseCost(costText);
  const body = text.replace(
    /\s*Activate only (as a sorcery|once each turn|as a sorcery and only once each turn|during your turn(?=\.|$)|if ~ is attacking)\.?/gi,
    '',
  );
  if (!cost || /Activate (this ability )?only/i.test(body)) {
    script.unread.push(raw);
    return true;
  }
  const { effects } = parseEffects(body);
  script.activated.push({
    text: raw,
    cost,
    sorcerySpeed: /Activate only as a sorcery/i.test(text),
    oncePerTurn: /Activate only once each turn/i.test(text),
    ...(/Activate only during your turn/i.test(text) && { yourTurnOnly: true }),
    ...(/Activate only if ~ is attacking/i.test(text) && { ifAttacking: true }),
    ...(/^(?:Exhaust|Power-up) — /.test(raw) && { onceEver: true }),
    effects,
    ...(effects.some(({ op }) => op === 'returnSelf') && { zone: 'graveyard' }),
  });
  return true;
};

const notOnSpells =
  (reader: LineReader): LineReader =>
  (line) =>
    !/Instant|Sorcery/.test(line.typeLine) && reader(line);

/** Tried in order until one of them recognizes the line. */
const LINE_READERS: LineReader[] = [
  readChapter,
  readKeywordLine,
  readEnchant,
  readEquip,
  readCycling,
  readCrew,
  readGraveyardCost,
  readUnearth,
  readSuspend,
  readConvoke,
  readOverloadCost,
  readAlternativeCost,
  readTrigger,
  readExert,
  readLoyalty,
  notOnSpells(readManaAbility),
  notOnSpells(readActivated),
  ({ line, script }) => parseStatic(line, script),
];

// ---- Things a card can do without saying so ----

const BASIC_LAND_COLORS = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/** 305.6: a land with a basic land type can tap for that color, even if the card doesn't say it. */
function addBasicLandMana(typeLine: string, script: Script) {
  if (script.mana.length || !typeLine.includes('Land')) return;
  const [, subtypes = ''] = typeLine.split('—');
  for (const [type, color] of Object.entries(BASIC_LAND_COLORS))
    if (new RegExp(`\\b${type}\\b`).test(subtypes))
      script.mana.push({ units: [[color]], cost: { mana: [], tap: true } });
}

/** Dethrone and prowess are triggered abilities in disguise. */
function addKeywordTriggers(script: Script) {
  const itself = { sel: 'ref', ref: 'self' } as const;
  if (script.keywords.includes('dethrone'))
    script.triggers.push({
      on: 'attacks',
      subject: 'self',
      text: 'Dethrone: attacking the player with the most life puts a +1/+1 counter on it.',
      condition: { mostLife: true },
      ready: true,
      effects: [{ op: 'counters', amount: fixed(1), kind: '+1/+1', to: itself }],
    });
  if (script.keywords.includes('prowess'))
    script.triggers.push({
      on: 'cast',
      turn: 'you',
      subject: { notTypes: ['Creature'] },
      text: 'Prowess: gets +1/+1 this turn.',
      ready: true,
      effects: [{ op: 'pump', power: fixed(1), toughness: fixed(1), keywords: [], to: itself }],
    });
}
