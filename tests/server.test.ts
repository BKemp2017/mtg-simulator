// Getting cards, tokens and images from Scryfall.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
// @ts-expect-error plain JS module
import { createScryfall } from '../server/scryfall.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const sol = {
  id: ID,
  name: 'Sol Ring',
  set: 'cmm',
  layout: 'normal',
  type_line: 'Artifact',
  oracle_text: '{T}: Add {C}{C}.',
  image_uris: {
    normal: 'https://cards.scryfall.io/normal/x.jpg',
    large: 'https://evil.example/x.jpg',
    art_crop: 'https://cards.scryfall.io/art_crop/x.jpg',
  },
  legalities: { commander: 'legal' },
};
async function call(
  handle: (a: unknown, b: unknown) => Promise<boolean>,
  method: string,
  url: string,
  body?: unknown,
) {
  const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
    method,
    url,
    headers: { 'content-type': 'application/json' },
  });
  let code = 0;
  let out: Buffer | string = '';
  const res = {
    headersSent: false,
    writeHead: (c: number) => {
      code = c;
    },
    end: (b?: Buffer | string) => {
      out = b ?? '';
    },
  };
  await handle(req, res);
  return { code, out, json: () => JSON.parse(String(out)) };
}
it('downloads a card once, fixes typos, and only fetches images from Scryfall', async () => {
  const calls: string[] = [];
  const reply = (v: unknown, ok = true) => ({
    ok,
    status: ok ? 200 : 404,
    json: async () => v,
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  const fetchFn = async (u: string) => {
    calls.push(u);
    if (u.includes('collection')) return reply({ data: [sol] });
    if (u.includes('fuzzy=Sol%20Rnig')) return reply(sol);
    if (u.includes('fuzzy')) return reply({}, false);
    return reply(null);
  };
  const handle = createScryfall({ dir: await mkdtemp(path.join(tmpdir(), 'mtg-')), fetchFn, gap: 0 });
  const entries = [{ name: 'Sol Ring', set: 'cmm' }, { name: 'Sol Rnig' }, { name: 'Nonsense' }];
  const a = (await call(handle, 'POST', '/api/cards', { entries })).json();
  expect(a.cards.map((c: { name: string } | null) => c?.name)).toEqual(['Sol Ring', 'Sol Ring', undefined]);
  const n = calls.length;
  await call(handle, 'POST', '/api/cards', { entries: entries.slice(0, 2) });
  expect(calls.length).toBe(n);
  expect((await call(handle, 'GET', `/img/normal/${ID}-front.jpg`)).code).toBe(200);
  expect((await call(handle, 'GET', `/img/art/${ID}-front.jpg`)).code).toBe(200);
  const b = calls.length;
  for (let i = 0; i < 2; i++) expect((await call(handle, 'GET', '/img/back.jpg')).code).toBe(200);
  expect(calls.length).toBe(b + 1);
  expect((await call(handle, 'GET', `/img/large/${ID}-front.jpg`)).code).toBe(404);
  expect((await call(handle, 'GET', '/img/normal/..%2f..%2fetc-front.jpg')).code).toBe(404);
  expect(calls.some((c) => c.includes('evil'))).toBe(false);
});
