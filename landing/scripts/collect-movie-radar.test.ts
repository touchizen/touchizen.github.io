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
  it('records this run\'s works in seen', async () => {
    const dataDir = await dir();
    const xml = await readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
    const saved = await runCollector({ ...options, dataDir, fetcher: async () => new Response(xml) });
    expect(saved.seen?.[saved.works[0].key]).toBe(saved.works[0].firstSeenAt);
  });
  it('leaves the previous file byte-for-byte intact on total news failure', async () => {
    const dataDir = await dir();
    const old = '{"generatedAt":"yesterday","works":[],"errors":[]}\n';
    await writeFile(path.join(dataDir, 'latest.json'), old);
    await expect(runCollector({ ...options, dataDir, fetcher: async () => new Response('down', { status: 503 }) })).rejects.toThrow(/all news feeds failed/);
    expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe(old);
  });
});

it.each(['{"works":', '{"works":[null,{}, {"key":"사짜변호사","firstSeenAt":"bad"}, {"key":"사짜변호사","firstSeenAt":"2026-12-01T00:00:00Z"}]}', '{"works":null}', 'null'])('recovers usable history from a damaged snapshot: %s', async old => {
  const dataDir = await dir();
  await writeFile(path.join(dataDir, 'latest.json'), old);
  const xml = await readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
  const result = await runCollector({ ...options, dataDir, fetcher: async () => new Response(xml) });
  expect(result.works.length).toBeGreaterThan(0);
  if (old.includes('2026-12-01')) expect(result.works[0].firstSeenAt).toBe('2026-12-01T00:00:00Z');
  expect(JSON.parse(await readFile(path.join(dataDir, 'latest.json'), 'utf8'))).toEqual(result);
});

it('keeps truncated JSON intact when new collection fails', async () => {
  const dataDir = await dir();
  const old = '{"works":';
  await writeFile(path.join(dataDir, 'latest.json'), old);
  await expect(runCollector({ ...options, dataDir, fetcher: async () => new Response('down', { status: 503 }) })).rejects.toThrow(/all news feeds failed/);
  expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe(old);
});

it('remembers firstSeenAt after disappearance and prunes history older than 60 days', async () => {
  const dataDir = await dir();
  const xml = await readFile('lib/__fixtures__/movie-radar/news.xml', 'utf8');
  await writeFile(path.join(dataDir, 'latest.json'), JSON.stringify({ works: [], seen: {
    사짜변호사: '2026-12-01T00:00:00Z', expired: '2026-10-01T00:00:00Z', boundary: '2026-10-08T03:00:00Z', recent: '2026-10-08T03:00:01Z', invalid: 'bad', future: '2027-01-01T00:00:00Z',
  } }));
  await runCollector({ ...options, dataDir, fetcher: async () => new Response('<rss><channel></channel></rss>') });
  const empty = JSON.parse(await readFile(path.join(dataDir, 'latest.json'), 'utf8'));
  expect(empty.works).toEqual([]);
  expect(empty.seen).toEqual({ 사짜변호사: '2026-12-01T00:00:00Z', recent: '2026-10-08T03:00:01Z' });
  const result = await runCollector({ ...options, dataDir, fetcher: async () => new Response(xml) });
  expect(result.works[0].firstSeenAt).toBe('2026-12-01T00:00:00Z');
  expect(result.works[0].fresh).toBe(false);
});

it('prunes works 60 days after they were last seen, ignores future lastSeen, and drops pruned lastSeen entries', async () => {
  const dataDir = await dir();
  await writeFile(path.join(dataDir, 'latest.json'), JSON.stringify({ works: [], seen: {
    stale: '2026-08-01T00:00:00Z', kept: '2026-08-01T00:00:00Z', future: '2026-08-01T00:00:00Z',
  }, lastSeen: {
    stale: '2026-10-01T00:00:00Z', kept: '2026-11-01T00:00:00Z', future: '2027-01-01T00:00:00Z',
  } }));
  const result = await runCollector({ ...options, dataDir, fetcher: async () => new Response('<rss><channel></channel></rss>') });
  expect(result.seen).toEqual({ kept: '2026-08-01T00:00:00Z' });
  expect(result.lastSeen).toEqual({ kept: '2026-11-01T00:00:00Z' });
});

it('keeps a long-known work through a missed run and does not mark it new again', async () => {
  const dataDir = await dir();
  const feed = (title: string, pub: string) => `<rss><channel><item><title>${title} - 출처</title><link>https://example.com/${encodeURIComponent(title)}</link><pubDate>${pub}</pubDate></item></channel></rss>`;
  const run = (now: string, failing: string[]) => runCollector({ ...options, now, dataDir, queries: ['qa', 'qb', 'qc'], fetcher: async url => {
    const query = ['qa', 'qb', 'qc'].find(q => String(url).includes(`q=${q}%20`))!;
    if (failing.includes(query)) return new Response('down', { status: 503 });
    return new Response(query === 'qa' ? feed("'하늘' 출연 확정", 'Mon, 07 Dec 2026 01:00:00 GMT') : feed("'바다' 출연 확정", 'Mon, 07 Dec 2026 01:00:00 GMT'));
  } });
  await writeFile(path.join(dataDir, 'latest.json'), JSON.stringify({ works: [], seen: { 하늘: '2026-10-01T00:00:00Z' } }));
  await run('2026-12-07T03:00:00.000Z', []);
  await run('2026-12-07T15:00:00.000Z', ['qa']);
  const third = await run('2026-12-08T03:00:00.000Z', []);
  const work = third.works.find(w => w.key === '하늘')!;
  expect(work.firstSeenAt).toBe('2026-10-01T00:00:00Z');
  expect(work.fresh).toBe(false);
  expect(third.seen?.하늘).toBe('2026-10-01T00:00:00Z');
});
