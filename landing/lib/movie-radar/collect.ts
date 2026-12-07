import { NEWS_QUERIES, OFFICIAL_CHANNELS, COMPETITOR_CHANNELS, newsUrl, videoUrl, type Channel } from './config';
import { parseNews, parseVideos, type NewsItem, type Video } from './feeds';
import { buildWorks, type Snapshot, type Work } from './works';

export type CollectOptions = {
  now?: string; previous?: (Pick<Work, 'key' | 'firstSeenAt'> & { lastSeenAt?: string })[]; fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  queries?: string[]; officialChannels?: Channel[]; competitorChannels?: Channel[]; timeoutMs?: number;
};
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function collectRadar(options: CollectOptions = {}): Promise<Snapshot> {
  const now = options.now ?? new Date().toISOString();
  const fetcher = options.fetcher ?? fetch;
  const errors: string[] = [];
  const news: NewsItem[] = [];
  const official: Video[] = [];
  const competitors: Video[] = [];
  let successfulNews = 0;
  let requested = false;

  async function request<T>(label: string, url: string, parse: (xml: string) => T[]): Promise<T[] | null> {
    if (requested) await (options.sleep ?? sleep)(250);
    requested = true;
    try {
      const response = await fetcher(url, {
        headers: { 'User-Agent': 'MovieRadar/1.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
        signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parse(await response.text());
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  const newsQueries = options.queries ?? NEWS_QUERIES;
  for (const query of newsQueries) {
    const items = await request(`news ${query}`, newsUrl(query), parseNews);
    if (items !== null) { successfulNews++; news.push(...items); }
  }
  // A failed collection must never replace yesterday's usable snapshot with an
  // empty list. A valid, empty RSS response is a successful request, not a failure.
  if (!successfulNews) throw new Error(`all news feeds failed; keeping latest.json\n${errors.join('\n')}`);

  for (const [channels, output] of [
    [options.officialChannels ?? OFFICIAL_CHANNELS, official],
    [options.competitorChannels ?? COMPETITOR_CHANNELS, competitors],
  ] as const) {
    for (const channel of channels) {
      output.push(...(await request(channel.name, videoUrl(channel), xml => parseVideos(xml, channel)) ?? []));
    }
  }
  const cutoff = Date.parse(now) - 60 * 24 * 3_600_000;
  const previous = (options.previous ?? []).filter(w => Date.parse(w.firstSeenAt) <= Date.parse(now))
    .sort((a, b) => Date.parse(a.firstSeenAt) - Date.parse(b.firstSeenAt));
  const works = buildWorks(news, official, competitors, now, previous);
  if ((!works.length && successfulNews < newsQueries.length) || successfulNews * 2 < newsQueries.length) throw new Error(`incomplete news collection; keeping latest.json\n${errors.join('\n')}`);
  // Pruning is 60 days after the work was last seen, not after it was first seen.
  const lastSeen: Record<string, string> = Object.create(null);
  for (const entry of previous) {
    const at = entry.lastSeenAt;
    if (at && Date.parse(at) <= Date.parse(now) && (!lastSeen[entry.key] || Date.parse(at) > Date.parse(lastSeen[entry.key]))) lastSeen[entry.key] = at;
  }
  for (const work of works) lastSeen[work.key] = now;
  const seen: Record<string, string> = Object.create(null);
  for (const work of [...previous, ...works]) {
    if (Date.parse(lastSeen[work.key] ?? work.firstSeenAt) > cutoff && (!seen[work.key] || Date.parse(work.firstSeenAt) < Date.parse(seen[work.key]))) seen[work.key] = work.firstSeenAt;
  }
  for (const key of Object.keys(lastSeen)) if (!(key in seen)) delete lastSeen[key];
  return { generatedAt: now, windowHours: 48, works, errors, seen, lastSeen };
}
