import { readFileSync, existsSync } from 'node:fs';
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
  it('runs the collector and stages only its own directory before rebasing and pushing', () => {
    expect(yml()).toContain('npx tsx scripts/collect-movie-radar.ts');
    expect(yml()).toMatch(/working-directory: landing/);
    expect(yml().match(/^\s*git add .+$/gm)?.map(s => s.trim())).toEqual(['git add data/movie-radar']);
    expect(yml()).toMatch(/git diff --staged --quiet; then\s+echo "nothing changed"\s+exit 0/);
    expect(yml()).toContain('git pull --rebase --autostash');
    expect(yml().indexOf('git push')).toBeGreaterThan(yml().indexOf('git pull --rebase --autostash'));
    expect(yml()).toContain('GITHUB_TOKEN');
    expect(yml()).toContain('09:07');
    expect(yml()).toContain('18:07');
  });
  it('exits nonzero when the executable collector fails', () => {
    const script = existsSync('scripts/collect-movie-radar.ts') ? readFileSync('scripts/collect-movie-radar.ts', 'utf8') : '';
    expect(script).toMatch(/catch\([\s\S]*process.exitCode = 1/);
  });
});
