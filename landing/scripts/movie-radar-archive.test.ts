import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { archiveSnapshot, runCollector } from './collect-movie-radar';
import { EXCLUDED_WORKS, NON_TITLES } from '../lib/movie-radar/config';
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

const seed = async (dataDir: string, name: string, content: unknown) => {
  await mkdir(path.join(dataDir, 'days'), { recursive: true });
  await writeFile(path.join(dataDir, 'days', name), typeof content === 'string' ? content : JSON.stringify(content));
};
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
    expect(await days(dataDir)).not.toContain('2026-12-06.json');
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
  it('keeps the earlier day as it was when follow-up news files a work under a newer day', async () => {
    const dataDir = await dir();
    const raw = (name: string) => readFile(path.join(dataDir, 'days', name), 'utf8');
    await archiveSnapshot(snapshot('2026-12-07T10:00:00Z', [work('x', '2026-12-07T01:00:00Z'), work('y', '2026-12-07T02:00:00Z')]), dataDir);
    const before = await raw('2026-12-07.json');
    await archiveSnapshot(snapshot(run, [work('x', '2026-12-07T01:00:00Z', { latestAt: '2026-12-08T01:00:00Z', score: 4 })]), dataDir);
    expect(await raw('2026-12-07.json')).toBe(before);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['x']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-07', count: 2 }]);
    // More news the same day replaces only that day's copy.
    await archiveSnapshot(snapshot('2026-12-08T04:00:00Z', [work('x', '2026-12-07T01:00:00Z', { latestAt: '2026-12-08T03:30:00Z', score: 6 }), work('y', '2026-12-07T02:00:00Z', { latestAt: '2026-12-08T03:00:00Z' })]), dataDir);
    expect(await raw('2026-12-07.json')).toBe(before);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => [w.key, w.score])).toEqual([['x', 6], ['y', 1]]);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 2 }, { date: '2026-12-07', count: 2 }]);
  });
  it('carries a teaser over from the newer day when an earlier day also holds the work', async () => {
    const dataDir = await dir();
    const teaser = { videoId: 'abcdefghijk', title: 't', url: 'https://example.com/v', publishedAt: '2026-12-08T01:00:00Z', channel: 'c' };
    await archiveSnapshot(snapshot('2026-12-07T10:00:00Z', [work('빛', '2026-12-07T01:00:00Z')]), dataDir);
    await archiveSnapshot(snapshot(run, [work('빛', '2026-12-07T01:00:00Z', { officialVideos: [teaser], score: 2 })]), dataDir);
    // The channel feed failed on the next accepted run: same article, no videos.
    await archiveSnapshot(snapshot('2026-12-08T09:00:00Z', [work('빛', '2026-12-07T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-07.json')).works[0].officialVideos).toEqual([]);
    expect(await read(dataDir, '2026-12-08.json')).toMatchObject({ updatedAt: '2026-12-08T09:00:00Z', works: [{ officialVideos: [teaser], score: 2 }] });
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-07', count: 1 }]);
  });
  it('files a work under the earlier day again when its newest article drops out, leaving the newer day as written', async () => {
    const dataDir = await dir();
    const raw = (name: string) => readFile(path.join(dataDir, 'days', name), 'utf8');
    await archiveSnapshot(snapshot('2026-12-07T10:00:00Z', [work('x', '2026-12-07T01:00:00Z', { score: 5 }), work('y', '2026-12-07T02:00:00Z')]), dataDir);
    await archiveSnapshot(snapshot(run, [work('x', '2026-12-07T01:00:00Z', { latestAt: '2026-12-08T01:00:00Z', score: 6 })]), dataDir);
    const newer = await raw('2026-12-08.json');
    await archiveSnapshot(snapshot('2026-12-08T09:00:00Z', [work('x', '2026-12-07T01:00:00Z', { score: 1 })]), dataDir);
    expect(await raw('2026-12-08.json')).toBe(newer);
    const earlier = await read(dataDir, '2026-12-07.json');
    expect(earlier.updatedAt).toBe('2026-12-08T09:00:00Z');
    expect(earlier.works.map((w: Work) => [w.key, w.score])).toEqual([['x', 1], ['y', 1]]);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-07', count: 2 }]);
  });
  it('files a long-running work under today when new news arrives, however old its first sighting', async () => {
    const dataDir = await dir();
    await archiveSnapshot({ ...snapshot(run, [work('하늘', '2026-11-01T00:00:00Z', { latestAt: '2026-12-08T01:00:00Z' })]), seen: { 하늘: '2026-11-01T00:00:00Z' } }, dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', 'index.json']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }]);
  });
  it('dates works by latestAt through a real collector run with older history', async () => {
    const dataDir = await dir();
    const xml = await readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
    const options = { now: '2026-12-07T03:00:00.000Z', queries: ['출연 확정'], officialChannels: [], competitorChannels: [], sleep: async () => {}, dataDir, fetcher: async () => new Response(xml) };
    const first = await runCollector(options);
    await rm(path.join(dataDir, 'days'), { recursive: true });
    await writeFile(path.join(dataDir, 'latest.json'), JSON.stringify({ ...first, works: [], seen: { [first.works[0].key]: '2026-11-01T00:00:00Z' } }));
    const second = await runCollector(options);
    expect(second.works[0].firstSeenAt).toBe('2026-11-01T00:00:00Z');
    const latest = kstDate(second.works[0].latestAt);
    expect((await read(dataDir, `${latest}.json`)).works.map((w: Work) => w.key)).toContain(second.works[0].key);
    expect((await read(dataDir, 'index.json')).dates.map((d: { date: string }) => d.date)).toContain(latest);
    expect(await days(dataDir)).not.toContain('2026-11-01.json');
  });
  it('drops excluded and noise works from every kept day file on the next run', async () => {
    const dataDir = await dir();
    const noisy = work('소음', '2026-12-05T01:00:00Z', { articles: [{ title: '예능 출연 확정 - 매체', url: 'https://example.com/n', publishedAt: '2026-12-05T01:00:00Z', source: '매체' }] });
    const mixedNews = work('mixed', '2026-12-05T04:00:00Z', { articles: [noisy.articles[0], { title: '영화 개봉 - 매체', url: 'https://example.com/m', publishedAt: '2026-12-05T04:00:00Z', source: '매체' }] });
    await seed(dataDir, '2026-12-05.json', { date: '2026-12-05', updatedAt: run, works: [work(EXCLUDED_WORKS[0].key, '2026-12-05T02:00:00Z'), noisy, work('keep', '2026-12-05T03:00:00Z'), mixedNews] });
    await seed(dataDir, '2026-12-04.json', { date: '2026-12-04', updatedAt: run, works: [work(EXCLUDED_WORKS[1].key, '2026-12-04T02:00:00Z')] });
    await archiveSnapshot(snapshot(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-05.json')).works.map((w: Work) => w.key)).toEqual(['keep', 'mixed']);
    expect(await days(dataDir)).toEqual(['2026-12-05.json', '2026-12-08.json', 'index.json']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-05', count: 2 }]);
  });
  it('rewrites an untouched damaged day file canonically, or deletes it when nothing valid is left', async () => {
    const dataDir = await dir();
    await seed(dataDir, '2026-12-05.json', { works: [work('ok', '2026-12-05T01:00:00Z'), { key: 'bad' }] });
    await seed(dataDir, '2026-12-04.json', { date: '2026-12-04', works: [work('ok2', '2026-12-04T01:00:00Z')] });
    await seed(dataDir, '2026-12-03.json', { date: '2026-12-03', updatedAt: run, works: [{ key: 'bad' }] });
    await archiveSnapshot(snapshot(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-04.json', '2026-12-05.json', '2026-12-08.json', 'index.json']);
    expect(await read(dataDir, '2026-12-05.json')).toMatchObject({ date: '2026-12-05', updatedAt: run, works: [{ key: 'ok' }] });
    expect(await read(dataDir, '2026-12-04.json')).toMatchObject({ date: '2026-12-04', updatedAt: run, works: [{ key: 'ok2' }] });
  });
  it('does not rewrite healthy untouched day files', async () => {
    const dataDir = await dir();
    await archiveSnapshot(snapshot('2026-12-06T03:00:00Z', [work('old', '2026-12-05T01:00:00Z')]), dataDir);
    await archiveSnapshot(snapshot(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-05.json')).updatedAt).toBe('2026-12-06T03:00:00Z');
    const file = path.join(dataDir, 'days', '2026-12-05.json');
    await utimes(file, 1_000, 1_000);
    await archiveSnapshot(snapshot('2026-12-08T04:00:00Z', [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await stat(file)).mtimeMs).toBe(1_000_000);
  });
  it('counts the 30 days in KST, keeps malformed file names, and orders works by score', async () => {
    const dataDir = await dir();
    for (const name of ['2026-11-08', '2026-11-07']) await seed(dataDir, `${name}.json`, { date: name, updatedAt: run, works: [work('x', `${name}T01:00:00Z`)] });
    await seed(dataDir, '2026-13-45.json', 'keep');
    await archiveSnapshot(snapshot('2026-12-07T16:00:00Z', [work('a', '2026-12-08T01:00:00Z', { score: 1 }), work('b', '2026-12-08T02:00:00Z', { score: 5 })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-11-08.json', '2026-12-08.json', '2026-13-45.json', 'index.json']);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['b', 'a']);
  });
  it('dates a work by its newest article or official video', async () => {
    const dataDir = await dir();
    const teaser = { videoId: 'abcdefghijk', title: 't', url: 'https://example.com/v', publishedAt: '2026-12-08T01:00:00Z', channel: 'c' };
    const item = work('빛', '2026-12-07T01:00:00Z', { officialVideos: [teaser] });
    await archiveSnapshot(snapshot(run, [item]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', 'index.json']);
    await rm(path.join(dataDir, 'days'), { recursive: true });
    await seed(dataDir, '2026-12-08.json', { date: '2026-12-08', updatedAt: run, works: [item] });
    await archiveSnapshot(snapshot('2026-12-08T04:00:00Z', []), dataDir);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }]);
  });
  it('drops works whose title is later listed in NON_TITLES, and strips the outlet before the noise check', async () => {
    const dataDir = await dir();
    const actor = work(Array.from(NON_TITLES)[0], '2026-12-05T01:00:00Z');
    expect(NON_TITLES.has('출연 확정')).toBe(true);
    const spaced = work('출연확정', '2026-12-05T03:00:00Z', { title: '출연 확정' });
    const outlet = work('뮤지컬매체', '2026-12-05T02:00:00Z', { articles: [{ title: '영화 개봉 - 더뮤지컬', url: 'https://example.com/o', publishedAt: '2026-12-05T02:00:00Z', source: '더뮤지컬' }] });
    await seed(dataDir, '2026-12-05.json', { date: '2026-12-05', updatedAt: run, works: [actor, spaced, outlet] });
    await archiveSnapshot(snapshot(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-05.json')).works.map((w: Work) => w.key)).toEqual(['뮤지컬매체']);
  });
  it('dates a work by its article when its official video is older', async () => {
    const dataDir = await dir();
    const teaser = { videoId: 'abcdefghijk', title: 't', url: 'https://example.com/v', publishedAt: '2026-12-03T01:00:00Z', channel: 'c' };
    await archiveSnapshot(snapshot(run, [work('빛', '2026-12-01T01:00:00Z', { latestAt: '2026-12-08T01:00:00Z', officialVideos: [teaser] })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', 'index.json']);
  });
  it('keeps a work and its official video in the later day when the video leaves the feed', async () => {
    const dataDir = await dir();
    const video = (id: string, publishedAt: string) => ({ videoId: id, title: id, url: `https://example.com/${id}`, publishedAt, channel: 'c' });
    const teaser = video('abcdefghijk', '2026-12-08T01:00:00Z');
    const item = (over: Partial<Work>) => work('빛', '2026-12-07T01:00:00Z', over);
    await archiveSnapshot(snapshot(run, [item({ officialVideos: [teaser], score: 3 })]), dataDir);
    // The channel feed failed on the next accepted run: same article, no videos.
    await archiveSnapshot(snapshot('2026-12-08T09:00:00Z', [item({ score: 2 })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', 'index.json']);
    const stored = (await read(dataDir, '2026-12-08.json')).works[0];
    expect(stored.officialVideos).toEqual([teaser]);
    expect(stored.score).toBe(3);
    // A newer teaser joins, newest first, and the same videoId takes the current entry.
    const newer = video('lmnopqrstuv', '2026-12-08T05:00:00Z');
    await archiveSnapshot(snapshot('2026-12-08T10:00:00Z', [item({ officialVideos: [{ ...teaser, title: 'renamed' }, newer], score: 4 })]), dataDir);
    expect((await read(dataDir, '2026-12-08.json')).works[0].officialVideos).toEqual([newer, { ...teaser, title: 'renamed' }]);
    // Later the article leaves the 48 hour window and the work disappears from the run.
    await archiveSnapshot(snapshot('2026-12-10T03:00:00Z', []), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', 'index.json']);
    expect((await read(dataDir, '2026-12-08.json')).works[0].officialVideos).toHaveLength(2);
    // Videos older than the collector's 7 day window are not inherited when the work comes back.
    await archiveSnapshot(snapshot('2026-12-16T03:00:00Z', [item({ latestAt: '2026-12-16T01:00:00Z', score: 2 })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', '2026-12-16.json', 'index.json']);
    expect((await read(dataDir, '2026-12-16.json')).works[0]).toMatchObject({ officialVideos: [], score: 2 });
  });
});
