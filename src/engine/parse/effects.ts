// Reads whole sentences and paragraphs, and decides which parts have to be done by hand.
import type { Effect, Reference } from '../types.ts';
import type { Ctx } from './amounts.ts';
import { clauseOf } from './clauses.ts';
import { cap } from './words.ts';

/** A pronoun that can't be tied to one card for certain makes the clause unknown. Asking is better than guessing. */
export function clause(text: string, context: Ctx): Effect[] | null {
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
