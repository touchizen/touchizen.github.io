// Twice-daily movie/drama news snapshot. The page reads the raw GitHub JSON,
// so a data-only collector commit does not need a site rebuild.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectRadar, type CollectOptions } from '../lib/movie-radar/collect';
import type { Snapshot } from '../lib/movie-radar/works';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DATA_DIR = path.join(REPO_ROOT, 'data', 'movie-radar');

export async function runCollector(options: CollectOptions & { dataDir?: string } = {}): Promise<Snapshot> {
  const dataDir = options.dataDir ?? DATA_DIR;
  const destination = path.join(dataDir, 'latest.json');
  let previous: Snapshot['works'] = [];
  try {
    previous = (JSON.parse(await readFile(destination, 'utf8')) as Snapshot).works;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const snapshot = await collectRadar({ ...options, previous });
  await mkdir(dataDir, { recursive: true });
  // Rename only after collection and serialization succeed, so a failed run
  // leaves the old file intact. Concurrency is serialized by the workflow.
  const temporary = path.join(dataDir, 'latest.json.tmp');
  await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n');
  await rename(temporary, destination);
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
