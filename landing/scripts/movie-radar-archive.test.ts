import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { archiveSnapshot, runCollector } from './collect-movie-radar';
import { EXCLUDED_WORKS, NON_TITLES } from '../lib/movie-radar/config';
import { kstDate, type Work } from '../lib/movie-radar/shared';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
const dir = async () => { const value = await mkdtemp(path.join(process.cwd(), '.radar-test-')); dirs.push(value); return value; };
// One day's copy of a work: its article, and so latestAt, fall at `at`.
const work = (key: string, at: string, over: Partial<Work> = {}): Work => ({
  key, title: key, events: ['casting'], sourceCount: 1, official: false, kind: 'film', firstSeenAt: at, latestAt: at, fresh: true,
  articles: [{ title: 't', url: `https://example.com/${key}`, publishedAt: at, source: 's' }], officialVideos: [], competitorVideos: [], score: 1, ...over,
});
const collected = (generatedAt: string, days: Work[]) => ({ generatedAt, days });
const read = async (dataDir: string, name: string) => JSON.parse(await readFile(path.join(dataDir, 'days', name), 'utf8'));
const days = (dataDir: string) => readdir(path.join(dataDir, 'days')).then(names => names.sort());
const run = '2026-12-08T03:00:00.000Z';
const fixture = () => readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
const collectorOptions = (dataDir: string) => ({ now: '2026-12-07T03:00:00.000Z', queries: ['출연 확정'], officialChannels: [], competitorChannels: [], sleep: async () => {}, dataDir });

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
  it('files each copy under the KST date of its latest article, including 23:30 KST', async () => {
    const dataDir = await dir();
    await archiveSnapshot(collected(run, [work('a', '2026-12-07T14:30:00Z'), work('b', '2026-12-07T15:00:00Z'), work('c', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-07.json', '2026-12-08.json', 'index.json']);
    const first = await read(dataDir, '2026-12-07.json');
    expect(first).toMatchObject({ date: '2026-12-07', updatedAt: run });
    expect(first.works.map((w: Work) => w.key)).toEqual(['a']);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key).sort()).toEqual(['b', 'c']);
  });
  it('replaces by key and keeps works that are absent from this run', async () => {
    const dataDir = await dir();
    await archiveSnapshot(collected(run, [work('a', '2026-12-08T01:00:00Z', { score: 1 }), work('b', '2026-12-08T02:00:00Z')]), dataDir);
    await archiveSnapshot(collected('2026-12-08T09:00:00.000Z', [work('a', '2026-12-08T01:00:00Z', { score: 5 })]), dataDir);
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
    await archiveSnapshot(collected(run, [work('old', '2026-10-01T00:00:00Z'), work('new', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-11-05.json.tmp', '2026-11-08.json', '2026-12-08.json', 'index.json', 'notes.txt']);
    expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe('keep');
  });
  it('lists kept dates newest first with their counts', async () => {
    const dataDir = await dir();
    await archiveSnapshot(collected(run, [work('a', '2026-12-06T01:00:00Z'), work('b', '2026-12-08T01:00:00Z'), work('c', '2026-12-08T02:00:00Z'), work('d', '2026-11-20T01:00:00Z')]), dataDir);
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
    await archiveSnapshot(collected(run, [work('fresh', '2026-12-08T01:00:00Z'), work('also', '2026-12-07T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key).sort()).toEqual(['fresh', 'kept']);
    expect((await read(dataDir, '2026-12-07.json')).works.map((w: Work) => w.key)).toEqual(['also']);
    expect(await days(dataDir)).not.toContain('2026-12-06.json');
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 2 }, { date: '2026-12-07', count: 1 }]);
    expect((await days(dataDir)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });
  it('writes day files with the collector and nothing on a rejected run', async () => {
    const dataDir = await dir();
    const options = collectorOptions(dataDir);
    await expect(runCollector({ ...options, fetcher: async () => new Response('down', { status: 500 }) })).rejects.toThrow();
    expect(await readdir(dataDir)).toEqual([]);
    const xml = await fixture();
    const saved = await runCollector({ ...options, fetcher: async () => new Response(xml) });
    const index = await read(dataDir, 'index.json');
    // Every fixture article is from 12-07 KST, so each work has exactly one day copy.
    expect(index.dates.reduce((sum: number, d: { count: number }) => sum + d.count, 0)).toBe(saved.works.length);
    expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe(JSON.stringify(saved, null, 2) + '\n');
  });
  it('writes day copies holding only their own date\'s news through a real collector run, and leaves latest.json whole', async () => {
    const dataDir = await dir();
    // Move one '사짜변호사' article to 05:00 KST on 12-06; the other stays at 10:00 KST on 12-07.
    const xml = (await fixture()).replace('articles/2</link><pubDate>Mon, 07 Dec 2026 02:00:00 GMT', 'articles/2</link><pubDate>Sat, 05 Dec 2026 20:00:00 GMT');
    const saved = await runCollector({ ...collectorOptions(dataDir), fetcher: async () => new Response(xml) });
    const latest = JSON.parse(await readFile(path.join(dataDir, 'latest.json'), 'utf8'));
    expect(latest).toEqual(saved);
    expect(Object.keys(latest)).toEqual(['generatedAt', 'windowHours', 'works', 'errors', 'seen', 'lastSeen']);
    expect(latest.works.find((w: Work) => w.key === '사짜변호사')).toMatchObject({ sourceCount: 2, official: true, score: 4, latestAt: '2026-12-07T01:00:00.000Z' });
    expect(latest.works.find((w: Work) => w.key === '사짜변호사').articles).toHaveLength(2);
    const index = await read(dataDir, 'index.json');
    expect(index.dates).toEqual([{ date: '2026-12-07', count: saved.works.length }, { date: '2026-12-06', count: 1 }]);
    for (const { date } of index.dates) {
      for (const stored of (await read(dataDir, `${date}.json`)).works as Work[]) {
        expect([...stored.articles, ...stored.officialVideos].map(item => kstDate(item.publishedAt)), `${date} ${stored.key}`).toEqual([...stored.articles, ...stored.officialVideos].map(() => date));
      }
    }
    expect((await read(dataDir, '2026-12-06.json')).works).toMatchObject([{ key: '사짜변호사', sourceCount: 1, official: false, score: 1, latestAt: '2026-12-05T20:00:00.000Z', firstSeenAt: '2026-12-05T20:00:00.000Z' }]);
    expect((await read(dataDir, '2026-12-07.json')).works.find((w: Work) => w.key === '사짜변호사')).toMatchObject({ sourceCount: 1, official: true, score: 3, firstSeenAt: '2026-12-05T20:00:00.000Z' });
  });
  it('keeps the earlier day as it was when follow-up news files a work under a newer day', async () => {
    const dataDir = await dir();
    const raw = (name: string) => readFile(path.join(dataDir, 'days', name), 'utf8');
    await archiveSnapshot(collected('2026-12-07T10:00:00Z', [work('x', '2026-12-07T01:00:00Z'), work('y', '2026-12-07T02:00:00Z')]), dataDir);
    const before = await raw('2026-12-07.json');
    await archiveSnapshot(collected(run, [work('x', '2026-12-08T01:00:00Z', { firstSeenAt: '2026-12-07T01:00:00Z', score: 4 })]), dataDir);
    expect(await raw('2026-12-07.json')).toBe(before);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['x']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-07', count: 2 }]);
    // More news the same day replaces only that day's copy.
    await archiveSnapshot(collected('2026-12-08T04:00:00Z', [work('x', '2026-12-08T03:30:00Z', { firstSeenAt: '2026-12-07T01:00:00Z', score: 6 }), work('y', '2026-12-08T03:00:00Z', { firstSeenAt: '2026-12-07T02:00:00Z' })]), dataDir);
    expect(await raw('2026-12-07.json')).toBe(before);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => [w.key, w.score])).toEqual([['x', 6], ['y', 1]]);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 2 }, { date: '2026-12-07', count: 2 }]);
  });
  it('keeps a stored copy of a day that scores higher, or as high with more articles, otherwise takes the run\'s copy, and leaves other days as written', async () => {
    const dataDir = await dir();
    const raw = (name: string) => readFile(path.join(dataDir, 'days', name), 'utf8');
    const teaser = { videoId: 'abcdefghijk', title: 't', url: 'https://example.com/v', publishedAt: '2026-12-07T05:00:00Z', channel: 'c' };
    const x = (at: string, over: Partial<Work>) => work('x', at, { firstSeenAt: '2026-12-07T01:00:00Z', ...over });
    const two = [1, 2].map(i => ({ title: `t${i}`, url: `https://example.com/x${i}`, publishedAt: '2026-12-07T01:00:00Z', source: `s${i}` }));
    await archiveSnapshot(collected('2026-12-07T10:00:00Z', [x('2026-12-07T01:00:00Z', { articles: two, officialVideos: [teaser], sourceCount: 2, score: 3 }), work('y', '2026-12-07T02:00:00Z')]), dataDir);
    const earlier = await raw('2026-12-07.json');
    const stamped = (updatedAt: string) => earlier.replace('"updatedAt": "2026-12-07T10:00:00Z"', `"updatedAt": "${updatedAt}"`);
    await archiveSnapshot(collected(run, [x('2026-12-08T01:00:00Z', { score: 6 })]), dataDir);
    const newer = await raw('2026-12-08.json');
    // The channel feed failed and an article aged out of the 48 hour window: this run sees a poorer 12-07.
    await archiveSnapshot(collected('2026-12-08T09:00:00Z', [x('2026-12-07T01:00:00Z', { score: 1 })]), dataDir);
    expect(await raw('2026-12-07.json')).toBe(stamped('2026-12-08T09:00:00Z'));
    expect(await raw('2026-12-08.json')).toBe(newer);
    // As high a score with fewer articles does not replace it either.
    await archiveSnapshot(collected('2026-12-08T10:00:00Z', [x('2026-12-07T01:00:00Z', { events: ['still'], score: 3 })]), dataDir);
    expect(await raw('2026-12-07.json')).toBe(stamped('2026-12-08T10:00:00Z'));
    // As high a score with as many articles replaces it, and so does a higher score with fewer.
    await archiveSnapshot(collected('2026-12-08T11:00:00Z', [x('2026-12-07T01:00:00Z', { articles: two, events: ['still'], score: 3 })]), dataDir);
    expect((await read(dataDir, '2026-12-07.json')).works.find((w: Work) => w.key === 'x')).toMatchObject({ events: ['still'], officialVideos: [], score: 3 });
    await archiveSnapshot(collected('2026-12-08T12:00:00Z', [x('2026-12-07T01:00:00Z', { events: ['poster'], score: 4 })]), dataDir);
    expect((await read(dataDir, '2026-12-07.json')).works.map((w: Work) => [w.key, w.events, w.articles.length, w.score])).toEqual([['x', ['poster'], 1, 4], ['y', ['casting'], 1, 1]]);
    expect(await raw('2026-12-08.json')).toBe(newer);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-07', count: 2 }]);
  });
  it('keeps an earlier day\'s copy through a real collector run that sees fewer of its articles at the same score', async () => {
    const dataDir = await dir();
    // One outlet, both at 12-08 KST: 08:30 and 14:00.
    const xml = `<rss><channel><item><title>'하늘' 출연 확정 - 매체A</title><link>https://example.com/1</link><pubDate>2026-12-07T23:30:00Z</pubDate></item><item><title>영화 '하늘' 크랭크인 - 매체A</title><link>https://example.com/2</link><pubDate>2026-12-08T05:00:00Z</pubDate></item></channel></rss>`;
    const options = { ...collectorOptions(dataDir), fetcher: async () => new Response(xml) };
    await runCollector({ ...options, now: '2026-12-09T00:07:00.000Z' });
    const first = (await read(dataDir, '2026-12-08.json')).works;
    expect(first).toMatchObject([{ key: '하늘', events: ['casting', 'filming'], score: 1, articles: [{ url: 'https://example.com/2' }, { url: 'https://example.com/1' }] }]);
    // The 출연 확정 article has left the 48 hour window: this run's 12-08 copy has one article and the same score.
    const second = await runCollector({ ...options, now: '2026-12-10T00:07:00.000Z' });
    expect(second.works).toMatchObject([{ key: '하늘', events: ['filming'], score: 1 }]);
    expect((await read(dataDir, '2026-12-08.json')).works).toEqual(first);
  });
  it('removes a stored copy that is now rejected, however high its score, and files this run\'s copy of the same work', async () => {
    const dataDir = await dir();
    const noise = { title: '예능 출연 확정 - 매체', url: 'https://example.com/n', publishedAt: '2026-12-08T01:00:00Z', source: '매체' };
    await seed(dataDir, '2026-12-08.json', { date: '2026-12-08', updatedAt: run, works: [
      work('하늘', '2026-12-08T01:00:00Z', { articles: [noise], score: 9 }),
      work('출연확정', '2026-12-08T01:00:00Z', { title: '출연 확정', score: 9 }),
      work(EXCLUDED_WORKS[0].key, '2026-12-08T01:00:00Z', { score: 9 }),
    ] });
    await archiveSnapshot(collected(run, [work('하늘', '2026-12-08T02:00:00Z'), work('출연확정', '2026-12-08T02:00:00Z'), work('별', '2026-12-08T02:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => [w.key, w.title, w.score])).toEqual([['별', '별', 1], ['출연확정', '출연확정', 1], ['하늘', '하늘', 1]]);
  });
  it('orders works of equal score by key, stored or fresh', async () => {
    const dataDir = await dir();
    await seed(dataDir, '2026-12-08.json', { date: '2026-12-08', updatedAt: run, works: [work('b', '2026-12-08T01:00:00Z')] });
    await archiveSnapshot(collected(run, [work('a', '2026-12-08T02:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['a', 'b']);
  });
  it('files a long-running work under today when new news arrives, however old its first sighting', async () => {
    const dataDir = await dir();
    await archiveSnapshot(collected(run, [work('하늘', '2026-12-08T01:00:00Z', { firstSeenAt: '2026-11-01T00:00:00Z' })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-08.json', 'index.json']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }]);
  });
  it('dates works by latestAt through a real collector run with older history', async () => {
    const dataDir = await dir();
    const xml = await fixture();
    const options = { ...collectorOptions(dataDir), fetcher: async () => new Response(xml) };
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
    await archiveSnapshot(collected(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-05.json')).works.map((w: Work) => w.key)).toEqual(['keep', 'mixed']);
    expect(await days(dataDir)).toEqual(['2026-12-05.json', '2026-12-08.json', 'index.json']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }, { date: '2026-12-05', count: 2 }]);
  });
  it('rewrites an untouched damaged day file canonically, or deletes it when nothing valid is left', async () => {
    const dataDir = await dir();
    await seed(dataDir, '2026-12-05.json', { works: [work('ok', '2026-12-05T01:00:00Z'), { key: 'bad' }] });
    await seed(dataDir, '2026-12-04.json', { date: '2026-12-04', works: [work('ok2', '2026-12-04T01:00:00Z')] });
    await seed(dataDir, '2026-12-03.json', { date: '2026-12-03', updatedAt: run, works: [{ key: 'bad' }] });
    await archiveSnapshot(collected(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-04.json', '2026-12-05.json', '2026-12-08.json', 'index.json']);
    expect(await read(dataDir, '2026-12-05.json')).toMatchObject({ date: '2026-12-05', updatedAt: run, works: [{ key: 'ok' }] });
    expect(await read(dataDir, '2026-12-04.json')).toMatchObject({ date: '2026-12-04', updatedAt: run, works: [{ key: 'ok2' }] });
  });
  it('replaces an invalid stored updatedAt of an untouched day with the run\'s', async () => {
    const dataDir = await dir();
    await seed(dataDir, '2026-12-05.json', { date: '2026-12-05', updatedAt: 'garbage', works: [work('ok', '2026-12-05T01:00:00Z')] });
    await archiveSnapshot(collected(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect(await read(dataDir, '2026-12-05.json')).toEqual({ date: '2026-12-05', updatedAt: run, works: [work('ok', '2026-12-05T01:00:00Z')] });
  });
  it('does not rewrite healthy untouched day files', async () => {
    const dataDir = await dir();
    await archiveSnapshot(collected('2026-12-06T03:00:00Z', [work('old', '2026-12-05T01:00:00Z')]), dataDir);
    await archiveSnapshot(collected(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-05.json')).updatedAt).toBe('2026-12-06T03:00:00Z');
    const file = path.join(dataDir, 'days', '2026-12-05.json');
    await utimes(file, 1_000, 1_000);
    await archiveSnapshot(collected('2026-12-08T04:00:00Z', [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await stat(file)).mtimeMs).toBe(1_000_000);
  });
  it('counts the 30 days in KST, keeps malformed file names, and orders works by score', async () => {
    const dataDir = await dir();
    for (const name of ['2026-11-08', '2026-11-07']) await seed(dataDir, `${name}.json`, { date: name, updatedAt: run, works: [work('x', `${name}T01:00:00Z`)] });
    await seed(dataDir, '2026-13-45.json', 'keep');
    await archiveSnapshot(collected('2026-12-07T16:00:00Z', [work('a', '2026-12-08T01:00:00Z', { score: 1 }), work('b', '2026-12-08T02:00:00Z', { score: 5 })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-11-08.json', '2026-12-08.json', '2026-13-45.json', 'index.json']);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['b', 'a']);
  });
  it('dates a copy by its latest article whatever its official videos, and drops a stored copy filed under a video\'s date', async () => {
    const dataDir = await dir();
    const video = (publishedAt: string) => ({ videoId: 'abcdefghijk', title: 't', url: 'https://example.com/v', publishedAt, channel: 'c' });
    await archiveSnapshot(collected(run, [work('빛', '2026-12-07T01:00:00Z', { officialVideos: [video('2026-12-08T01:00:00Z')] }), work('별', '2026-12-08T01:00:00Z', { officialVideos: [video('2026-12-03T01:00:00Z')] })]), dataDir);
    expect(await days(dataDir)).toEqual(['2026-12-07.json', '2026-12-08.json', 'index.json']);
    expect((await read(dataDir, '2026-12-07.json')).works.map((w: Work) => w.key)).toEqual(['빛']);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['별']);
    // The old rule filed a work under the date of its newest official video.
    await rm(path.join(dataDir, 'days'), { recursive: true });
    await seed(dataDir, '2026-12-08.json', { date: '2026-12-08', updatedAt: run, works: [work('빛', '2026-12-07T01:00:00Z', { officialVideos: [video('2026-12-08T01:00:00Z')] }), work('별', '2026-12-08T01:00:00Z')] });
    await archiveSnapshot(collected('2026-12-08T04:00:00Z', []), dataDir);
    expect((await read(dataDir, '2026-12-08.json')).works.map((w: Work) => w.key)).toEqual(['별']);
    expect((await read(dataDir, 'index.json')).dates).toEqual([{ date: '2026-12-08', count: 1 }]);
  });
  it('drops works whose title is later listed in NON_TITLES, and strips the outlet before the noise check', async () => {
    const dataDir = await dir();
    const actor = work(Array.from(NON_TITLES)[0], '2026-12-05T01:00:00Z');
    expect(NON_TITLES.has('출연 확정')).toBe(true);
    const spaced = work('출연확정', '2026-12-05T03:00:00Z', { title: '출연 확정' });
    const outlet = work('뮤지컬매체', '2026-12-05T02:00:00Z', { articles: [{ title: '영화 개봉 - 더뮤지컬', url: 'https://example.com/o', publishedAt: '2026-12-05T02:00:00Z', source: '더뮤지컬' }] });
    await seed(dataDir, '2026-12-05.json', { date: '2026-12-05', updatedAt: run, works: [actor, spaced, outlet] });
    await archiveSnapshot(collected(run, [work('now', '2026-12-08T01:00:00Z')]), dataDir);
    expect((await read(dataDir, '2026-12-05.json')).works.map((w: Work) => w.key)).toEqual(['뮤지컬매체']);
  });
});
