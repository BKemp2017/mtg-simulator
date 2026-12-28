// A tiny local proxy in front of Scryfall. It adds the headers Scryfall asks for, stays under
// their rate limits, and keeps every card and image on disk so each one is downloaded once.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DAY, readIfExists, readValue, saveFile, saveValue } from './files.mjs';
import { pathOf, readBody, sendImage, sendJson } from './http.mjs';

const API = 'https://api.scryfall.com';
const HEADERS = {
  'User-Agent': 'mtg-simulator/0.1 (personal Commander trainer; github.com/BKemp2017/mtg-simulator)',
  Accept: 'application/json;q=0.9,*/*;q=0.8',
};
/** The standard Magic card back, straight from Scryfall like every other image. */
const CARD_BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const CARDS_PER_REQUEST = 75; // Scryfall's limit
const MOST_TYPOS = 15; // fuzzy lookups go one at a time, so a very wrong list would take forever
const MOST_PRINTINGS = 60;
const LONGEST_LIST = 200_000;
const MOST_ENTRIES = 400;

export function createScryfall({
  dir = path.resolve('.card-cache'),
  fetchFn = fetch,
  /** Milliseconds between API calls. Scryfall allows 2 per second. */
  gap = 550,
  maxAge = 2 * DAY,
  now = Date.now,
} = {}) {
  const callApi = createQueue({ fetchFn, gap });

  // ---- What's on disk ----
  const cardFile = (key) => path.join(dir, 'cards', `${createHash('sha1').update(key).digest('hex')}.json`);
  const imageLinksFile = (id) => path.join(dir, 'ids', `${id}.json`);

  /** Null if it was never saved, or is too old. */
  const load = async (file, { evenIfOld = false } = {}) => {
    const saved = await readValue(file);
    return saved && (evenIfOld || now() - saved.savedAt < maxAge) ? saved.value : null;
  };
  /** Saves where the card's images are, and returns the parts of the card the game uses. */
  const remember = async (card) => {
    const [front, back] = card.card_faces ?? [];
    const links = { front: card.image_uris ?? front?.image_uris, back: back?.image_uris };
    await saveValue(imageLinksFile(card.id), links, now());
    return trimCard(card);
  };

  // ---- Cards by name ----

  /** entries: [{name, set?, num?}]. Gives {cards: (card or null)[], offline} in the same order. */
  async function getCards(entries) {
    const files = entries.map(({ name, set = '', num = '' }) =>
      cardFile(`${name.toLowerCase()}|${set}|${num}`),
    );
    const cards = await Promise.all(files.map((file) => load(file)));
    const missing = cards.flatMap((card, i) => (card ? [] : [i]));
    const found = async (i, card) => {
      cards[i] = await remember(card);
      await saveValue(files[i], cards[i], now());
    };

    /** Looks up entries by their position in the list. Gives back the ones it couldn't find. */
    const lookUp = async (positions, { matchSet }) => {
      const notFound = [];
      for (let start = 0; start < positions.length; start += CARDS_PER_REQUEST) {
        const batch = positions.slice(start, start + CARDS_PER_REQUEST);
        const identifiers = batch.map((i) => ({
          name: frontName(entries[i].name),
          ...(matchSet && { set: entries[i].set }),
        }));
        const response = await callApi('/cards/collection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers }),
        });
        if (!response.ok) throw new Error(`Scryfall answered ${response.status}`);
        const { data = [] } = await response.json();
        for (const i of batch) {
          const { name, set } = entries[i];
          const card = data.find((card) => (!matchSet || card.set === set) && hasName(card, name));
          if (card) await found(i, card);
          else notFound.push(i);
        }
      }
      return notFound;
    };

    let offline = false;
    try {
      // Ask for the exact printing first, then any printing, then a fuzzy match for typos.
      const withSet = missing.filter((i) => entries[i].set);
      const withoutSet = missing.filter((i) => !entries[i].set);
      const wrongSet = await lookUp(withSet, { matchSet: true });
      const unknown = await lookUp([...withoutSet, ...wrongSet], { matchSet: false });
      for (const i of unknown.slice(0, MOST_TYPOS)) {
        const response = await callApi(`/cards/named?fuzzy=${encodeURIComponent(entries[i].name)}`);
        // The search also knows special names, such as "Loki's Double" for Spark Double.
        const card = response.ok
          ? await response.json()
          : (await search(`${exactName(entries[i].name)} game:paper`, ''))?.[0];
        if (card) await found(i, card);
      }
    } catch (error) {
      offline = true;
      console.warn(`[scryfall] ${error.message}`);
      for (const i of missing) cards[i] ??= await load(files[i], { evenIfOld: true });
    }
    return { cards, offline };
  }

  /** Null if nothing matches. */
  async function search(query, options) {
    const response = await callApi(
      `/cards/search?unique=art&order=released${options}&q=${encodeURIComponent(query)}`,
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Scryfall answered ${response.status}`);
    return (await response.json()).data;
  }

  async function getPrintings(name) {
    const file = cardFile(`prints|${name.toLowerCase()}`);
    const saved = await load(file);
    if (saved) return saved;
    const found = await search(`${exactName(name)} game:paper`, '');
    if (!found) return [];
    const printings = [];
    for (const card of found.slice(0, MOST_PRINTINGS)) printings.push(await remember(card));
    await saveValue(file, printings, now());
    return printings;
  }

  /** Finds the real token card that matches, such as a 2/2 black Zombie. Null if there isn't one. */
  async function getToken({ name, power, toughness, colors, keywords }) {
    const file = cardFile(`token|${name}|${power}|${toughness}|${colors}|${keywords}`);
    const saved = await load(file);
    if (saved) return saved.id ? saved : null;

    const query = ['is:token', exactName(name)];
    if (power !== '') {
      const onlyColors = colors.replace(/[^WUBRG]/g, '');
      query.push(`pow=${Number(power)}`, `tou=${Number(toughness)}`, `c=${onlyColors || 'c'}`);
    }
    for (const keyword of keywords.split(',').filter(Boolean))
      query.push(`keyword:"${keyword.replace(/[^a-z ]/g, '')}"`);
    const found = (await search(query.join(' '), '&include_extras=true')) ?? [];

    // A plain token shouldn't use art for one that has abilities.
    const isPlain = (card) => !(card.oracle_text ?? card.card_faces?.[0]?.oracle_text);
    const match = keywords ? found[0] : (found.find(isPlain) ?? found[0]);
    const token = match ? await remember(match) : null;
    await saveValue(file, token ?? {}, now()); // also remembers that there's nothing to find
    return token;
  }

  // ---- Images ----

  /** Images being downloaded right now, so asking twice doesn't download twice. */
  const downloading = new Map();
  async function getImage(file, findUrl) {
    const saved = await readIfExists(file);
    if (saved) return saved;
    if (!downloading.has(file))
      downloading.set(
        file,
        download(file, findUrl).finally(() => downloading.delete(file)),
      );
    return downloading.get(file);
  }
  async function download(file, findUrl) {
    const url = await findUrl();
    if (!url) return null;
    const response = await fetchFn(url, { headers: HEADERS });
    if (!response.ok) return null;
    const image = Buffer.from(await response.arrayBuffer());
    await saveFile(file, image);
    return image;
  }
  const getCardBack = () => getImage(path.join(dir, 'img', 'back.jpg'), async () => CARD_BACK);
  const getCardImage = (id, side, size) =>
    getImage(path.join(dir, 'img', size, `${id}-${side}.jpg`), async () => {
      const links = await load(imageLinksFile(id), { evenIfOld: true });
      const url = links?.[side]?.[size === 'art' ? 'art_crop' : size];
      return url && new URL(url).hostname === 'cards.scryfall.io' ? url : null;
    });

  // ---- Requests ----

  async function answerCards(req, res) {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json'))
      return sendJson(res, 415, { error: 'Send JSON.' });
    const body = await readBody(req, LONGEST_LIST);
    if (body === null) return sendJson(res, 413, { error: 'That list is too long.' });
    const { entries } = JSON.parse(body);
    if (!Array.isArray(entries) || entries.length > MOST_ENTRIES)
      return sendJson(res, 400, { error: 'Bad list.' });
    const cleaned = entries.map(({ name, set, num }) => ({
      name: String(name).slice(0, 200),
      set: set ? String(set).slice(0, 8) : undefined,
      num: num ? String(num).slice(0, 8) : undefined,
    }));
    return sendJson(res, 200, await getCards(cleaned));
  }

  /** Answers /api/cards, /api/printings, /api/token and /img/. */
  return async function handle(req, res) {
    const page = pathOf(req);
    const { searchParams } = new URL(req.url, 'http://localhost');
    const param = (name) => searchParams.get(name) ?? '';
    try {
      if (page === '/api/cards' && req.method === 'POST') return await answerCards(req, res);
      if (page === '/api/printings') return sendJson(res, 200, { cards: await getPrintings(param('name')) });
      if (page === '/api/token') {
        const card = await getToken({
          name: param('name'),
          power: param('p'),
          toughness: param('t'),
          colors: param('colors'),
          keywords: param('kw'),
        });
        return sendJson(res, 200, { card });
      }
      if (page === '/img/back.jpg') return sendImage(res, await getCardBack(), 'public, max-age=2592000');
      const [, size, id, side] = page.match(/^\/img\/(normal|large|art)\/([^/]+)-(front|back)\.jpg$/) ?? [];
      if (size) {
        const image = UUID.test(id) ? await getCardImage(id, side, size) : null;
        return sendImage(res, image, 'public, max-age=31536000, immutable');
      }
      if (page.startsWith('/api/') || page.startsWith('/img/'))
        return sendJson(res, 404, { error: 'Not found' });
      return false;
    } catch (error) {
      console.warn(`[scryfall] ${error.message}`);
      if (!res.headersSent) return sendJson(res, 502, { error: "Couldn't reach Scryfall." });
      res.end();
      return true;
    }
  };
}

/** Sends API calls one at a time, spaced out, and waits when Scryfall says to slow down. */
function createQueue({ fetchFn, gap }) {
  let queue = Promise.resolve();
  let lastCall = 0;
  const call = async (url, options) => {
    for (let attempt = 0; ; attempt++) {
      const wait = lastCall + gap - Date.now();
      if (wait > 0) await sleep(wait);
      lastCall = Date.now();
      const response = await fetchFn(API + url, options);
      if (response.status !== 429 || attempt === 2) return response;
      await sleep(gap ? 30_000 : 0);
    }
  };
  return (url, { headers, ...options } = {}) => {
    const next = queue.then(() => call(url, { ...options, headers: { ...HEADERS, ...headers } }));
    queue = next.catch(() => {}); // one failure shouldn't stop the rest
    return next;
  };
}

/** "Fire // Ice" is looked up as "Fire". */
const frontName = (name) => name.split(' // ')[0];
const exactName = (name) => `!"${name.replace(/"/g, '')}"`;

/** Matches the whole name, the front, either side, or the special name on this printing. */
function hasName(card, wanted) {
  const name = card.name.toLowerCase();
  const full = wanted.toLowerCase();
  const front = frontName(full);
  return (
    name === full ||
    card.flavor_name?.toLowerCase() === full ||
    frontName(name) === front ||
    !!card.card_faces?.some((face) => face.name.toLowerCase() === front)
  );
}

/** Scryfall sends far more than the game needs. */
const trimCard = (card) => ({
  id: card.id,
  oracle_id: card.oracle_id,
  layout: card.layout,
  cmc: card.cmc,
  ...trimFace(card),
  color_identity: card.color_identity,
  keywords: card.keywords,
  legalities: { commander: card.legalities?.commander },
  game_changer: card.game_changer,
  set: card.set,
  collector_number: card.collector_number,
  artist: card.artist,
  scryfall_uri: card.scryfall_uri,
  hasBackImage: !!card.card_faces?.[1]?.image_uris,
  card_faces: card.card_faces?.map(trimFace),
});
const trimFace = (face) => ({
  name: face.name,
  mana_cost: face.mana_cost,
  type_line: face.type_line,
  oracle_text: face.oracle_text,
  power: face.power,
  toughness: face.toughness,
  loyalty: face.loyalty,
  colors: face.colors,
});
