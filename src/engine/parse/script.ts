// Reads a whole card, line by line. This is the way in.
import type { Script, Trigger, TriggerOn } from '../types.ts';
import { manaUnits, parseCost, symbols } from './costs.ts';
import { parseEffects } from './effects.ts';
import { parseFilter } from './filters.ts';
import { parseStatic } from './statics.ts';
import { parseTrigger } from './triggers.ts';
import { COLOR, KEYWORDS, N, NUMS, esc, n1 } from './words.ts';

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
