// Reads a whole card, line by line. This is the way in.
import type { Script } from '../types.ts';
import { manaUnits, parseCost, symbols } from './costs.ts';
import { parseEffects } from './effects.ts';
import { parseFilter } from './filters.ts';
import { parseStatic } from './statics.ts';
import { parseTriggers } from './triggers.ts';
import { COLORS_BY_NAME, KEYWORDS, NUMBER, escapeRegExp, fixed, pattern, toCount } from './words.ts';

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

  for (const raw of splitLines(useTilde(name, typeLine, text))) {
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
  addBasicLandMana(typeLine, script);
  addKeywordTriggers(script);
  return script;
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
  const filter = what === 'player' ? null : parseFilter(what);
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
  script.mana.push({ units, cost, pain: pain ? +pain : fixedLife });
  if (rest) script.unread.push(rest);
  return true;
};

const COST_AND_EFFECT = /^([^:"“]+): (.+)$/s;

/** "Cost: effect" */
const readActivated: LineReader = ({ raw, line, script }) => {
  const [, costText, text] = line.match(COST_AND_EFFECT) ?? [];
  if (!costText) return false;
  const cost = parseCost(costText);
  const body = text.replace(
    /\s*Activate only (as a sorcery|once each turn|as a sorcery and only once each turn|during your turn(?=\.|$))\.?/gi,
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
  readKeywordLine,
  readEnchant,
  readEquip,
  readCycling,
  readCrew,
  readGraveyardCost,
  readUnearth,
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
