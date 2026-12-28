// The script that updates the game after a reboot, run against small made-up repositories.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';

let github: string;
let computer: string;
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
    cwd: dir,
    encoding: 'utf8',
  }).trim();
const commit = (dir: string, file: string, text: string) => {
  writeFileSync(path.join(dir, file), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', text);
};
const update = () => {
  const env = { ...process.env, UPDATE_TRIES: '2', UPDATE_PAUSE: '0' };
  const { status, stdout } = spawnSync('bash', ['scripts/update.sh'], {
    cwd: computer,
    env,
    encoding: 'utf8',
  });
  return { status, stdout };
};
const builds = () => {
  const log = path.join(computer, 'dist/builds');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
};

beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), 'update-'));
  github = path.join(dir, 'github');
  computer = path.join(dir, 'computer');
  mkdirSync(path.join(github, 'scripts'), { recursive: true });
  copyFileSync('scripts/update.sh', path.join(github, 'scripts/update.sh'));
  writeFileSync(path.join(github, '.gitignore'), 'dist/\n');
  // Stands in for the real one, which would change this computer's services.
  writeFileSync(
    path.join(github, 'scripts/install-service.sh'),
    'mkdir -p dist; echo built >> dist/builds; git rev-parse HEAD > dist/.built-from\n',
  );
  git(github, 'init', '-qb', 'main');
  commit(github, 'game', 'first');
  git(dir, 'clone', '-q', github, computer);
  update();
});

it('rebuilds only when there is something new', () => {
  expect(builds()).toBe(1);
  expect(update().stdout).toContain('Already up to date');
  expect(builds()).toBe(1);
  commit(github, 'game', 'second');
  expect(update()).toMatchObject({ status: 0, stdout: expect.stringContaining('second') });
  expect(builds()).toBe(2);
  expect(readFileSync(path.join(computer, 'game'), 'utf8')).toBe('second');
});

it('builds after a pull by hand, or when the last build failed', () => {
  commit(github, 'game', 'second');
  git(computer, 'pull', '-q');
  update();
  expect(builds()).toBe(2);
});

it('leaves your own changes alone', () => {
  writeFileSync(path.join(computer, 'game'), 'mine');
  commit(github, 'game', 'second');
  expect(update()).toMatchObject({ status: 1, stdout: expect.stringContaining('untouched') });
  expect(readFileSync(path.join(computer, 'game'), 'utf8')).toBe('mine');
  expect(builds()).toBe(1);
});

it('gives up quietly without internet, and skips other branches', () => {
  git(computer, 'checkout', '-qb', 'idea');
  expect(update()).toMatchObject({ status: 0, stdout: expect.stringContaining('not on the main branch') });
  git(computer, 'checkout', '-q', 'main');
  git(computer, 'remote', 'set-url', 'origin', '/nowhere');
  expect(update()).toMatchObject({ status: 1, stdout: expect.stringContaining("Couldn't reach GitHub") });
});
