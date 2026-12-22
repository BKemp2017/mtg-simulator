// Official preconstructed Commander decks, from MTGJSON's free deck files. Cached on disk.
import path from 'node:path';
import { DAY, readValue, saveValue } from './files.mjs';
import { pathOf, sendJson } from './http.mjs';

const API = 'https://mtgjson.com/api/v5';
const HEADERS = {
  'User-Agent': 'mtg-simulator/0.1 (personal Commander trainer; github.com/BKemp2017/mtg-simulator)',
};
const KEEP_FOR = 7 * DAY;
const FILE_NAME = /^[\p{L}\p{N}_'!.,&-]{1,120}$/u;

export function createPrecons({ dir, fetchFn = fetch, now = Date.now }) {
  /** Uses the saved copy for a week. After that it's only used if MTGJSON can't be reached. */
  async function getCached(name, url, convert) {
    const file = path.join(dir, 'precons', `${encodeURIComponent(name)}.json`);
    const saved = await readValue(file);
    if (saved && now() - saved.savedAt < KEEP_FOR) return saved.value;
    try {
      const response = await fetchFn(url, { headers: HEADERS });
      if (!response.ok) throw new Error(`MTGJSON answered ${response.status}`);
      const value = convert((await response.json()).data);
      await saveValue(file, value, now());
      return value;
    } catch (error) {
      if (saved) return saved.value;
      throw error;
    }
  }
  const getList = () => getCached('_list', `${API}/DeckList.json`, commanderDecks);
  const getDeck = (file) =>
    getCached(file, `${API}/decks/${encodeURIComponent(file)}.json`, (deck) => deckText(file, deck));

  return async function handle(req, res) {
    const page = pathOf(req);
    if (page !== '/api/precons' && page !== '/api/precon') return false;
    try {
      const precons = await getList();
      if (page === '/api/precons') return sendJson(res, 200, { precons });
      const file = new URL(req.url, 'http://localhost').searchParams.get('file') ?? '';
      if (!FILE_NAME.test(file) || !precons.some((precon) => precon.file === file))
        return sendJson(res, 404, { error: 'No such deck.' });
      return sendJson(res, 200, await getDeck(file));
    } catch (error) {
      console.warn(`[precons] ${error.message}`);
      return sendJson(res, 502, { error: "Couldn't reach MTGJSON for the precon lists." });
    }
  };
}

/** Newest first. */
const commanderDecks = (decks) =>
  decks
    .filter(({ type }) => /^commander deck$/i.test(type ?? ''))
    .map(({ fileName, name, code, releaseDate }) => ({
      file: fileName,
      name,
      code,
      date: releaseDate ?? '',
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));

/** The same kind of text list a player would paste. */
const deckText = (file, { name, code, releaseDate, commander = [], mainBoard = [] }) => ({
  file,
  name,
  code,
  date: releaseDate ?? '',
  text: ['Commander', ...commander.map(cardLine), '', 'Deck', ...mainBoard.map(cardLine)].join('\n'),
});

/** "1 Sol Ring (C17) 223" */
const cardLine = ({ count = 1, name, setCode, number }) =>
  [count, name, setCode && `(${setCode})`, setCode && number].filter(Boolean).join(' ');
