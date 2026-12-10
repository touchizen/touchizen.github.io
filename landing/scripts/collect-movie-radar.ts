// Twice-daily movie/drama news snapshot. The page reads the raw GitHub JSON,
// so a data-only collector commit does not need a site rebuild.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectRadar, type CollectOptions } from '../lib/movie-radar/collect';
import { isWork } from '../lib/movie-radar/client';
import { EXCLUDED_WORKS, NOISE, NON_TITLES } from '../lib/movie-radar/config';
import { kstDate, validDate, type Snapshot, type Work } from '../lib/movie-radar/shared';
import { stripSource } from '../lib/movie-radar/works';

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
    const works = (Array.isArray(stored?.works) ? stored.works : []).filter((work: unknown): work is Work => isWork(work) && kstDate((work as Work).latestAt) === date);
    return { works, updatedAt: typeof stored?.updatedAt === 'string' && validDate(stored.updatedAt) ? stored.updatedAt : undefined };
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return { works: [] };
    throw error;
  }
}
// Works the collector would no longer accept must leave the archive as well.
const rejected = (work: Work) => EXCLUDED_WORKS.some(excluded => excluded.key === work.key) || NON_TITLES.has(work.title)
  || (work.articles.length > 0 && work.articles.every(article => NOISE.test(stripSource(article))));
const richer = (stored: Work, run: Work) => stored.score > run.score || (stored.score === run.score && stored.articles.length > run.articles.length);

// A day file holds, for each work with articles on that KST date, the copy collectRadar built
// from that date's news alone, filed by its latestAt. This run's copy of a work replaces the
// stored copy of the same date unless the stored one scored higher, or as high with more
// articles: once articles age out of the 48 hour window or a channel feed fails, a later run
// sees a poorer version of an earlier day. Copies under other dates are never touched. Every kept day file is checked on each run:
// rejected works disappear and a damaged file is replaced by its valid works (or deleted).
// Healthy files stay as written.
export async function archiveSnapshot(run: { generatedAt: string; days: Work[] }, dataDir: string): Promise<void> {
  const daysDir = path.join(dataDir, 'days');
  await mkdir(daysDir, { recursive: true });
  const today = dayNumber(kstDate(run.generatedAt));
  const kept = (date: string) => today - dayNumber(date) <= KEEP_DAYS;
  const names = new Map<string, string>();
  for (const name of await readdir(daysDir)) {
    const date = DAY_FILE.exec(name)?.[1];
    if (!date || !Number.isFinite(dayNumber(date))) continue;
    if (kept(date)) names.set(date, name); else await rm(path.join(daysDir, name), { force: true });
  }
  const storedDays = new Map<string, Awaited<ReturnType<typeof readDay>>>();
  for (const [date, name] of Array.from(names)) storedDays.set(date, await readDay(path.join(daysDir, name), date));
  const current = new Map<string, Work[]>();
  for (const work of run.days) {
    const date = kstDate(work.latestAt);
    if (kept(date)) current.set(date, [...(current.get(date) ?? []), work]);
  }
  for (const date of Array.from(current.keys())) names.set(date, `${date}.json`);
  const dates: { date: string; count: number }[] = [];
  for (const [date, name] of Array.from(names)) {
    const file = path.join(daysDir, name);
    const stored = storedDays.get(date) ?? { works: [] };
    const valid = stored.works.filter(work => !rejected(work));
    const fresh = (current.get(date) ?? []).filter(work => !valid.some(old => old.key === work.key && richer(old, work)));
    const works = [...valid.filter(work => !fresh.some(item => item.key === work.key)), ...fresh]
      .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key, 'ko'));
    if (!works.length) { await rm(file, { force: true }); continue; }
    const updatedAt = current.has(date) ? run.generatedAt : stored.updatedAt ?? run.generatedAt;
    const text = JSON.stringify({ date, updatedAt, works }, null, 2) + '\n';
    if (text !== await readFile(file, 'utf8').catch(() => '')) await writeAtomic(file, text);
    dates.push({ date, count: works.length });
  }
  dates.sort((a, b) => b.date.localeCompare(a.date));
  await writeAtomic(path.join(daysDir, 'index.json'), JSON.stringify({ updatedAt: run.generatedAt, dates }, null, 2) + '\n');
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
  const { days, ...snapshot } = await collectRadar({ ...options, previous });
  await mkdir(dataDir, { recursive: true });
  await writeAtomic(destination, JSON.stringify(snapshot, null, 2) + '\n');
  await archiveSnapshot({ generatedAt: snapshot.generatedAt, days }, dataDir);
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
