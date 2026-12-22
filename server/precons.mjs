// Official preconstructed Commander decks, from MTGJSON's free deck files. Cached on disk.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://mtgjson.com/api/v5';
const WEEK = 7 * 86400e3;
const FILE = /^[\p{L}\p{N}_'!.,&-]{1,120}$/u;
export function createPrecons({ dir, fetchFn = fetch, now = Date.now }) {
  const get = async (name, url, pick) => {
    const file = path.join(dir, 'precons', `${encodeURIComponent(name)}.json`);
    let old = null;
    try {
      old = JSON.parse(await readFile(file, 'utf8'));
      if (now() - old.at < WEEK) return old.v;
    } catch {
      /* not cached */
    }
    try {
      const r = await fetchFn(url, {
        headers: {
          'User-Agent': 'mtg-simulator/0.1 (personal Commander trainer; github.com/BKemp2017/mtg-simulator)',
        },
      });
      if (!r.ok) throw new Error(`MTGJSON answered ${r.status}`);
      const v = pick((await r.json()).data);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify({ at: now(), v }));
      return v;
    } catch (e) {
      if (old) return old.v;
      throw e;
    }
  };
  const list = () =>
    get('_list', `${API}/DeckList.json`, (d) =>
      d
        .filter((x) => /^commander deck$/i.test(x.type ?? ''))
        .map((x) => ({ file: x.fileName, name: x.name, code: x.code, date: x.releaseDate ?? '' }))
        .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)),
    );
  const line = (c) =>
    `${c.count ?? 1} ${c.name}${c.setCode ? ` (${c.setCode})${c.number ? ` ${c.number}` : ''}` : ''}`;
  const deck = (file) =>
    get(file, `${API}/decks/${encodeURIComponent(file)}.json`, (d) => ({
      file,
      name: d.name,
      code: d.code,
      date: d.releaseDate ?? '',
      text: [
        'Commander',
        ...(d.commander ?? []).map(line),
        '',
        'Deck',
        ...(d.mainBoard ?? []).map(line),
      ].join('\n'),
    }));
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/api/precons' && url.pathname !== '/api/precon') return false;
    const json = (code, v) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(v));
      return true;
    };
    try {
      if (url.pathname === '/api/precons') return json(200, { precons: await list() });
      const f = url.searchParams.get('file') ?? '';
      if (!FILE.test(f) || !(await list()).some((x) => x.file === f))
        return json(404, { error: 'No such deck.' });
      return json(200, await deck(f));
    } catch (e) {
      console.warn(`[precons] ${e.message}`);
      return json(502, { error: "Couldn't reach MTGJSON for the precon lists." });
    }
  };
}
