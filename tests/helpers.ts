import type { RawCard } from '../src/engine/types.ts';
import { define } from '../src/engine/cards.ts';
let k = 0;
/** Small made-up cards keep the rules tests independent of any card database. */
export function card(name: string, type_line: string, o: Partial<RawCard> & { cost?: string; pt?: string; text?: string } = {}): string {
  const [power, toughness] = o.pt?.split('/') ?? []; const mana_cost = o.cost ?? '';
  const color_identity = o.color_identity ?? ['W', 'U', 'B', 'R', 'G'].filter((c) => `${mana_cost}${o.text ?? ''}`.includes(`{${c}}`));
  return define({ id: `t${++k}`, name, type_line, mana_cost, oracle_text: o.text ?? '', power, toughness, cmc: [...mana_cost.matchAll(/\{([^}]+)\}/g)].reduce((a, m) => a + (/^\d+$/.test(m[1]) ? +m[1] : m[1] === 'X' ? 0 : 1), 0), color_identity, legalities: { commander: 'legal' }, ...o }).id;
}
export const land = (n: string, c: string) => card(n, `Basic Land — ${n}`, { text: `({T}: Add {${c}}.)` });
