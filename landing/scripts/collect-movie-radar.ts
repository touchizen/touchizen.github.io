// Twice-daily movie/drama news snapshot. The page reads the raw GitHub JSON,
// so a data-only collector commit does not need a site rebuild.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectRadar, type CollectOptions } from '../lib/movie-radar/collect';
import type { Snapshot } from '../lib/movie-radar/works';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DATA_DIR = path.join(REPO_ROOT, 'data', 'movie-radar');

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
  // Rename only after collection and serialization succeed, so a failed run
  // leaves the old file intact. Each invocation owns its temporary file.
  const temporary = path.join(dataDir, `latest.json.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n');
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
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
