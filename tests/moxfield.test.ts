// Deck links, and comparing deck lists.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { changesBetween, keepsCommanders } from '../src/engine/deckChanges.ts';
import { parseList } from '../src/engine/deck.ts';
import { moxfieldId } from '../src/ui/home/moxfield.ts';
// @ts-expect-error plain JavaScript module
import { createMoxfield } from '../server/moxfield.mjs';

const DECK = {
  name: 'Doom',
  boards: {
    commanders: {
      cards: { a: { quantity: 1, card: { name: 'Doctor Doom, King of Latveria', set: 'msc', cn: '1' } } },
    },
    mainboard: {
      cards: {
        b: { quantity: 1, card: { name: 'Sol Ring', set: 'cmm', cn: '396' } },
        c: { quantity: 98, card: { name: 'Swamp' } },
      },
    },
    sideboard: { cards: { d: { quantity: 1, card: { name: 'Duress' } } } },
  },
};

async function ask(query: string, { userAgent = '', status = 200 } = {}) {
  const userAgentFile = path.join(mkdtempSync(path.join(tmpdir(), 'mox-')), 'agent.txt');
  if (userAgent) writeFileSync(userAgentFile, `${userAgent}\n`);
  const sent: { url: string; headers: Record<string, string> }[] = [];
  const handle = createMoxfield({
    userAgentFile,
    fetchFn: async (url: string, { headers }: { headers: Record<string, string> }) => {
      sent.push({ url, headers });
      return new Response(JSON.stringify(DECK), { status });
    },
  });
  const server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/api/moxfield${query}`);
  const body = await response.json();
  server.close();
  return { status: response.status, body, sent };
}

it('never contacts Moxfield without its approval', async () => {
  expect((await ask('')).body).toEqual({ approved: false });
  const { status, sent } = await ask('?deck=abc123XYZ');
  expect([status, sent.length]).toEqual([403, 0]);
});

it('gets a deck with the approved name, and leaves out the sideboard', async () => {
  const { body, sent } = await ask('?deck=abc123XYZ', { userAgent: 'Approved/1' });
  expect(sent).toEqual([
    {
      url: 'https://api2.moxfield.com/v3/decks/all/abc123XYZ',
      headers: { 'User-Agent': 'Approved/1', Accept: 'application/json' },
    },
  ]);
  const { entries, bad } = parseList(body.text);
  expect(bad).toEqual([]);
  expect(entries.map(({ count, name, commander }) => [count, name, !!commander])).toEqual([
    [1, 'Doctor Doom, King of Latveria', true],
    [1, 'Sol Ring', false],
    [98, 'Swamp', false],
  ]);
});

it('says so when Moxfield refuses or the link is wrong', async () => {
  const userAgent = 'Approved/1';
  expect((await ask('?deck=abc123XYZ', { userAgent, status: 403 })).body.error).toContain('paste it here');
  expect((await ask('?deck=abc123XYZ', { userAgent, status: 404 })).status).toBe(404);
  expect((await ask('?deck=../../x', { userAgent })).sent).toEqual([]);
});

it('reads Moxfield links and nothing else', () => {
  for (const link of ['https://moxfield.com/decks/a-b_123', 'www.moxfield.com/decks/a-b_123/primer?x=1'])
    expect(moxfieldId(link)).toBe('a-b_123');
  for (const other of ['https://evil.com/moxfield.com/decks/abc123', '1 Sol Ring', 'javascript:alert(1)'])
    expect(moxfieldId(other)).toBeUndefined();
});

it('compares lists by card, whatever the order or printing', () => {
  const before = '1 Kaalia of the Vast\n1 Sol Ring (CMM) 396\n10 Swamp';
  const after = 'Deck\n7 Swamp\n1 Kaalia of the Vast\n1 Sol Ring\n2 Plains';
  expect(changesBetween(before, after)).toEqual({ added: ['2 Plains'], removed: ['3 Swamp'], total: 11 });
});

it('keeps your commander unless it left the list or the list marks another', () => {
  const kaalia = ['Kaalia of the Vast'];
  expect(keepsCommanders('1 Sol Ring\n1 Kaalia of the Vast', kaalia)).toBe(true);
  expect(keepsCommanders('1 Sol Ring', kaalia)).toBe(false);
  expect(keepsCommanders('Commander\n1 Krenko, Mob Boss\nDeck\n1 Kaalia of the Vast', kaalia)).toBe(false);
});
