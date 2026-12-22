// Saved decks live in one small file here, so the computer and the phone see the same list.
import { readFile } from 'node:fs/promises';
import { saveFile } from './files.mjs';
import { pathOf, readBody, sendJson } from './http.mjs';

const DECK_ID = /^[A-Za-z0-9_-]{1,80}$/;
const LONGEST_DECK = 2_000_000;

export function createDecks({ file }) {
  const read = async () => {
    try {
      const decks = JSON.parse(await readFile(file, 'utf8'));
      return Array.isArray(decks) ? decks : [];
    } catch (error) {
      if (error.code === 'ENOENT') return []; // nothing saved yet
      throw error;
    }
  };

  /** Changes happen one at a time, so two devices saving at once can't overwrite each other. */
  let lastChange = Promise.resolve();
  const change = (edit) => {
    const thisChange = lastChange.then(async () => saveFile(file, JSON.stringify(edit(await read()))));
    lastChange = thisChange.catch(() => {});
    return thisChange;
  };

  const save = (deck) =>
    change((decks) =>
      decks.some(({ id }) => id === deck.id)
        ? decks.map((old) => (old.id === deck.id ? deck : old))
        : [deck, ...decks],
    );
  const remove = (id) => change((decks) => decks.filter((deck) => deck.id !== id));

  return async function handle(req, res) {
    const [, api, decksPath, id = ''] = pathOf(req).split('/');
    if (api !== 'api' || decksPath !== 'decks') return false;
    const send = (status, body) => sendJson(res, status, body, { 'Cache-Control': 'no-store' });
    try {
      if (req.method === 'GET' && !id) {
        await lastChange;
        return send(200, { decks: await read() });
      }
      if (!DECK_ID.test(id)) return send(400, { error: 'Bad deck.' });
      if (req.method === 'DELETE') {
        await remove(id);
        return send(200, { ok: true });
      }
      if (req.method === 'PUT') {
        const body = await readBody(req, LONGEST_DECK);
        if (body === null) return send(413, { error: 'That deck is too big.' });
        const deck = parseDeck(body);
        if (!deck) return send(400, { error: 'Bad deck.' });
        await save({ ...deck, id });
        return send(200, { ok: true });
      }
      return send(405, { error: 'Not allowed.' });
    } catch (error) {
      console.warn(`[decks] ${error.message}`);
      return send(500, { error: "Couldn't save the deck." });
    }
  };
}

/** Null if it isn't a deck. */
function parseDeck(body) {
  try {
    const deck = JSON.parse(body);
    return typeof deck.name === 'string' && typeof deck.text === 'string' ? deck : null;
  } catch {
    return null;
  }
}
