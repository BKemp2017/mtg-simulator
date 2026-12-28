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

it('finds a card by the special name on one of its printings', async () => {
  const double = { ...sol, name: 'Spark Double', flavor_name: "Loki's Double" };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  for (const inCollection of [true, false]) {
    const fetchFn = async (url: string) => {
      if (url.includes('collection')) return reply({ data: inCollection ? [double] : [] });
      if (url.includes('/cards/search') && decodeURIComponent(url).includes(`!"Loki's Double"`))
        return reply({ data: [double] });
      return reply({}, 404);
    };
    const handle = createScryfall({ dir: await mkdtemp(path.join(tmpdir(), 'mtg-')), fetchFn, gap: 0 });
    const entries = [{ name: "Loki's Double" }, ...(inCollection ? [] : [{ name: 'Nonsense' }])];
    const { cards, offline } = (await call(handle, 'POST', '/api/cards', { entries })).json();
    expect(cards[0].name).toBe('Spark Double');
    expect(cards[1] ?? null).toBe(null);
    expect(offline).toBe(false);
  }
});
