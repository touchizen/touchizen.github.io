import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DATA_DIR, runCollector } from './collect-movie-radar';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
const dir = async () => { const value = await mkdtemp(path.join(process.cwd(), '.radar-test-')); dirs.push(value); return value; };
const options = { now: '2026-12-07T03:00:00.000Z', queries: ['출연 확정'], officialChannels: [], competitorChannels: [], sleep: async () => {} };

describe('snapshot writer', () => {
  it('uses repository-root data rather than the script working directory', () => {
    expect(DATA_DIR).toBe(path.resolve(process.cwd(), '../data/movie-radar'));
  });
  it('writes the snapshot and uses existing first-seen history', async () => {
    const dataDir = await dir();
    const xml = await readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
    const first = await runCollector({ ...options, dataDir, fetcher: async () => new Response(xml) });
    first.works[0].firstSeenAt = '2026-12-01T00:00:00Z';
    await writeFile(path.join(dataDir, 'latest.json'), JSON.stringify(first));
    const result = await runCollector({ ...options, dataDir, fetcher: async () => new Response(xml) });
    const saved = JSON.parse(await readFile(path.join(dataDir, 'latest.json'), 'utf8'));
    expect(saved).toEqual(result);
    expect(saved.works[0].firstSeenAt).toBe('2026-12-01T00:00:00Z');
    expect(saved.works[0].fresh).toBe(false);
  });
  it('leaves the previous file byte-for-byte intact on total news failure', async () => {
    const dataDir = await dir();
    const old = '{"generatedAt":"yesterday","works":[],"errors":[]}\n';
    await writeFile(path.join(dataDir, 'latest.json'), old);
    await expect(runCollector({ ...options, dataDir, fetcher: async () => new Response('down', { status: 503 }) })).rejects.toThrow(/all news feeds failed/);
    expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe(old);
  });
});
