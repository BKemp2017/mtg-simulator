// Records which official rules the engine was checked against.
//   node scripts/rules-snapshot.mjs "MagicCompRules 20261106.txt" 2026-11-06
// Only fingerprints are stored, never the text. Run this after checking the engine against a new release.
import { readFileSync, writeFileSync } from 'node:fs';
import { fingerprints } from '../server/rules.mjs';

const USED =
  `103.4 103.5 103.5c 103.8 103.8a 103.8c 104.3b 104.3c 104.3d 104.3j 106.4 107.4e 107.4f 111.7 113.7a 114.4 115.4 117.7 119.4 120.3 120.6 121.4 122.1a 122.1b 122.1c 122.1d 122.1e 122.1f 122.1h
301.5c 302.6 303.4a 305.2 306.5b 306.6 400.7 405.5 502.3 503.1a 504.1 506.4 508.1a 508.1b 508.1d 508.1f 509.1a 509.1b 509.1h 510.1a 510.1b 510.1c 510.2 510.4 514.1 514.2 601.2c 601.2f 602.5a 603.2 603.3b 603.6 605.3 606.3
608.2b 608.2h 608.3 613.4c 700.2 701.8 701.19 701.21 701.22 701.25 701.34 702.2b 702.3b 702.4b 702.7b 702.9b 702.10b 702.11b 702.12b 702.15b 702.16b 702.17b 702.18a 702.19b 702.20b 702.21a 702.80a 702.90b 702.90c 702.108a 702.111b 702.122a 702.164c
704.3 704.5a 704.5b 704.5c 704.5d 704.5f 704.5g 704.5h 704.5i 704.5j 704.5m 704.5n 704.5q 704.6c 704.6d 800.4a 802.2 903.3 903.4 903.4c 903.4d 903.5a 903.5b 903.5c 903.5d 903.5e 903.6 903.7 903.8 903.9a 903.9b 903.10a`.split(
    /\s+/,
  );
const [file, date] = process.argv.slice(2);
const output = new URL('../src/data/rules.json', import.meta.url);
const rules = JSON.parse(readFileSync(output, 'utf8'));
const { byNumber } = fingerprints(readFileSync(file));
const found = USED.filter((rule) => byNumber[rule]);
const missing = USED.filter((rule) => !byNumber[rule]);

rules.checkedAgainst = date;
rules.used = Object.fromEntries(found.map((rule) => [rule, byNumber[rule].hash]));
writeFileSync(output, `${JSON.stringify(rules, null, 1)}\n`);
console.log(`${found.length} rules recorded.`, missing.length ? `Not found: ${missing.join(', ')}` : '');
