import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { collectRadar } from './collect';
import { OFFICIAL_CHANNELS, COMPETITOR_CHANNELS } from './config';

const news = readFileSync('lib/__fixtures__/movie-radar/news.xml', 'utf8');
const videos = readFileSync('lib/__fixtures__/movie-radar/videos.xml', 'utf8');
const now = '2026-12-07T03:00:00.000Z';
const options = { now, queries: ['출연 확정', '캐스팅 확정'], officialChannels: [OFFICIAL_CHANNELS[5]], competitorChannels: COMPETITOR_CHANNELS, sleep: async () => {} };

describe('collection', () => {
  it('collects with a generic User-Agent, deadline and spacing between requests', async () => {
    const requests: string[] = [];
    const sleep = vi.fn(async () => {});
    const snapshot = await collectRadar({ ...options, sleep, fetcher: async (url, init) => {
      requests.push(String(url));
      expect(init?.headers).toEqual({ 'User-Agent': 'MovieRadar/1.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(String(url).includes('news.google.com') ? news : videos);
    } });
    expect(requests).toHaveLength(4);
    expect(sleep.mock.calls).toEqual([[250], [250], [250]]);
    expect(snapshot).toMatchObject({ generatedAt: now, windowHours: 48, errors: [] });
    expect(snapshot.works[0].sourceCount).toBe(2);
  });
  it('records individual HTTP, invalid XML and network errors without losing successful news', async () => {
    const snapshot = await collectRadar({ ...options, fetcher: async url => {
      if (String(url).includes(encodeURIComponent('캐스팅'))) return new Response('error', { status: 503 });
      if (String(url).includes(OFFICIAL_CHANNELS[5].id)) return new Response('<html>blocked</html>');
      if (String(url).includes(COMPETITOR_CHANNELS[0].id)) throw new Error('network unavailable');
      return new Response(news);
    } });
    expect(snapshot.works).toHaveLength(4);
    expect(snapshot.errors).toHaveLength(3);
    expect(snapshot.errors.join(' ')).toMatch(/503/);
    expect(snapshot.errors.join(' ')).toMatch(/Atom/);
    expect(snapshot.errors.join(' ')).toMatch(/매드무비.*network unavailable/);
  });
  it('rejects when all news requests fail, even if video feeds succeed', async () => {
    await expect(collectRadar({ ...options, fetcher: async url => new Response(String(url).includes('news.google.com') ? '<html>blocked</html>' : videos) })).rejects.toThrow(/all news feeds failed/);
  });
  it('accepts a valid empty news feed', async () => {
    const result = await collectRadar({ ...options, fetcher: async url => new Response(String(url).includes('news.google.com') ? '<rss><channel></channel></rss>' : videos) });
    expect(result.works).toEqual([]);
  });
  it('aborts a stalled request and continues to a working news feed', async () => {
    const result = await collectRadar({ ...options, timeoutMs: 5, fetcher: async (url, init) => {
      if (String(url).includes(encodeURIComponent('출연'))) return new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('timeout')), { once: true }));
      return new Response(String(url).includes('news.google.com') ? news : videos);
    } });
    expect(result.works.length).toBeGreaterThan(0);
    expect(result.errors[0]).toContain('timeout');
  });
});

it.each(['<title>bad - source</title><link>https://example.com</link><pubDate>never</pubDate>', '<pubDate>2026-12-07</pubDate>'])('rejects feeds whose existing items all fail parsing: %s', async item => {
  await expect(collectRadar({ ...options, fetcher: async () => new Response(`<rss><channel><item>${item}</item></channel></rss>`) })).rejects.toThrow(/all news feeds failed/);
});

it.each(['<rss><channel/></rss>', '<rss><channel><item><title>unrelated - source</title><link>https://example.com</link><pubDate>2026-12-07</pubDate></item></channel></rss>'])('keeps the snapshot when incomplete news produces no works: %s', async xml => {
  let calls = 0;
  await expect(collectRadar({ ...options, officialChannels: [], competitorChannels: [], fetcher: async () => ++calls === 1 ? new Response(xml) : new Response('down', { status: 503 }) })).rejects.toThrow(/incomplete news collection.*keeping latest.json/);
});

it('keeps the snapshot when most news queries fail even though some works are found', async () => {
  let calls = 0;
  await expect(collectRadar({ ...options, queries: ['a', 'b', 'c'], officialChannels: [], competitorChannels: [], fetcher: async () => ++calls === 1 ? new Response(news) : new Response('down', { status: 429 }) })).rejects.toThrow(/incomplete news collection.*keeping latest.json/);
});

it('keeps firstSeenAt for a work that still gets articles after 60 days', async () => {
  const snapshot = await collectRadar({ ...options, previous: [{ key: '사짜변호사', firstSeenAt: '2026-10-08T03:00:00Z' }], fetcher: async url => new Response(String(url).includes('news.google.com') ? news : videos) });
  const work = snapshot.works.find(w => w.key === '사짜변호사')!;
  expect(work.firstSeenAt).toBe('2026-10-08T03:00:00Z');
  expect(work.fresh).toBe(false);
  expect(snapshot.seen?.['사짜변호사']).toBe('2026-10-08T03:00:00Z');
});
