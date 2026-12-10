// Twice-daily movie/drama news snapshot. The page reads the raw GitHub JSON,
// so a data-only collector commit does not need a site rebuild.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectRadar, type CollectOptions } from '../lib/movie-radar/collect';
import { isWork } from '../lib/movie-radar/client';
import { EXCLUDED_WORKS, NOISE, NON_TITLES } from '../lib/movie-radar/config';
import { kstDate, newestAt, OFFICIAL_VIDEO_HOURS, validDate, within, type Snapshot, type Work } from '../lib/movie-radar/shared';
import { stripSource } from '../lib/movie-radar/works';
import type { Video } from '../lib/movie-radar/feeds';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DATA_DIR = path.join(REPO_ROOT, 'data', 'movie-radar');

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
const KEEP_DAYS = 30;

// Rename only after serialization succeeds, so a failed run leaves the old
// file intact. Each invocation owns its temporary file.
async function writeAtomic(file: string, text: string) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

// A damaged day file is not fatal: keep whatever valid works of that date it still holds.
async function readDay(file: string, date: string): Promise<{ works: Work[]; updatedAt?: string }> {
  try {
    const stored = JSON.parse(await readFile(file, 'utf8'));
    const works = (Array.isArray(stored?.works) ? stored.works : []).filter((work: unknown): work is Work => isWork(work) && kstDate(newestAt(work as Work)) === date);
    return { works, updatedAt: typeof stored?.updatedAt === 'string' && validDate(stored.updatedAt) ? stored.updatedAt : undefined };
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return { works: [] };
    throw error;
  }
}
// Works the collector would no longer accept must leave the archive as well.
const rejected = (work: Work) => EXCLUDED_WORKS.some(excluded => excluded.key === work.key) || NON_TITLES.has(work.title)
  || (work.articles.length > 0 && work.articles.every(article => NOISE.test(stripSource(article))));

// A day file records the works whose newest news fell on that KST date. This run's works
// replace their own copy in the day they are filed under; a copy in any other day stays
// as it was written, so follow-up news adds the work to the newer day without shrinking
// the earlier one. Every kept day file is checked on each run: rejected works disappear
// and a damaged file is replaced by its valid works (or deleted). Healthy files stay as written.
export async function archiveSnapshot(snapshot: Snapshot, dataDir: string): Promise<void> {
  const daysDir = path.join(dataDir, 'days');
  await mkdir(daysDir, { recursive: true });
  const today = dayNumber(kstDate(snapshot.generatedAt));
  const kept = (date: string) => today - dayNumber(date) <= KEEP_DAYS;
  const names = new Map<string, string>();
  for (const name of await readdir(daysDir)) {
    const date = DAY_FILE.exec(name)?.[1];
    if (!date || !Number.isFinite(dayNumber(date))) continue;
    if (kept(date)) names.set(date, name); else await rm(path.join(daysDir, name), { force: true });
  }
  const storedDays = new Map<string, Awaited<ReturnType<typeof readDay>>>();
  const storedVideos = new Map<string, Video[]>();
  // Oldest day first, so the newest day's copy of a carried-over video wins whatever order readdir returns.
  for (const [date, name] of Array.from(names).sort(([a], [b]) => a.localeCompare(b))) {
    const stored = await readDay(path.join(daysDir, name), date);
    storedDays.set(date, stored);
    for (const work of stored.works) storedVideos.set(work.key, [...(storedVideos.get(work.key) ?? []), ...work.officialVideos]);
  }
  // Only official videos are carried over (the YouTube RSS returns just the latest 15 items and a
  // channel feed can fail on its own), within the collector's window. Articles, events and latestAt
  // reflect the latest run, so a work can still be filed under an earlier day if Google News drops its newest article.
  const current = new Map<string, Work[]>();
  for (const work of snapshot.works) {
    const old = storedVideos.get(work.key);
    const videos = new Map([...(old ?? []).filter(video => within(video.publishedAt, snapshot.generatedAt, OFFICIAL_VIDEO_HOURS)), ...work.officialVideos].map(video => [video.videoId, video]));
    const merged = old ? { ...work, officialVideos: Array.from(videos.values()).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)), score: work.score + videos.size - work.officialVideos.length } : work;
    const date = kstDate(newestAt(merged));
    if (kept(date)) current.set(date, [...(current.get(date) ?? []), merged]);
  }
  for (const date of Array.from(current.keys())) names.set(date, `${date}.json`);
  const dates: { date: string; count: number }[] = [];
  for (const [date, name] of Array.from(names)) {
    const file = path.join(daysDir, name);
    const stored = storedDays.get(date) ?? { works: [] };
    const fresh = current.get(date) ?? [];
    const works = [...stored.works.filter(work => !fresh.some(item => item.key === work.key) && !rejected(work)), ...fresh]
      .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key, 'ko'));
    if (!works.length) { await rm(file, { force: true }); continue; }
    const updatedAt = current.has(date) ? snapshot.generatedAt : stored.updatedAt ?? snapshot.generatedAt;
    const text = JSON.stringify({ date, updatedAt, works }, null, 2) + '\n';
    if (text !== await readFile(file, 'utf8').catch(() => '')) await writeAtomic(file, text);
    dates.push({ date, count: works.length });
  }
  dates.sort((a, b) => b.date.localeCompare(a.date));
  await writeAtomic(path.join(daysDir, 'index.json'), JSON.stringify({ updatedAt: snapshot.generatedAt, dates }, null, 2) + '\n');
}

export async function runCollector(options: CollectOptions & { dataDir?: string } = {}): Promise<Snapshot> {
  const dataDir = options.dataDir ?? DATA_DIR;
  const destination = path.join(dataDir, 'latest.json');
  let previous: { key: string; firstSeenAt: string; lastSeenAt?: string }[] = [];
  try {
    const stored = JSON.parse(await readFile(destination, 'utf8'));
    const history = stored?.seen && typeof stored.seen === 'object' && !Array.isArray(stored.seen)
      ? Object.entries(stored.seen).map(([key, firstSeenAt]) => ({ key, firstSeenAt })) : [];
    const lastSeen = stored?.lastSeen && typeof stored.lastSeen === 'object' && !Array.isArray(stored.lastSeen) ? stored.lastSeen as Record<string, unknown> : undefined;
    previous = [...(Array.isArray(stored?.works) ? stored.works : []), ...history].flatMap((work: unknown) => {
      if (!work || typeof work !== 'object') return [];
      const { key, firstSeenAt } = work as Record<string, unknown>;
      if (typeof key !== 'string' || !key.trim() || typeof firstSeenAt !== 'string' || !Number.isFinite(Date.parse(firstSeenAt))) return [];
      const lastSeenAt = lastSeen?.[key];
      return [{ key, firstSeenAt, ...(typeof lastSeenAt === 'string' && Number.isFinite(Date.parse(lastSeenAt)) ? { lastSeenAt } : {}) }];
    });
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const snapshot = await collectRadar({ ...options, previous });
  await mkdir(dataDir, { recursive: true });
  await writeAtomic(destination, JSON.stringify(snapshot, null, 2) + '\n');
  await archiveSnapshot(snapshot, dataDir);
  return snapshot;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCollector().then(snapshot => {
    console.log(`wrote ${snapshot.works.length} works; ${snapshot.errors.length} feed errors`);
    for (const error of snapshot.errors) console.warn(error);
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
