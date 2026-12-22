// Saved decks live in one small file here, so the computer and the phone see the same list.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ID = /^[A-Za-z0-9_-]{1,80}$/;
export function createDecks({ file }) {
  let chain = Promise.resolve();
  const read = async () => {
    try {
      const v = JSON.parse(await readFile(file, 'utf8'));
      return Array.isArray(v) ? v : [];
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  };
  const edit = (fn) => {
    const run = chain.then(async () => {
      const v = fn(await read());
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify(v));
      await rename(tmp, file);
    });
    chain = run.catch(() => {});
    return run;
  };
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!/^\/api\/decks(\/|$)/.test(url.pathname)) return false;
    const json = (code, v) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(v));
      return true;
    };
    const id = url.pathname.split('/')[3] ?? '';
    try {
      if (req.method === 'GET' && !id) {
        await chain;
        return json(200, { decks: await read() });
      }
      if (!ID.test(id)) return json(400, { error: 'Bad deck.' });
      if (req.method === 'DELETE') {
        await edit((l) => l.filter((d) => d.id !== id));
        return json(200, { ok: true });
      }
      if (req.method === 'PUT') {
        let body = '';
        for await (const c of req) {
          body += c;
          if (body.length > 2e6) return json(413, { error: 'That deck is too big.' });
        }
        let d;
        try {
          d = JSON.parse(body);
        } catch {
          return json(400, { error: 'Bad deck.' });
        }
        if (typeof d?.name !== 'string' || typeof d?.text !== 'string')
          return json(400, { error: 'Bad deck.' });
        d.id = id;
        await edit((l) => (l.some((x) => x.id === id) ? l.map((x) => (x.id === id ? d : x)) : [d, ...l]));
        return json(200, { ok: true });
      }
      return json(405, { error: 'Not allowed.' });
    } catch (e) {
      console.warn(`[decks] ${e.message}`);
      return json(500, { error: "Couldn't save the deck." });
    }
  };
}
