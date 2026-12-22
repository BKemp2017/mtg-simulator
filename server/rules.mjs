// Watches the official Comprehensive Rules. A program can't rewrite its own referee safely, so when a new
// version comes out this reports exactly which rules that the engine relies on have changed.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PAGE = 'https://magic.wizards.com/en/rules';
const DAY = 86400e3;
/** Wording only: numbering, punctuation and file encoding don't count as changes. */
const norm = (s) =>
  s
    .replace(/\(?see (?:also )?rules? [^)]*\)?/gi, '')
    .replace(/\brules? \d+(?:\.\d+[a-z]*)?/gi, 'rule')
    .toLowerCase()
    .replace(/[^a-z0-9{}+/-]+/g, '');
const hash = (s) => createHash('sha1').update(norm(s)).digest('hex').slice(0, 12);
export function fingerprints(buf) {
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
  const byNumber = {},
    hashes = new Set();
  for (const l of text.split(/\r\n|\r|\n/)) {
    const m = l.trim().match(/^(\d{3}\.\d+[a-z]*)\.? (.+)$/);
    if (!m || byNumber[m[1]]) continue;
    const h = hash(m[2]);
    byNumber[m[1]] = { text: m[2], hash: h };
    hashes.add(h);
  }
  return { byNumber, hashes };
}
/** Rules the engine uses whose wording no longer appears anywhere in the new document. */
export function compare(used, buf) {
  const f = fingerprints(buf);
  return {
    total: Object.keys(f.byNumber).length,
    changed: Object.entries(used)
      .filter(([, h]) => !f.hashes.has(h))
      .map(([n]) => ({ rule: n, now: f.byNumber[n]?.text.slice(0, 400) ?? null })),
  };
}

export function createRules({ dir, data, fetchFn = fetch, now = Date.now }) {
  const file = path.join(dir, 'rules-status.json');
  async function status() {
    const base = {
      checkedAgainst: data.checkedAgainst,
      commanderDate: data.commander.date,
      uses: Object.keys(data.used).length,
    };
    let old = null;
    try {
      old = JSON.parse(await readFile(file, 'utf8'));
      if (old.v.checkedAgainst === base.checkedAgainst && now() - old.at < DAY) return old.v;
    } catch {
      /* first time */
    }
    try {
      const r = await fetchFn(PAGE);
      if (!r.ok) throw new Error(`rules page answered ${r.status}`);
      const html = await r.text();
      const found = [
        ...html.matchAll(/(\d{4})\/downloads\/MagicCompRules(?: |%20|_)*(\d{4})(\d{2})(\d{2})\.txt/gi),
      ]
        .map((m) => ({
          year: m[1],
          file: decodeURIComponent(m[0].split('/').at(-1)),
          date: `${m[2]}-${m[3]}-${m[4]}`,
        }))
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      if (!found) throw new Error('no rules file on the page');
      const v = { ...base, latest: found.date, changed: [], checked: now() };
      if (found.date > data.checkedAgainst) {
        const t = await fetchFn(
          `https://media.wizards.com/${found.year}/downloads/${encodeURIComponent(found.file)}`,
        );
        if (!t.ok) throw new Error(`rules file answered ${t.status}`);
        const c = compare(data.used, Buffer.from(await t.arrayBuffer()));
        if (c.total < 1000) throw new Error('rules file looks wrong');
        v.changed = c.changed;
      }
      await mkdir(dir, { recursive: true });
      await writeFile(file, JSON.stringify({ at: now(), v }));
      return v;
    } catch (e) {
      console.warn(`[rules] ${e.message}`);
      return old?.v.checkedAgainst === base.checkedAgainst
        ? { ...old.v, offline: true }
        : { ...base, latest: null, changed: [], offline: true };
    }
  }
  return async function handle(req, res) {
    if (new URL(req.url, 'http://localhost').pathname !== '/api/rules') return false;
    const v = await status();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(v));
    return true;
  };
}
