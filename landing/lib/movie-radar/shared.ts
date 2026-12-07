import type { NewsItem, Video } from './feeds';

export const EVENT_KEYS = ['casting', 'filming', 'production', 'still', 'poster', 'trailer', 'release'] as const;
export type Event = typeof EVENT_KEYS[number];
export type Work = {
  key: string; title: string; events: Event[]; sourceCount: number; official: boolean;
  firstSeenAt: string; latestAt: string; fresh: boolean; articles: NewsItem[];
  officialVideos: Video[]; competitorVideos: Video[]; score: number;
};
export type Snapshot = { generatedAt: string; windowHours: 48; works: Work[]; errors: string[]; seen?: Record<string, string> };

export function within(date: string, now: string, hours: number): boolean {
  const age = Date.parse(now) - Date.parse(date);
  return age >= 0 && age <= hours * 3_600_000;
}
export const isFresh = (date: string, now: string) => within(date, now, 48);
