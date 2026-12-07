import type { Snapshot } from './works';

// Collector commits are visible through the raw CDN without a site rebuild.
export const SNAPSHOT_URL = 'https://raw.githubusercontent.com/touchizen/touchizen.github.io/main/data/movie-radar/latest.json';
export async function fetchSnapshot(fetcher: typeof fetch = fetch): Promise<Snapshot> {
  const response = await fetcher(SNAPSHOT_URL);
  if (!response.ok) throw new Error(`snapshot HTTP ${response.status}`);
  const snapshot = await response.json() as Snapshot;
  if (!snapshot || !Number.isFinite(Date.parse(snapshot.generatedAt)) || snapshot.windowHours !== 48 || !Array.isArray(snapshot.works) || !Array.isArray(snapshot.errors)) throw new Error('invalid radar snapshot');
  return snapshot;
}

export function formatKst(date: string, short = false): string {
  const kst = new Date(Date.parse(date) + 9 * 3_600_000).toISOString();
  return short ? kst.slice(5, 10) : `${kst.slice(0, 10)} ${kst.slice(11, 16)} KST`;
}
export const hoursAgo = (date: string, now: string) => Math.max(0, Math.floor((Date.parse(now) - Date.parse(date)) / 3_600_000));
