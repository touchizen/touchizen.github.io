import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runCollector } from './collect-movie-radar';

const control = vi.hoisted(() => ({ writes: [] as string[], wait: undefined as (() => Promise<void>) | undefined, fail: false }));
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, writeFile: async (...args: Parameters<typeof fs.writeFile>) => {
    await fs.writeFile(...args);
    control.writes.push(String(args[0]));
    await control.wait?.();
    if (control.fail) throw new Error('disk failure');
  } };
});
const dirs: string[] = [];
afterEach(async () => {
  control.wait = undefined; control.fail = false; control.writes = [];
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});
const options = { now: '2026-12-07T03:00:00Z', queries: ['news'], officialChannels: [], competitorChannels: [], fetcher: async () => new Response('<rss><channel/></rss>') };

it('gives concurrent invocations separate temporary files beside the snapshot', async () => {
  const dataDir = await mkdtemp(path.join(process.cwd(), '.radar-test-')); dirs.push(dataDir);
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  control.wait = async () => { if (control.writes.length === 2) release(); await ready; };
  const results = await Promise.allSettled([runCollector({ ...options, dataDir }), runCollector({ ...options, dataDir })]);
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'fulfilled']);
  expect(new Set(control.writes).size).toBe(control.writes.length);
  expect(control.writes.filter(file => path.dirname(file) === dataDir)).toHaveLength(2);
  expect(await readdir(dataDir)).toEqual(['days', 'latest.json']);
  expect(await readdir(path.join(dataDir, 'days'))).toEqual(['index.json']);
  expect(JSON.parse(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).works).toEqual([]);
});

it('cleans a partially written temporary file on failure and preserves latest', async () => {
  const dataDir = await mkdtemp(path.join(process.cwd(), '.radar-test-')); dirs.push(dataDir);
  await writeFile(path.join(dataDir, 'latest.json'), '{"works":[]}');
  control.fail = true;
  await expect(runCollector({ ...options, dataDir })).rejects.toThrow('disk failure');
  expect(await readdir(dataDir)).toEqual(['latest.json']);
  expect(await readFile(path.join(dataDir, 'latest.json'), 'utf8')).toBe('{"works":[]}');
});
