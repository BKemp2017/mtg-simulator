// The parts of the server that other devices can reach.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
// @ts-expect-error plain JS module
import { createApi, isAllowedHost } from '../server/api.mjs';

type H = (a: unknown, b: unknown) => Promise<boolean>;
async function call(h: H, method: string, url: string, body?: unknown) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), {
    method,
    url,
    headers: { 'content-type': 'application/json' },
  });
  let code = 0,
    out = '';
  await h(req, {
    headersSent: false,
    writeHead: (c: number) => {
      code = c;
    },
    end: (b?: string) => {
      out = b ?? '';
    },
  });
  return { code, json: JSON.parse(out || 'null') };
}

it('answers this computer and Tailscale names only', () => {
  for (const h of ['localhost:5180', '127.0.0.1', 'serval.tail1234.ts.net:8445'])
    expect(isAllowedHost(h)).toBe(true);
  for (const h of ['evil.example', 'x.ts.net.evil.example', '', undefined, 'localhost.evil.example'])
    expect(isAllowedHost(h)).toBe(false);
});
it('shares decks between devices, even when both save at once', async () => {
  const h: H = createApi(await mkdtemp(path.join(tmpdir(), 'mtg-')));
  await Promise.all(
    ['a', 'b', 'c'].map((id) => call(h, 'PUT', `/api/decks/${id}`, { name: id, text: '1 Sol Ring' })),
  );
  expect((await call(h, 'GET', '/api/decks')).json.decks).toHaveLength(3);
  await call(h, 'DELETE', '/api/decks/b');
  expect((await call(h, 'GET', '/api/decks')).json.decks.map((d: { id: string }) => d.id).sort()).toEqual([
    'a',
    'c',
  ]);
  expect((await call(h, 'PUT', '/api/decks/..%2fx', { name: 'x', text: '' })).code).toBe(400);
});
it('lists Commander precons and turns one into a deck list', async () => {
  const calls: string[] = [];
  const list = [
    { fileName: 'Old_AAA', name: 'Old', code: 'AAA', releaseDate: '2011-01-01', type: 'Commander Deck' },
    { fileName: 'New_BBB', name: 'New', code: 'BBB', releaseDate: '2026-01-01', type: 'Commander Deck' },
    { fileName: 'Theme_CCC', name: 'Theme', code: 'CCC', releaseDate: '2020-01-01', type: 'Theme Deck' },
  ];
  const deck = {
    name: 'New',
    code: 'BBB',
    releaseDate: '2026-01-01',
    commander: [{ name: 'Boss', count: 1, setCode: 'BBB', number: '1' }],
    mainBoard: [{ name: 'Swamp', count: 9, setCode: 'BBB', number: '300' }],
  };
  const fetchFn = async (u: string) => {
    calls.push(u);
    return { ok: true, json: async () => ({ data: u.endsWith('DeckList.json') ? list : deck }) };
  };
  const h: H = createApi(await mkdtemp(path.join(tmpdir(), 'mtg-')), { fetchFn });
  expect((await call(h, 'GET', '/api/precons')).json.precons.map((p: { name: string }) => p.name)).toEqual([
    'New',
    'Old',
  ]);
  expect((await call(h, 'GET', '/api/precon?file=New_BBB')).json.text).toBe(
    'Commander\n1 Boss (BBB) 1\n\nDeck\n9 Swamp (BBB) 300',
  );
  expect((await call(h, 'GET', '/api/precon?file=../../etc')).code).toBe(404);
  const n = calls.length;
  await call(h, 'GET', '/api/precon?file=New_BBB');
  expect(calls.length).toBe(n);
});
