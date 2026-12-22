import path from 'node:path';
import { createDecks } from './decks.mjs';
import { createPrecons } from './precons.mjs';
import { readFileSync } from 'node:fs';
import { createRules } from './rules.mjs';
import { createScryfall } from './scryfall.mjs';

/** This computer, or a Tailscale address that forwards to it. Anything else is refused, so other websites can't reach in. */
export const okHost = (h = '') =>
  /^(localhost|127\.0\.0\.1|[a-z0-9-]+\.[a-z0-9-]+\.ts\.net)(:\d+)?$/i.test(h);
export function createApi(root, { fetchFn } = {}) {
  const dir = path.join(root, '.card-cache');
  const data = JSON.parse(readFileSync(new URL('../src/data/rules.json', import.meta.url), 'utf8'));
  const parts = [
    createRules({ dir, data, fetchFn }),
    createDecks({ file: path.join(root, '.data', 'decks.json') }),
    createPrecons({ dir, fetchFn }),
    createScryfall({ dir, fetchFn }),
  ];
  return async (req, res) => {
    for (const p of parts) if (await p(req, res)) return true;
    return false;
  };
}
