// The real server and the real app, with made-up cards instead of Scryfall, so tests work offline.
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createDecks } from '../../server/decks.mjs';
import { createPrecons } from '../../server/precons.mjs';
import { createScryfall } from '../../server/scryfall.mjs';

const dist = path.resolve(import.meta.dirname, '../../dist');
const BASICS = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const COMMANDERS = /^(Kaalia of the Vast|Goreclaw|Krenko, Mob Boss|Lyra Dawnbringer)/;

/** A believable id, always the same for the same name. */
function idFor(name) {
  const h = createHash('md5').update(name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
}

/** Basics are real. Commanders are 3/3 legends for 2. Everything else is a 2/2 for 2. */
export function fakeCard(name) {
  const shared = {
    id: idFor(name),
    name,
    set: 'tst',
    collector_number: '1',
    legalities: { commander: 'legal' },
  };
  const color = BASICS[name];
  if (color)
    return {
      ...shared,
      type_line: `Basic Land — ${name}`,
      oracle_text: `({T}: Add {${color}}.)`,
      color_identity: [color],
      cmc: 0,
    };
  const legend = COMMANDERS.test(name);
  return {
    ...shared,
    type_line: legend ? 'Legendary Creature — Angel' : 'Creature — Bear',
    mana_cost: '{2}',
    oracle_text: '',
    power: legend ? '3' : '2',
    toughness: legend ? '3' : '2',
    colors: [],
    color_identity: legend ? ['W', 'U', 'B', 'R', 'G'] : [],
    cmc: 2,
  };
}

const PRECON = {
  name: 'Test Precon',
  code: 'TST',
  fileName: 'TestPrecon_TST',
  releaseDate: '2026-01-01',
  type: 'Commander Deck',
};

async function fakeFetch(url, options) {
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (url.endsWith('DeckList.json')) return reply({ data: [PRECON] });
  if (url.includes('/decks/TestPrecon_TST'))
    return reply({
      data: {
        ...PRECON,
        commander: [{ name: 'Krenko, Mob Boss', count: 1 }],
        mainBoard: [{ name: 'Mountain', count: 99 }],
      },
    });
  if (url.includes('/collection')) {
    const { identifiers } = JSON.parse(options.body);
    return reply({ data: identifiers.map(({ name }) => fakeCard(name)) });
  }
  return reply({}, 404); // no images, so cards are drawn as text
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

export async function startFakeServer() {
  const dir = mkdtempSync(path.join(tmpdir(), 'trainer-'));
  const handlers = [
    createDecks({ file: path.join(dir, 'decks.json') }),
    createPrecons({ dir, fetchFn: fakeFetch }),
    createScryfall({ dir, fetchFn: fakeFetch, gap: 0 }),
  ];
  const server = createServer(async (request, response) => {
    for (const handle of handlers) if (await handle(request, response)) return;
    const { pathname } = new URL(request.url, 'http://localhost');
    try {
      const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
      const body = readFileSync(file);
      response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'text/plain' });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}
