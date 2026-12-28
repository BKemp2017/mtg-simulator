// Gets a public deck from Moxfield by its link.
// Moxfield only allows apps it has approved, and gives each one a User-Agent to send. Until that's saved in
// .data/moxfield-user-agent.txt nothing is ever requested, and you copy and paste the list instead.
import { readFile } from 'node:fs/promises';
import { pathOf, sendJson } from './http.mjs';

const DECK_ID = /^[A-Za-z0-9_-]{6,40}$/;
const LONGEST_WAIT = 15_000;

export function createMoxfield({ userAgentFile, fetchFn = fetch }) {
  const readUserAgent = async () => (await readFile(userAgentFile, 'utf8').catch(() => '')).trim();

  return async function handle(req, res) {
    if (pathOf(req) !== '/api/moxfield') return false;
    const send = (status, body) => sendJson(res, status, body, { 'Cache-Control': 'no-store' });
    const userAgent = await readUserAgent();
    const id = new URL(req.url, 'http://localhost').searchParams.get('deck');
    if (id === null) return send(200, { approved: userAgent !== '' });
    if (!userAgent) return send(403, { error: "Moxfield hasn't approved this app yet." });
    if (!DECK_ID.test(id)) return send(400, { error: "That isn't a Moxfield deck link." });
    try {
      const response = await fetchFn(`https://api2.moxfield.com/v3/decks/all/${id}`, {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(LONGEST_WAIT),
      });
      if (response.status === 404)
        return send(404, { error: "Moxfield can't find that deck. Make sure it's public or unlisted." });
      if (!response.ok) throw new Error(`Moxfield answered ${response.status}`);
      return send(200, deckFrom(await response.json()));
    } catch (error) {
      console.warn(`[moxfield] ${error.message}`);
      return send(502, { error: "Moxfield didn't share the list. Copy it there and paste it here instead." });
    }
  };
}

/** The same kind of text list a player would paste. */
function deckFrom({ name, boards }) {
  const linesOf = (board) =>
    Object.values(boards?.[board]?.cards ?? {}).map(({ quantity, card }) =>
      [quantity, card.name, card.set && `(${card.set.toUpperCase()})`, card.set && card.cn]
        .filter(Boolean)
        .join(' '),
    );
  const main = linesOf('mainboard');
  if (!main.length) throw new Error('No cards in the answer');
  return { name, text: ['Commander', ...linesOf('commanders'), '', 'Deck', ...main].join('\n') };
}
