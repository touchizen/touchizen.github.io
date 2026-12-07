import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { archiveSnapshot, runCollector } from './collect-movie-radar';
import { kstDate, type Snapshot, type Work } from '../lib/movie-radar/shared';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
const dir = async () => { const value = await mkdtemp(path.join(process.cwd(), '.radar-test-')); dirs.push(value); return value; };
const work = (key: string, firstSeenAt: string, over: Partial<Work> = {}): Work => ({
  key, title: key, events: ['casting'], sourceCount: 1, official: false, kind: 'film', firstSeenAt, latestAt: firstSeenAt, fresh: true,
  articles: [{ title: 't', url: `https://example.com/${key}`, publishedAt: firstSeenAt, source: 's' }], officialVideos: [], competitorVideos: [], score: 1, ...over,
});
const snapshot = (generatedAt: string, works: Work[]): Snapshot => ({ generatedAt, windowHours: 48, works, errors: [] });
const read = async (dataDir: string, name: string) => JSON.parse(await readFile(path.join(dataDir, 'days', name), 'utf8'));
const days = (dataDir: string) => readdir(path.join(dataDir, 'days')).then(names => names.sort());
const run = '2026-12-08T03:00:00.000Z';

describe('kstDate', () => {
  it('is the Korean calendar date', () => {
    expect(kstDate('2026-12-07T14:59:59Z')).toBe('2026-12-07');
    expect(kstDate('2026-12-07T15:00:00Z')).toBe('2026-12-08');
  });
});

describe('daily archive', () => {
  it('files each work under the KST date of its first sighting, including 23:30 KST', async () => {
    const dataDir = await dir();
    await archiveSnapshot(snapshot(run, [work('a', '2026-12-07T14:30:00Z'), work('b', '2026-12-07T15:00:00Z'), work('c', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-07.json', '2026-12-08.json', 'index.json']);
    const first = await read(dataDir, '2026-12-07.json');
    expect(first).toMatchObject({ date: '2026-12-07', updatedAt: run });
    expect(first.works.map((w: Work) => w.key)).toEqual(['a']);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key).sort()).toEqual(['b', 'c']);
  });
  it('replaces by key and keeps works that are absent from this run', async () => {
    const dataDir = await dir();
    await archiveSnapshot(snapshot(run, [work('a', '2026-12-08T01:00:00Z', { score: 1 }), work('b', '2026-12-08T02:00:00Z')]), dataDir);
    await archiveSnapshot(snapshot('2026-12-08T09:00:00.000Z', [work('a', '2026-12-08T01:00:00Z', { score: 5 })]), dataDir);
    const day = await read(dataDir, '2026-12-08.json');
    expect(day.updatedAt).toBe('2026-12-08T09:00:00.000Z');
    expect(day.works.map((w: Work) => [w.key, w.score]).sort()).toEqual([['a', 5], ['b', 1]]);
  });
  it('deletes only day files more than 30 KST days old, and never writes works that old', async () => {
    const dataDir = await dir();
    await mkdir(path.join(dataDir, 'days'));
    for (const name of ['2026-11-08.json', '2026-11-07.json', '2026-01-01.json']) await writeFile(path.join(dataDir, 'days', name), JSON.stringify({ date: name.slice(0, 10), updatedAt: run, works: [work('x', `${name.slice(0, 10)}T01:00:00Z`)] }));
    await writeFile(path.join(dataDir, 'days', 'notes.txt'), 'keep');
    await writeFile(path.join(dataDir, 'days', '2026-11-05.json.tmp'), 'keep');
    await writeFile(path.join(dataDir, 'latest.json'), 'keep');
    await archiveSnapshot(snapshot(run, [work('old', '2026-10-01T00:00:00Z'), work('new', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-11-05.json.tmp', '2026-11-08.json', '2026-12-08.json', 'index.json', 'notes.txt']);
    expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe('keep');
  });
  it('lists kept dates newest first with their counts', async () => {
    const dataDir = await dir();
    await archiveSnapshot(snapshot(run, [work('a', '2026-12-06T01:00:00Z'), work('b', '2026-12-08T01:00:00Z'), work('c', '2026-12-08T02:00:00Z'), work('d', '2026-11-20T01:00:00Z')]), dataDir);
    expect(await read(dataDir, 'index.json')).toEqual({ updatedAt: run, dates: [{ date: '2026-12-08', count: 2 }, { date: '2026-12-06', count: 1 }, { date: '2026-11-20', count: 1 }] });
  });
  it('recovers valid works from a damaged day file and never crashes', async () => {
    const dataDir = await dir();
    await mkdir(path.join(dataDir, 'days'));
    const days_ = path.join(dataDir, 'days');
    await writeFile(path.join(days_, '2026-12-08.json'), JSON.stringify({ date: '2026-12-08', updatedAt: run, works: [work('kept', '2026-12-08T00:00:00Z'), { key: 'bad' }, null, work('elsewhere', '2026-12-01T00:00:00Z')] }));
    await writeFile(path.join(days_, '2026-12-07.json'), '{not json');
    await writeFile(path.join(days_, '2026-12-06.json'), '[1,2]');
    await writeFile(path.join(days_, 'index.json'), 'garbage');
    await archiveSnapshot(snapshot(run, [work('fresh', '2026-12-08T01:00:00Z'), work('also', '2026-12-07T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key).sort()).toEqual(['fresh', 'kept']);
    expect((await read(dataDir, '2026-12-07.json')).works.map((w: Work) => w.key)).toEqual(['also']);
    expect(await readFile(path.join(days_, '2026-12-06.json'), 'utf8')).toBe('[1,2]');
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 2 }, { date: '2026-12-07', count: 1 }]);
    expect((await days(dataDir)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });
  it('writes day files with the collector and nothing on a rejected run', async () => {
    const dataDir = await dir();
    const options = { now: '2026-12-07T03:00:00.000Z', queries: ['출연 확정'], officialChannels: [], competitorChannels: [], sleep: async () => {}, dataDir };
    await expect(runCollector({ ...options, fetcher: async () => new Response('down', { status: 500 }) })).rejects.toThrow();
    expect(await readdir(dataDir)).toEqual([]);
    const xml = await readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
    const saved = await runCollector({ ...options, fetcher: async () => new Response(xml) });
    const index = await read(dataDir, 'index.json');
    expect(index.dates.reduce((sum: number, d: { count: number }) => sum + d.count, 0)).toBe(saved.works.length);
    expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe(JSON.stringify(saved, null, 2) + '\n');
  });
});
