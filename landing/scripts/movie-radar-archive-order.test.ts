import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { Work } from '../lib/movie-radar/shared';

// Linux does not sort directory listings: hand the archiver the day files newest first.
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readdir: async (dir: string) => (await actual.readdir(dir)).sort().reverse() };
});

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

it('carries over the newest day\'s copy of a video whatever order the directory lists the days in', async () => {
  const { archiveSnapshot } = await import('./collect-movie-radar');
  const dataDir = await mkdtemp(path.join(process.cwd(), '.radar-test-'));
  dirs.push(dataDir);
  const teaser = (title: string) => ({ videoId: 'abcdefghijk', title, url: 'https://example.com/v', publishedAt: '2026-12-07T01:00:00Z', channel: 'c' });
  const work = (over: Partial<Work>): Work => ({
    key: '빛', title: '빛', events: ['casting'], sourceCount: 1, official: false, kind: 'film', firstSeenAt: '2026-12-07T01:00:00Z', latestAt: '2026-12-07T01:00:00Z', fresh: true,
    articles: [{ title: 't', url: 'https://example.com/a', publishedAt: '2026-12-07T01:00:00Z', source: 's' }], officialVideos: [], competitorVideos: [], score: 2, ...over,
  });
  await mkdir(path.join(dataDir, 'days'));
  await writeFile(path.join(dataDir, 'days', '2026-12-07.json'), JSON.stringify({ date: '2026-12-07', updatedAt: '2026-12-07T10:00:00Z', works: [work({ officialVideos: [teaser('old title')] })] }));
  await writeFile(path.join(dataDir, 'days', '2026-12-08.json'), JSON.stringify({ date: '2026-12-08', updatedAt: '2026-12-08T03:00:00Z', works: [work({ latestAt: '2026-12-08T01:00:00Z', officialVideos: [teaser('new title')] })] }));
  // The channel feed failed on this run: the article is there, the video is not.
  await archiveSnapshot({ generatedAt: '2026-12-08T09:00:00Z', windowHours: 48, works: [work({ latestAt: '2026-12-08T01:00:00Z', score: 1 })], errors: [] }, dataDir);
  const stored = JSON.parse(await readFile(path.join(dataDir, 'days', '2026-12-08.json'), 'utf8')).works[0];
  expect(stored.officialVideos).toEqual([teaser('new title')]);
});
