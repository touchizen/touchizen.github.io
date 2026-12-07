import { EVENT_KEYS, type Snapshot } from './shared';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const validDate = (value: unknown) => nonempty(value) && Number.isFinite(new Date(Date.parse(value) + 9 * 3_600_000).getTime());
const validUrl = (value: unknown) => nonempty(value) && /^https?:\/\//i.test(value);
const list = (value: unknown, valid: (item: unknown) => boolean) => Array.isArray(value) && value.every(valid);
const article = (value: unknown) => record(value) && nonempty(value.title) && validUrl(value.url) && validDate(value.publishedAt) && nonempty(value.source) && (value.originalPublishedAt === undefined || validDate(value.originalPublishedAt));
const video = (value: unknown) => record(value) && nonempty(value.title) && validUrl(value.url) && validDate(value.publishedAt) && nonempty(value.channel) && typeof value.videoId === 'string' && /^[\w-]{11}$/.test(value.videoId);
const work = (value: unknown) => record(value) && nonempty(value.key) && nonempty(value.title)
  && validDate(value.firstSeenAt) && validDate(value.latestAt)
  && list(value.events, event => typeof event === 'string' && EVENT_KEYS.some(key => key === event))
  && typeof value.sourceCount === 'number' && Number.isInteger(value.sourceCount) && value.sourceCount >= 0
  && typeof value.score === 'number' && Number.isFinite(value.score)
  && typeof value.official === 'boolean' && typeof value.fresh === 'boolean'
  && list(value.articles, article) && list(value.officialVideos, video) && list(value.competitorVideos, video);

// Collector commits are visible through the raw CDN without a site rebuild.
export const SNAPSHOT_URL = 'https://raw.githubusercontent.com/touchizen/touchizen.github.io/main/data/movie-radar/latest.json';
export async function fetchSnapshot(fetcher: typeof fetch = fetch): Promise<Snapshot> {
  const response = await fetcher(SNAPSHOT_URL);
  if (!response.ok) throw new Error(`snapshot HTTP ${response.status}`);
  const snapshot: unknown = await response.json();
  if (!record(snapshot) || !validDate(snapshot.generatedAt) || snapshot.windowHours !== 48 || !list(snapshot.works, work) || !list(snapshot.errors, nonempty)) throw new Error('invalid radar snapshot');
  return snapshot as Snapshot;
}

export function formatKst(date: string, short = false): string {
  const kst = new Date(Date.parse(date) + 9 * 3_600_000).toISOString();
  return short ? kst.slice(5, 10) : `${kst.slice(0, 10)} ${kst.slice(11, 16)} KST`;
}
export const hoursAgo = (date: string, now: string) => Math.max(0, Math.floor((Date.parse(now) - Date.parse(date)) / 3_600_000));
