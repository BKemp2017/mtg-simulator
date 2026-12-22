// Watches the official Comprehensive Rules. A program can't rewrite its own referee safely, so when a new
// version comes out this reports exactly which rules that the engine relies on have changed.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { DAY, readValue, saveValue } from './files.mjs';
import { pathOf, sendJson } from './http.mjs';

const PAGE = 'https://magic.wizards.com/en/rules';
/** The real document has thousands of rules. Far fewer means the download went wrong. */
const FEWEST_RULES = 1000;

/** Wording only: numbering, punctuation and file encoding don't count as changes. */
const wordingOf = (rule) =>
  rule
    .replace(/\(?see (?:also )?rules? [^)]*\)?/gi, '')
    .replace(/\brules? \d+(?:\.\d+[a-z]*)?/gi, 'rule')
    .toLowerCase()
    .replace(/[^a-z0-9{}+/-]+/g, '');
const fingerprint = (rule) => createHash('sha1').update(wordingOf(rule)).digest('hex').slice(0, 12);

/** Reads the rules document into {text, hash} by rule number, plus the set of all hashes. */
export function fingerprints(document) {
  let text = new TextDecoder('utf-8').decode(document);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(document);
  const byNumber = {};
  for (const line of text.split(/\r\n|\r|\n/)) {
    const [, number, rule] = line.trim().match(/^(\d{3}\.\d+[a-z]*)\.? (.+)$/) ?? [];
    if (number && !byNumber[number]) byNumber[number] = { text: rule, hash: fingerprint(rule) };
  }
  return { byNumber, hashes: new Set(Object.values(byNumber).map(({ hash }) => hash)) };
}

/** Rules the engine uses whose wording no longer appears anywhere in the new document. */
export function compare(used, document) {
  const { byNumber, hashes } = fingerprints(document);
  const changed = Object.entries(used).filter(([, hash]) => !hashes.has(hash));
  return {
    total: Object.keys(byNumber).length,
    changed: changed.map(([rule]) => ({ rule, now: byNumber[rule]?.text.slice(0, 400) ?? null })),
  };
}

/** The newest rules file linked from the official page. */
function findNewestFile(html) {
  const links = html.matchAll(/(\d{4})\/downloads\/MagicCompRules(?: |%20|_)*(\d{4})(\d{2})(\d{2})\.txt/gi);
  const files = [...links].map(([link, folder, year, month, day]) => ({
    folder,
    name: decodeURIComponent(link.split('/').at(-1)),
    date: `${year}-${month}-${day}`,
  }));
  return files.sort((a, b) => b.date.localeCompare(a.date))[0];
}

export function createRules({ dir, rules, fetchFn = fetch, now = Date.now }) {
  const file = path.join(dir, 'rules-status.json');
  const base = {
    checkedAgainst: rules.checkedAgainst,
    commanderDate: rules.commander.date,
    uses: Object.keys(rules.used).length,
  };
  const download = async (url) => {
    const response = await fetchFn(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response;
  };

  async function checkForChanges() {
    const newest = findNewestFile(await (await download(PAGE)).text());
    if (!newest) throw new Error('no rules file on the page');
    const status = { ...base, latest: newest.date, changed: [], checked: now() };
    if (newest.date <= rules.checkedAgainst) return status;
    const address = `https://media.wizards.com/${newest.folder}/downloads/${encodeURIComponent(newest.name)}`;
    const document = Buffer.from(await (await download(address)).arrayBuffer());
    const { total, changed } = compare(rules.used, document);
    if (total < FEWEST_RULES) throw new Error('rules file looks wrong');
    return { ...status, changed };
  }

  /** Looks at most once a day. If that fails, the last answer is better than none. */
  async function getStatus() {
    let saved = await readValue(file);
    // An answer from an older version of the game compared against different rules.
    if (saved?.value.checkedAgainst !== base.checkedAgainst) saved = null;
    if (saved && now() - saved.savedAt < DAY) return saved.value;
    try {
      const status = await checkForChanges();
      await saveValue(file, status, now());
      return status;
    } catch (error) {
      console.warn(`[rules] ${error.message}`);
      return { ...(saved?.value ?? { ...base, latest: null, changed: [] }), offline: true };
    }
  }

  return async function handle(req, res) {
    if (pathOf(req) !== '/api/rules') return false;
    return sendJson(res, 200, await getStatus(), { 'Cache-Control': 'no-store' });
  };
}
