import { DRAMA_CLUES, NOISE, NON_TITLES } from './config';
import type { NewsItem, Video } from './feeds';

export const EVENT_PATTERNS = {
  casting: /출연\s*확정|캐스팅/,
  filming: /크랭크인|촬영\s*(돌입|시작)/,
  production: /제작\s*확정/,
  still: /스틸/,
  poster: /포스터/,
  trailer: /티저|예고편/,
  release: /(?:공개|개봉|편성)\s*확정/,
};
export type Event = keyof typeof EVENT_PATTERNS;
export type Work = {
  key: string; title: string; events: Event[]; sourceCount: number; official: boolean;
  firstSeenAt: string; latestAt: string; fresh: boolean; articles: NewsItem[];
  officialVideos: Video[]; competitorVideos: Video[]; score: number;
};
export type Snapshot = { generatedAt: string; windowHours: 48; works: Work[]; errors: string[] };

export const normalizeTitle = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function extractTitles(title: string): string[] {
  const seen = new Set<string>();
  return Array.from(title.matchAll(/‘([^’]+)’|'([^']*)'|「([^」]+)」|《([^》]+)》|〈([^〉]+)〉|“([^”]+)”|"([^"]*)"/g))
    .flatMap(match => {
      const name = (match.slice(1).find(v => v !== undefined) ?? '').trim();
      const key = normalizeTitle(name);
      if (!key || [...name].length > 25 || NON_TITLES.has(name) || seen.has(key)) return [];
      seen.add(key);
      return [name];
    });
}
export function classifyEvents(title: string): Event[] {
  return (Object.keys(EVENT_PATTERNS) as Event[]).filter(event => EVENT_PATTERNS[event].test(title));
}
function within(date: string, now: string, hours: number): boolean {
  const age = Date.parse(now) - Date.parse(date);
  return age >= 0 && age <= hours * 3_600_000;
}
export const isFresh = (date: string, now: string) => within(date, now, 48);
function matchingVideos(videos: Video[], key: string, now: string, hours: number): Video[] {
  return [...new Map(videos.filter(v => within(v.publishedAt, now, hours) && normalizeTitle(v.title).includes(key) && !NOISE.test(v.title)).map(v => [v.videoId, v])).values()]
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function buildWorks(news: NewsItem[], official: Video[], competitors: Video[], now: string, previous: Work[] = []): Work[] {
  const groups = new Map<string, { title: string; articles: Map<string, NewsItem> }>();
  for (const item of news) {
    if (!within(item.publishedAt, now, 48) || NOISE.test(item.title)) continue;
    const events = classifyEvents(item.title);
    if (!events.length) continue;
    for (const title of extractTitles(item.title)) {
      const key = normalizeTitle(title);
      const unconditional = events.some(e => ['casting', 'filming', 'production'].includes(e));
      if (!unconditional && !DRAMA_CLUES.some(clue => item.title.toLowerCase().includes(clue.toLowerCase())) && !matchingVideos(official, key, now, 7 * 24).length) continue;
      const group = groups.get(key) ?? { title, articles: new Map<string, NewsItem>() };
      group.articles.set(item.url, item);
      groups.set(key, group);
    }
  }
  return [...groups.entries()].map(([key, group]): Work => {
    const articles = [...group.articles.values()].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.url.localeCompare(b.url));
    const old = previous.find(w => w.key === key)?.firstSeenAt;
    const firstSeenAt = [articles[articles.length - 1].publishedAt, ...(old && Number.isFinite(Date.parse(old)) ? [old] : [])].sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const officialVideos = matchingVideos(official, key, now, 7 * 24);
    const competitorVideos = matchingVideos(competitors, key, now, 30 * 24);
    const sourceCount = new Set(articles.map(a => a.source.trim())).size;
    const isOfficial = articles.some(a => /\[공식\]/.test(a.title));
    const events = (Object.keys(EVENT_PATTERNS) as Event[]).filter(e => articles.some(a => EVENT_PATTERNS[e].test(a.title)));
    return { key, title: group.title, events, sourceCount, official: isOfficial, firstSeenAt, latestAt: articles[0].publishedAt, fresh: isFresh(firstSeenAt, now), articles: articles.slice(0, 5), officialVideos, competitorVideos, score: sourceCount + (isOfficial ? 2 : 0) + officialVideos.length };
  }).sort((a, b) => b.score - a.score || Date.parse(b.latestAt) - Date.parse(a.latestAt) || a.key.localeCompare(b.key, 'ko'));
}
