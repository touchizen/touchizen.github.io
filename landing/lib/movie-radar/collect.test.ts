import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { collectRadar } from './collect';
import { OFFICIAL_CHANNELS, COMPETITOR_CHANNELS } from './config';
import { kstDate, type Work } from './shared';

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

describe('day copies', () => {
  const feed = (items: string[][]) => `<rss><channel>${items.map(([title, at, url], i) => `<item><title>${title}</title><link>${url ?? `https://example.com/${i}`}</link><pubDate>${at}</pubDate></item>`).join('')}</channel></rss>`;
  const byDate = (works: Work[]) => Object.fromEntries(works.map(work => [kstDate(work.latestAt), work]));
  const article = (i: number, title: string, publishedAt: string) => ({ title, url: `https://example.com/${i}`, publishedAt, source: title.slice(title.lastIndexOf(' - ') + 3) });
  it('builds a copy of a work for each KST day it has articles, from that day\'s articles alone', async () => {
    const titles = ["영화 '하 늘' 출연 확정 - 매체A", "'하늘' 크랭크인 - 매체B", "[공식] '하늘' 크랭크인 - 매체C"];
    // 01:00 KST on 12-06, then 00:00 and 10:00 KST on 12-07.
    const xml = feed([[titles[0], '2026-12-05T16:00:00Z'], [titles[1], '2026-12-06T15:00:00Z'], [titles[2], '2026-12-07T01:00:00Z']]);
    const result = await collectRadar({ ...options, queries: ['q'], officialChannels: [], competitorChannels: [], fetcher: async () => new Response(xml) });
    expect(result.works).toMatchObject([{ key: '하늘', title: '하 늘', kind: 'film', events: ['casting', 'filming'], sourceCount: 3, official: true, latestAt: '2026-12-07T01:00:00.000Z', score: 5 }]);
    expect(result.works[0].articles).toHaveLength(3);
    // Title, kind and first sighting are the whole window's; the rest is the day's own.
    const whole = { key: '하늘', title: '하 늘', kind: 'film', firstSeenAt: '2026-12-05T16:00:00.000Z', fresh: true, officialVideos: [], competitorVideos: [] };
    expect(byDate(result.days)).toEqual({
      '2026-12-07': { ...whole, events: ['filming'], sourceCount: 2, official: true, latestAt: '2026-12-07T01:00:00.000Z', score: 4,
        articles: [article(2, titles[2], '2026-12-07T01:00:00.000Z'), article(1, titles[1], '2026-12-06T15:00:00.000Z')] },
      '2026-12-06': { ...whole, events: ['casting'], sourceCount: 1, official: false, latestAt: '2026-12-05T16:00:00.000Z', score: 1, articles: [article(0, titles[0], '2026-12-05T16:00:00.000Z')] },
    });
    expect(result.days).toHaveLength(2);
  });
  it('keeps only the official videos of its own day in a copy, and never files a work on a day with only a video', async () => {
    const result = await collectRadar({ ...options, fetcher: async url => new Response(String(url).includes('news.google.com') ? news : videos) });
    // Every article is from 12-07 KST; the 사짜 변호사 trailer is from 08:00 KST on 12-06, the 현혹 teaser from 08:00 KST on 12-07.
    expect(result.works.find(w => w.key === '사짜변호사')).toMatchObject({ officialVideos: [{ videoId: 'lmnopqrstuv' }], score: 5 });
    expect(result.days.map(w => kstDate(w.latestAt))).toEqual(result.days.map(() => '2026-12-07'));
    expect(result.days.map(w => w.key).sort()).toEqual(result.works.map(w => w.key).sort());
    expect(result.days.find(w => w.key === '사짜변호사')).toMatchObject({ officialVideos: [], sourceCount: 2, official: true, score: 4 });
    expect(result.days.find(w => w.key === '현혹')).toMatchObject({ officialVideos: [{ videoId: 'abcdefghijk' }], score: 3 });
    // Rival coverage is a notice about the work, not news of the day.
    expect(result.days.filter(copy => copy.competitorVideos.length)).not.toHaveLength(0);
    for (const copy of result.days) expect(copy.competitorVideos).toEqual(result.works.find(w => w.key === copy.key)!.competitorVideos);
  });
  it('files an article that passes only thanks to an official video of another day under its own day, without that video', async () => {
    // 10:00 KST on 12-07; the teaser is from 08:00 KST on 12-06. A still headline without a drama clue needs a matching video.
    const xml = feed([["'별빛' 첫 스틸 공개 - 매체A", '2026-12-07T01:00:00Z']]);
    const teaser = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>zyxwvutsrqp</yt:videoId><title>별빛 | 공식 티저</title><published>2026-12-05T23:00:00+00:00</published></entry></feed>';
    const result = await collectRadar({ ...options, queries: ['q'], competitorChannels: [], fetcher: async url => new Response(String(url).includes('news.google.com') ? xml : teaser) });
    expect(result.works).toMatchObject([{ key: '별빛', officialVideos: [{ videoId: 'zyxwvutsrqp' }], score: 2 }]);
    expect(result.days).toMatchObject([{ key: '별빛', latestAt: '2026-12-07T01:00:00.000Z', events: ['still'], officialVideos: [], score: 1 }]);
    expect(result.days).toHaveLength(1);
  });
  it('counts an article once, at its earliest sighting, when two queries date the same URL on both sides of KST midnight', async () => {
    const url = 'https://example.com/same';
    // 23:50 KST on 12-06 from one query, 00:05 KST on 12-07 from the other.
    const xml = (at: string) => feed([["'하늘' 출연 확정 - 매체A", at, url]]);
    const result = await collectRadar({ ...options, queries: ['qa', 'qb'], officialChannels: [], competitorChannels: [], fetcher: async request => new Response(xml(String(request).includes('q=qa%20') ? '2026-12-06T14:50:00Z' : '2026-12-06T15:05:00Z')) });
    expect(result.works).toMatchObject([{ key: '하늘', latestAt: '2026-12-06T14:50:00.000Z', articles: [{ url, publishedAt: '2026-12-06T14:50:00.000Z' }] }]);
    expect(result.days).toMatchObject([{ key: '하늘', latestAt: '2026-12-06T14:50:00.000Z', articles: [{ url, publishedAt: '2026-12-06T14:50:00.000Z' }] }]);
    expect(result.days).toHaveLength(1);
  });
  it('counts an article once, at its earliest sighting, when Google News re-issues it under a new URL', async () => {
    // Same outlet and headline: 19:00 KST on 12-06, then under a new URL at 06:00 KST on 12-07.
    const title = "'하늘' 출연 확정 - 매체A";
    const xml = feed([[title, '2026-12-06T21:00:00Z', 'https://example.com/reissued'], [title, '2026-12-06T10:00:00Z', 'https://example.com/first']]);
    const result = await collectRadar({ ...options, queries: ['q'], officialChannels: [], competitorChannels: [], fetcher: async () => new Response(xml) });
    expect(result.works).toHaveLength(1);
    expect(result.works[0].articles).toEqual([{ title, url: 'https://example.com/first', publishedAt: '2026-12-06T10:00:00.000Z', source: '매체A' }]);
    expect(result.days).toMatchObject([{ key: '하늘', latestAt: '2026-12-06T10:00:00.000Z', articles: [{ url: 'https://example.com/first' }] }]);
    expect(result.days).toHaveLength(1);
  });
});

it('keeps firstSeenAt for a work that still gets articles after 60 days', async () => {
  const snapshot = await collectRadar({ ...options, previous: [{ key: '사짜변호사', firstSeenAt: '2026-10-08T03:00:00Z' }], fetcher: async url => new Response(String(url).includes('news.google.com') ? news : videos) });
  const work = snapshot.works.find(w => w.key === '사짜변호사')!;
  expect(work.firstSeenAt).toBe('2026-10-08T03:00:00Z');
  expect(work.fresh).toBe(false);
  expect(snapshot.seen?.['사짜변호사']).toBe('2026-10-08T03:00:00Z');
  expect(snapshot.days.find(w => w.key === '사짜변호사')).toMatchObject({ firstSeenAt: '2026-10-08T03:00:00Z', fresh: false });
});
