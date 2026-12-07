import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const file = '../.github/workflows/collect-movie-radar.yml';
const yml = () => existsSync(file) ? readFileSync(file, 'utf8') : '';
describe('movie radar workflow', () => {
  it('collects twice daily in the upstream repository with serialized write access', () => {
    expect(yml()).toContain("cron: '7 0,9 * * *'");
    expect(yml()).toContain('workflow_dispatch:');
    expect(yml()).toContain('contents: write');
    expect(yml()).toContain('group: collect-movie-radar');
    expect(yml()).toContain('cancel-in-progress: false');
    expect(yml()).toContain("if: github.repository == 'touchizen/touchizen.github.io'");
  });
  it('runs the collector and stages only its own directory before pushing', () => {
    expect(yml()).toContain('npx tsx scripts/collect-movie-radar.ts');
    expect(yml()).toContain('(cd landing && npx tsx scripts/collect-movie-radar.ts)');
    expect(yml().match(/^\s*git add .+$/gm)?.map(s => s.trim())).toEqual(['git add data/movie-radar']);
    expect(yml()).toMatch(/git diff --staged --quiet; then\s+echo "nothing changed"\s+exit 0/);
  });
});

it('fails the workflow without committing or pushing when the collector fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workflow-test-'));
  try {
    mkdirSync(join(dir, 'landing'));
    const log = join(dir, 'commands');
    writeFileSync(join(dir, 'git'), '#!/bin/bash\nprintf \'git %s\\n\' "$*" >> "$RADAR_LOG"\nif [ "$1" = diff ]; then exit 1; fi\n', { mode: 0o755 });
    writeFileSync(join(dir, 'npx'), '#!/bin/bash\nprintf "collect\\n" >> "$RADAR_LOG"\nexit 1\n', { mode: 0o755 });
    writeFileSync(join(dir, 'npm'), '#!/bin/bash\nprintf "install\\n" >> "$RADAR_LOG"\n', { mode: 0o755 });
    const script = yml().split('run: |')[1].split('\n').map(line => line.replace(/^          /, '')).join('\n');
    const result = spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, BASH_ENV: '', ENV: '', PATH: `${dir}:${process.env.PATH}`, RADAR_LOG: log }, encoding: 'utf8' });
    const commands = readFileSync(log, 'utf8').trim().split('\n');
    expect(commands).toContain('collect');
    expect(result.status).not.toBe(0);
    expect(commands.filter(command => /^git (commit|push)/.test(command))).toHaveLength(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([2, 3])('recollects on fresh main after push rejection and stops after three attempts: %i rejections', failures => {
  const dir = mkdtempSync(join(tmpdir(), 'workflow-test-'));
  try {
    mkdirSync(join(dir, 'landing'));
    const log = join(dir, 'commands');
    writeFileSync(join(dir, 'git'), `#!/bin/bash
printf 'git %s\\n' "$*" >> "$RADAR_LOG"
if [ "$1" = rev-parse ]; then
  count=$(cat "$RADAR_RESET" 2>/dev/null || echo 0)
  if [ "$count" -ge 3 ]; then echo lock-b; else echo lock-a; fi
fi
if [ "$1" = reset ]; then
  count=$(cat "$RADAR_RESET" 2>/dev/null || echo 0)
  echo "$((count + 1))" > "$RADAR_RESET"
fi
if [ "$1" = diff ]; then exit 1; fi
if [ "$1" = push ]; then
  count=$(cat "$RADAR_COUNT" 2>/dev/null || echo 0)
  count=$((count + 1))
  echo "$count" > "$RADAR_COUNT"
  if [ "$count" -le "$RADAR_FAILURES" ]; then exit 1; fi
fi
`, { mode: 0o755 });
    writeFileSync(join(dir, 'npx'), '#!/bin/bash\nprintf "collect\\n" >> "$RADAR_LOG"\n', { mode: 0o755 });
    writeFileSync(join(dir, 'npm'), '#!/bin/bash\nprintf "install\\n" >> "$RADAR_LOG"\n', { mode: 0o755 });
    const script = yml().split('run: |')[1].split('\n').map(line => line.replace(/^          /, '')).join('\n');
    const result = spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, BASH_ENV: '', ENV: '', PATH: `${dir}:${process.env.PATH}`, RADAR_LOG: log, RADAR_RESET: join(dir, 'resets'), RADAR_COUNT: join(dir, 'count'), RADAR_FAILURES: String(failures) }, encoding: 'utf8' });
    const commands = readFileSync(log, 'utf8').trim().split('\n');
    expect(commands.filter(command => command === 'collect')).toHaveLength(3);
    expect(commands.filter(command => command.startsWith('git push'))).toHaveLength(3);
    expect(commands.filter(command => command === 'git reset --hard origin/main')).toHaveLength(3);
    const runs = commands.reduce<string[][]>((groups, command) => {
      if (command === 'git reset --hard origin/main') groups.push([]);
      else if (groups.length) groups[groups.length - 1].push(command);
      return groups;
    }, []);
    expect(runs.map(run => run.includes('install'))).toEqual([true, false, true]);
    for (const run of runs.filter(run => run.includes('install'))) {
      expect(run.indexOf('install')).toBeLessThan(run.indexOf('collect'));
    }
    expect(result.status, result.stderr).toBe(failures === 3 ? 1 : 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('restricts scheduled and manual collection to main', () => {
  expect(yml()).toMatch(/if: github.repository == 'touchizen\/touchizen.github.io' && github.ref == 'refs\/heads\/main'/);
});

it.each([2, 3])('retries star pushes with a fresh rebase, bounded to three attempts: %i', failures => {
  const dir = mkdtempSync(join(tmpdir(), 'workflow-test-'));
  try {
    const log = join(dir, 'commands');
    writeFileSync(join(dir, 'git'), `#!/bin/bash
printf '%s\\n' "$*" >> "$RADAR_LOG"
if [ "$1" = diff ]; then exit 1; fi
if [ "$1" = push ]; then
  count=$(cat "$RADAR_COUNT" 2>/dev/null || echo 0)
  count=$((count + 1))
  echo "$count" > "$RADAR_COUNT"
  if [ "$count" -le "$RADAR_FAILURES" ]; then exit 1; fi
fi
`, { mode: 0o755 });
    const script = readFileSync('../.github/workflows/collect-stars.yml', 'utf8').split('run: |')[1].split('\n').map(line => line.replace(/^          /, '')).join('\n');
    const result = spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, BASH_ENV: '', ENV: '', PATH: `${dir}:${process.env.PATH}`, RADAR_LOG: log, RADAR_COUNT: join(dir, 'count'), RADAR_FAILURES: String(failures) }, encoding: 'utf8' });
    const commands = readFileSync(log, 'utf8').trim().split('\n');
    expect(commands.filter(command => command.startsWith('push'))).toHaveLength(3);
    expect(commands.filter(command => command.startsWith('pull --rebase --autostash'))).toHaveLength(3);
    expect(result.status, result.stderr).toBe(failures === 3 ? 1 : 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('installs dependencies only after resetting to fresh main', () => {
  expect(yml().match(/npm ci/g)).toHaveLength(1);
  expect(yml().indexOf('npm ci')).toBeGreaterThan(yml().indexOf('git reset --hard origin/main'));
  expect(yml()).not.toContain('name: Install dependencies');
});
