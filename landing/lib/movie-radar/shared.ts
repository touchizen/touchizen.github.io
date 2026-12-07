import type { NewsItem, Video } from './feeds';

export const EVENT_KEYS = ['casting', 'filming', 'production', 'still', 'poster', 'trailer', 'release'] as const;
export type Event = typeof EVENT_KEYS[number];
export const KIND_KEYS = ['film', 'drama', 'unknown'] as const;
export type Kind = typeof KIND_KEYS[number];
export type Work = {
  key: string; title: string; events: Event[]; sourceCount: number; official: boolean;
  kind?: Kind; firstSeenAt: string; latestAt: string; fresh: boolean; articles: NewsItem[];
  officialVideos: Video[]; competitorVideos: Video[]; score: number;
};
export type Snapshot = { generatedAt: string; windowHours: 48; works: Work[]; errors: string[]; seen?: Record<string, string>; lastSeen?: Record<string, string> };

export type DayIndex = { updatedAt: string; dates: { date: string; count: number }[] };
export type Day = { date: string; updatedAt: string; works: Work[] };

export function within(date: string, now: string, hours: number): boolean {
  const age = Date.parse(now) - Date.parse(date);
  return age >= 0 && age <= hours * 3_600_000;
}
export const kstDate = (iso: string) => new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 10);
// The newest news of a work: its latest article or official video.
export const newestAt = (work: Work) => work.officialVideos.reduce((newest, video) => Date.parse(video.publishedAt) > Date.parse(newest) ? video.publishedAt : newest, work.latestAt);
export const OFFICIAL_VIDEO_HOURS = 7 * 24;
export const isFresh = (date: string, now: string) => within(date, now, 48);

export const validDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)) && Number.isFinite(new Date(Date.parse(value) + 9 * 3_600_000).getTime());

export function validUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol);
  } catch {
    return false;
  }
}
