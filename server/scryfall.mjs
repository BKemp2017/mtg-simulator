// A tiny local proxy in front of Scryfall. It adds the headers Scryfall asks for, stays under
// their rate limits, and keeps every card and image on disk so each one is downloaded once.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://api.scryfall.com';
const HEADERS = {
  'User-Agent': 'mtg-simulator/0.1 (personal Commander trainer; github.com/BKemp2017/mtg-simulator)',
  Accept: 'application/json;q=0.9,*/*;q=0.8',
};
const DAY = 86400e3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createScryfall({
  dir = path.resolve('.card-cache'),
  fetchFn = fetch,
  gap = 550,
  maxAge = 2 * DAY,
  now = Date.now,
} = {}) {
  let chain = Promise.resolve();
  let last = 0;
  /** One API call at a time, spaced out: Scryfall allows 2 per second on these endpoints. */
  const api = (url, init = {}) =>
    (chain = chain
      .catch(() => {})
      .then(async () => {
        for (let tryN = 0; ; tryN++) {
          const wait = last + gap - Date.now();
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          last = Date.now();
          const res = await fetchFn(API + url, { ...init, headers: { ...HEADERS, ...init.headers } });
          if (res.status === 429 && tryN < 2) {
            await new Promise((r) => setTimeout(r, gap ? 30000 : 0));
            continue;
          }
          return res;
        }
      }));
  const save = async (file, data) => {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    await writeFile(tmp, data);
    await rename(tmp, file);
  };
  const load = async (file, stale = false) => {
    try {
      const j = JSON.parse(await readFile(file, 'utf8'));
      return stale || now() - j.at < maxAge ? j.v : null;
    } catch {
      return null;
    }
  };
  const key = (k) => path.join(dir, 'cards', `${createHash('sha1').update(k).digest('hex')}.json`);
  const byId = (id) => path.join(dir, 'ids', `${id}.json`);

  const slim = (c) => ({
    id: c.id,
    oracle_id: c.oracle_id,
    name: c.name,
    layout: c.layout,
    cmc: c.cmc,
    mana_cost: c.mana_cost,
    type_line: c.type_line,
    oracle_text: c.oracle_text,
    power: c.power,
    toughness: c.toughness,
    loyalty: c.loyalty,
    colors: c.colors,
    color_identity: c.color_identity,
    keywords: c.keywords,
    legalities: { commander: c.legalities?.commander },
    game_changer: c.game_changer,
    set: c.set,
    collector_number: c.collector_number,
    artist: c.artist,
    scryfall_uri: c.scryfall_uri,
    hasBackImage: !!c.card_faces?.[1]?.image_uris,
    card_faces: c.card_faces?.map((f) => ({
      name: f.name,
      mana_cost: f.mana_cost,
      type_line: f.type_line,
      oracle_text: f.oracle_text,
      power: f.power,
      toughness: f.toughness,
      loyalty: f.loyalty,
      colors: f.colors,
    })),
  });
  const remember = async (c) => {
    await save(
      byId(c.id),
      JSON.stringify({
        at: now(),
        v: { front: c.image_uris ?? c.card_faces?.[0]?.image_uris, back: c.card_faces?.[1]?.image_uris },
      }),
    );
    return slim(c);
  };

  /** entries: [{name,set?,num?}] -> {cards: (card|null)[], offline} in the same order. */
  async function cards(entries) {
    const out = new Array(entries.length).fill(null);
    const todo = [];
    let failed = false;
    const k = (e) => `${e.name.toLowerCase()}|${e.set ?? ''}|${e.num ?? ''}`;
    await Promise.all(
      entries.map(async (e, i) => {
        const v = await load(key(k(e)));
        if (v) out[i] = v;
        else todo.push(i);
      }),
    );
    const got = async (i, c) => {
      out[i] = await remember(c);
      await save(key(k(entries[i])), JSON.stringify({ at: now(), v: out[i] }));
    };
    const collection = async (idx, toId) => {
      const missing = [];
      for (let a = 0; a < idx.length; a += 75) {
        const part = idx.slice(a, a + 75);
        const res = await api('/cards/collection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers: part.map((i) => toId(entries[i])) }),
        });
        if (!res.ok) throw new Error(`Scryfall answered ${res.status}`);
        const data = (await res.json()).data ?? [];
        for (const i of part) {
          const e = entries[i],
            n = e.name.toLowerCase().split(' // ')[0];
          const c = data.find(
            (x) =>
              (!e.set || !toId(e).set || x.set === e.set) &&
              (x.name.toLowerCase() === e.name.toLowerCase() ||
                x.name.toLowerCase().split(' // ')[0] === n ||
                x.card_faces?.some((f) => f.name.toLowerCase() === n)),
          );
          if (c) await got(i, c);
          else missing.push(i);
        }
      }
      return missing;
    };
    try {
      if (todo.length) {
        // Ask for the exact printing first, then any printing, then a fuzzy match for typos.
        const exact = todo.filter((i) => entries[i].set),
          rest = todo.filter((i) => !entries[i].set);
        if (exact.length)
          rest.push(...(await collection(exact, (e) => ({ name: e.name.split(' // ')[0], set: e.set }))));
        const lost = await collection(rest, (e) => ({ name: e.name.split(' // ')[0] }));
        for (const i of lost.slice(0, 15)) {
          const res = await api(`/cards/named?fuzzy=${encodeURIComponent(entries[i].name)}`);
          if (res.ok) await got(i, await res.json());
        }
      }
    } catch (err) {
      failed = true;
      console.warn(`[scryfall] ${err.message}`);
      for (const i of todo) if (!out[i]) out[i] = await load(key(k(entries[i])), true);
    }
    return { cards: out, offline: failed };
  }

  async function printings(name) {
    const file = key(`prints|${name.toLowerCase()}`);
    const had = await load(file);
    if (had) return had;
    const res = await api(
      `/cards/search?unique=art&order=released&q=${encodeURIComponent(`!"${name.replace(/"/g, '')}" game:paper`)}`,
    );
    if (!res.ok) {
      if (res.status === 404) return [];
      throw new Error(`Scryfall answered ${res.status}`);
    }
    const list = [];
    for (const c of (await res.json()).data.slice(0, 60)) list.push(await remember(c));
    await save(file, JSON.stringify({ at: now(), v: list }));
    return list;
  }

  /** Finds the real token card that matches, e.g. a 2/2 black Zombie. */
  async function token(q) {
    const k = `token|${q.name}|${q.p}|${q.t}|${q.colors}|${q.kw}`;
    const had = await load(key(k));
    if (had) return had.id ? had : null;
    const parts = ['is:token', `!"${q.name.replace(/"/g, '')}"`];
    if (q.p !== '')
      parts.push(
        `pow=${Number(q.p)}`,
        `tou=${Number(q.t)}`,
        q.colors ? `c=${q.colors.replace(/[^WUBRG]/g, '')}` : 'c=c',
      );
    for (const w of q.kw ? q.kw.split(',') : []) parts.push(`keyword:"${w.replace(/[^a-z ]/g, '')}"`);
    let c = null;
    const res = await api(
      `/cards/search?unique=art&order=released&include_extras=true&q=${encodeURIComponent(parts.join(' '))}`,
    );
    if (res.ok) {
      const d = (await res.json()).data;
      c = (q.kw ? d[0] : (d.find((x) => !(x.oracle_text ?? x.card_faces?.[0]?.oracle_text)) ?? d[0])) ?? null;
    } else if (res.status !== 404) return null;
    const v = c ? await remember(c) : {};
    await save(key(k), JSON.stringify({ at: now(), v }));
    return v.id ? v : null;
  }

  /** The standard Magic card back, straight from Scryfall like every other image. */
  const BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
  async function cardBack() {
    const file = path.join(dir, 'img', 'back.jpg');
    try {
      return await readFile(file);
    } catch {
      /* not cached yet */
    }
    const res = await fetchFn(BACK, { headers: HEADERS });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    await save(file, buf);
    return buf;
  }
  const inflight = new Map();
  async function image(id, face, size) {
    if (!UUID.test(id) || !['front', 'back'].includes(face) || !['normal', 'large', 'art'].includes(size))
      return null;
    const file = path.join(dir, 'img', size, `${id}-${face}.jpg`);
    try {
      return await readFile(file);
    } catch {
      /* not cached yet */
    }
    if (!inflight.has(file))
      inflight.set(
        file,
        (async () => {
          const uris = await load(byId(id), true);
          const u = uris?.[face]?.[size === 'art' ? 'art_crop' : size];
          if (!u || new URL(u).hostname !== 'cards.scryfall.io') return null;
          const res = await fetchFn(u, { headers: HEADERS });
          if (!res.ok) return null;
          const buf = Buffer.from(await res.arrayBuffer());
          await save(file, buf);
          return buf;
        })().finally(() => inflight.delete(file)),
      );
    return inflight.get(file);
  }

  /** Handles /api/* and /img/*. Resolves true when it answered. */
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const json = (code, v) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(v));
      return true;
    };
    try {
      if (url.pathname === '/api/cards' && req.method === 'POST') {
        if (!/^application\/json/.test(req.headers['content-type'] ?? ''))
          return json(415, { error: 'Send JSON.' });
        let body = '';
        for await (const c of req) {
          body += c;
          if (body.length > 2e5) return json(413, { error: 'That list is too long.' });
        }
        const list = JSON.parse(body).entries;
        if (!Array.isArray(list) || list.length > 400) return json(400, { error: 'Bad list.' });
        return json(
          200,
          await cards(
            list.map((e) => ({
              name: String(e.name).slice(0, 200),
              set: e.set ? String(e.set).slice(0, 8) : undefined,
              num: e.num ? String(e.num).slice(0, 8) : undefined,
            })),
          ),
        );
      }
      if (url.pathname === '/api/printings')
        return json(200, { cards: await printings(url.searchParams.get('name') ?? '') });
      if (url.pathname === '/api/token') {
        const g = (k) => url.searchParams.get(k) ?? '';
        return json(200, {
          card: await token({ name: g('name'), p: g('p'), t: g('t'), colors: g('colors'), kw: g('kw') }),
        });
      }
      if (url.pathname === '/img/back.jpg') {
        const buf = await cardBack();
        res.writeHead(
          buf ? 200 : 404,
          buf ? { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=2592000' } : {},
        );
        res.end(buf ?? undefined);
        return true;
      }
      const m = url.pathname.match(/^\/img\/(normal|large|art)\/([^/]+)-(front|back)\.jpg$/);
      if (m) {
        const buf = await image(m[2], m[3], m[1]);
        if (!buf) {
          res.writeHead(404);
          res.end();
          return true;
        }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        res.end(buf);
        return true;
      }
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/img/'))
        return json(404, { error: 'Not found' });
    } catch (err) {
      console.warn(`[scryfall] ${err.message}`);
      if (!res.headersSent) return json(502, { error: "Couldn't reach Scryfall." });
      res.end();
      return true;
    }
    return false;
  };
}
