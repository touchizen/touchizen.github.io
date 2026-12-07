import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseNews, parseVideos, type NewsItem, type Video } from './feeds';
import { OFFICIAL_CHANNELS } from './config';
import { extractTitles, normalizeTitle, classifyEvents, buildWorks, isFresh } from './works';

const now = '2026-12-07T03:00:00.000Z';
const news = parseNews(readFileSync('lib/__fixtures__/movie-radar/news.xml', 'utf8'));
const videos = parseVideos(readFileSync('lib/__fixtures__/movie-radar/videos.xml', 'utf8'), OFFICIAL_CHANNELS[5]);
const article = (over: Partial<NewsItem> = {}): NewsItem => ({ ...news[0], ...over });
const video = (over: Partial<Video> = {}): Video => ({ ...videos[0], ...over });

describe('work names and events', () => {
  it.each(['‘빛’', "'빛'", '「빛」', '《빛》', '〈빛〉', '“빛”', '"빛"'])('extracts paired quotes: %s', title => {
    expect(extractTitles(`${title} 영화 제작 확정`)).toEqual(['빛']);
  });
  it('rejects names, generic phrases, empty/long titles and deduplicates normalized titles', () => {
    expect(extractTitles("'김남길' '공식' '출연 확정' '' '사짜 변호사' ‘사짜변호사’ '" + '가'.repeat(26) + "'")).toEqual(['사짜 변호사']);
    expect(normalizeTitle(' 사짜 : 변호사! ')).toBe('사짜변호사');
  });
  it.each([
    ['출연 확정·캐스팅', ['casting']], ['크랭크인·촬영 돌입·촬영 시작', ['filming']], ['제작 확정', ['production']], ['첫 스틸 공개', ['still']], ['포스터 공개', ['poster']], ['티저 예고편', ['trailer']], ['공개 확정·개봉 확정·편성 확정', ['release']], ['출연 검토 중', []],
  ])('classifies %s', (title, events) => expect(classifyEvents(title)).toEqual(events));
});

describe('ranked works', () => {
  it('groups fixture titles and admits clue-free stills only with a matching official video', () => {
    const works = buildWorks(news, videos, [], now);
    expect(works.map(w => w.title)).toEqual(['사짜변호사', '현혹', '꽃은 미끼야', '궁에는 개꽃이 산다', '금지된 여자']);
    expect(works[0]).toMatchObject({ key: '사짜변호사', events: ['casting'], sourceCount: 2, official: true, firstSeenAt: '2026-12-07T01:00:00.000Z', fresh: true, score: 5 });
    expect(buildWorks(news, [], [], now).some(w => w.title === '현혹')).toBe(false);
  });
  it('rejects entertainment, brand films and cars even with a channel match or broadcasting clue', () => {
    const junk = news.slice(7).concat(article({ title: "KBS 예능 '무대' 캐스팅 확정" }));
    const matching = junk.map((n, i) => video({ title: n.title, videoId: String(i) }));
    expect(buildWorks(junk, matching, [], now)).toEqual([]);
  });
  it('deduplicates links and publishers, limits articles to five, and unions events', () => {
    const rows = Array.from({ length: 8 }, (_, i) => article({ url: `https://example.com/${i}`, source: i < 4 ? 'A' : 'B', title: `'사짜변호사' ${i === 7 ? '크랭크인' : '출연 확정'}` }));
    const [work] = buildWorks([...rows, rows[0]], [], [], now);
    expect(work.sourceCount).toBe(2);
    expect(work.articles).toHaveLength(5);
    expect(work.events).toEqual(['casting', 'filming']);
    expect(work.score).toBe(2);
  });
  it('uses 7-day official and 30-day competitor windows, deduplicating video IDs', () => {
    const official = video({ title: '사짜변호사 티저', publishedAt: '2026-11-30T03:00:00Z' });
    const competitor = video({ title: '사짜변호사 소개', channel: '매드무비', publishedAt: '2026-11-07T03:00:00Z' });
    const [work] = buildWorks([article()], [official, official, { ...official, videoId: 'old', publishedAt: '2026-11-30T02:59:59Z' }, { ...official, videoId: 'future', publishedAt: '2026-12-08T03:00:00Z' }], [competitor, { ...competitor, videoId: 'old', publishedAt: '2026-11-07T02:59:59Z' }], now);
    expect(work.officialVideos).toHaveLength(1);
    expect(work.competitorVideos).toEqual([competitor]);
    expect(work.score).toBe(4);
  });
  it('drops out-of-window and future news but preserves earlier first observation for recurring works', () => {
    const prior = buildWorks([article({ publishedAt: '2026-12-05T03:00:00Z' })], [], [], '2026-12-05T04:00:00Z');
    const [work] = buildWorks([article()], [], [], now, prior);
    expect(work.firstSeenAt).toBe('2026-12-05T03:00:00Z');
    expect(work.fresh).toBe(true);
    expect(buildWorks([article()], [], [], '2026-12-07T04:00:00Z', prior)[0].fresh).toBe(false);
    expect(buildWorks([article({ publishedAt: '2026-12-05T02:59:59Z' }), article({ publishedAt: '2026-12-08T00:00:00Z' })], [], [], now)).toEqual([]);
    expect(isFresh('2026-12-05T03:00:00Z', now)).toBe(true);
    expect(isFresh('2026-12-08T00:00:00Z', now)).toBe(false);
  });
  it('breaks score ties by the latest article', () => {
    const works = buildWorks([article({ title: "'먼저' 출연 확정" }), article({ title: "'나중' 출연 확정", publishedAt: now, url: 'https://example.com/new' })], [], [], now);
    expect(works.map(w => w.title)).toEqual(['나중', '먼저']);
  });
});
