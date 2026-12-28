// Puts the parts of the server together. Used by `npm start` and by the development server.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createDecks } from './decks.mjs';
import { createMoxfield } from './moxfield.mjs';
import { createPrecons } from './precons.mjs';
import { createRules } from './rules.mjs';
import { createScryfall } from './scryfall.mjs';

/**
 * This computer, or a Tailscale address that forwards to it. Anything else is refused, so other
 * websites can't reach in.
 */
export const isAllowedHost = (host = '') =>
  /^(localhost|127\.0\.0\.1|[a-z0-9-]+\.[a-z0-9-]+\.ts\.net)(:\d+)?$/i.test(host);

/** Returns a function that answers a request and says whether it did. */
export function createApi(root, { fetchFn } = {}) {
  const dir = path.join(root, '.card-cache');
  const rules = JSON.parse(readFileSync(new URL('../src/data/rules.json', import.meta.url), 'utf8'));
  const parts = [
    createRules({ dir, rules, fetchFn }),
    createDecks({ file: path.join(root, '.data', 'decks.json') }),
    createMoxfield({ userAgentFile: path.join(root, '.data', 'moxfield-user-agent.txt'), fetchFn }),
    createPrecons({ dir, fetchFn }),
    createScryfall({ dir, fetchFn }),
  ];
  return async (req, res) => {
    for (const answer of parts) if (await answer(req, res)) return true;
    return false;
  };
}
