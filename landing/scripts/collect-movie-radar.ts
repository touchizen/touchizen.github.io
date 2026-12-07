// Twice-daily movie/drama news snapshot. The page reads the raw GitHub JSON,
// so a data-only collector commit does not need a site rebuild.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectRadar, type CollectOptions } from '../lib/movie-radar/collect';
import { isWork } from '../lib/movie-radar/client';
import { kstDate, type Snapshot, type Work } from '../lib/movie-radar/shared';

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
async function readDay(file: string, date: string): Promise<Work[]> {
  try {
    const stored = JSON.parse(await readFile(file, 'utf8'));
    return (Array.isArray(stored?.works) ? stored.works : []).filter((work: unknown): work is Work => isWork(work) && kstDate((work as Work).firstSeenAt) === date);
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

// Upsert this run's works into the day file of their first sighting, drop day
// files older than 30 KST days, and rewrite the index of what is kept.
export async function archiveSnapshot(snapshot: Snapshot, dataDir: string): Promise<void> {
  const daysDir = path.join(dataDir, 'days');
  await mkdir(daysDir, { recursive: true });
  const today = dayNumber(kstDate(snapshot.generatedAt));
  const kept = (date: string) => today - dayNumber(date) <= KEEP_DAYS;
  const byDate = new Map<string, Work[]>();
  for (const work of snapshot.works) {
    const date = kstDate(work.firstSeenAt);
    if (kept(date)) byDate.set(date, [...(byDate.get(date) ?? []), work]);
  }
  for (const [date, works] of Array.from(byDate)) {
    const file = path.join(daysDir, `${date}.json`);
    const merged = new Map((await readDay(file, date)).map(work => [work.key, work]));
    for (const work of works) merged.set(work.key, work);
    const sorted = Array.from(merged.values()).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key, 'ko'));
    await writeAtomic(file, JSON.stringify({ date, updatedAt: snapshot.generatedAt, works: sorted }, null, 2) + '\n');
  }
  const dates: { date: string; count: number }[] = [];
  for (const name of await readdir(daysDir)) {
    const date = DAY_FILE.exec(name)?.[1];
    if (!date || !Number.isFinite(dayNumber(date))) continue;
    if (!kept(date)) { await rm(path.join(daysDir, name), { force: true }); continue; }
    const count = (await readDay(path.join(daysDir, name), date)).length;
    if (count) dates.push({ date, count });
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
