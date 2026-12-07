import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRadarLoader, dayUrl, fetchDay, fetchIndex, INDEX_URL } from './client';
import type { Work } from './shared';

const at = '2026-12-08T01:00:00.000Z';
const work: Work = {
  key: 'a', title: 'A', events: ['casting'], sourceCount: 1, official: false, firstSeenAt: at, latestAt: at, fresh: true,
  articles: [{ title: 't', url: 'https://example.com/a', publishedAt: at, source: 's' }], officialVideos: [], competitorVideos: [], score: 1,
};
const index = { updatedAt: at, dates: [{ date: '2026-12-08', count: 1 }, { date: '2026-12-07', count: 3 }] };
const day = (date = '2026-12-08', works: unknown[] = [work]) => ({ date, updatedAt: at, works });
const json = (value: unknown) => async () => new Response(JSON.stringify(value));
afterEach(() => { vi.useRealTimers(); });

describe('day archive client', () => {
  it('reads the index and day files next to the snapshot on the raw CDN', async () => {
    expect(INDEX_URL).toBe('https://raw.githubusercontent.com/touchizen/touchizen.github.io/main/data/movie-radar/days/index.json');
    expect(dayUrl('2026-12-08')).toBe('https://raw.githubusercontent.com/touchizen/touchizen.github.io/main/data/movie-radar/days/2026-12-08.json');
    const urls: string[] = [];
    const fetcher = async (url: RequestInfo | URL) => { urls.push(String(url)); return new Response(JSON.stringify(String(url).endsWith('index.json') ? index : day())); };
    expect(await fetchIndex(fetcher)).toEqual(index);
    expect((await fetchDay('2026-12-08', fetcher)).works).toEqual([work]);
    expect(urls).toEqual([INDEX_URL, dayUrl('2026-12-08')]);
  });
  it.each([
    null, {}, { ...index, updatedAt: 'never' }, { ...index, dates: null }, { ...index, dates: [{ date: '2026-12-08' }] },
    { ...index, dates: [{ date: '2026-13-40', count: 1 }] }, { ...index, dates: [{ date: '2026-02-30', count: 1 }] }, { ...index, dates: [{ date: '12-08', count: 1 }] },
    { ...index, dates: [{ date: '2026-12-08', count: -1 }] }, { ...index, dates: [{ date: '2026-12-08', count: 1.5 }] },
  ])('rejects a malformed index: %j', async bad => {
    await expect(fetchIndex(json(bad))).rejects.toThrow('invalid radar index');
  });
  it('accepts an empty index and rejects HTTP failures', async () => {
    expect(await fetchIndex(json({ updatedAt: at, dates: [] }))).toEqual({ updatedAt: at, dates: [] });
    await expect(fetchIndex(async () => new Response('', { status: 404 }))).rejects.toThrow('HTTP 404');
  });
  it.each([
    null, {}, day('2026-12-07'), { ...day(), updatedAt: 'never' }, { ...day(), works: null }, day('2026-12-08', [{ ...work, score: 'high' }]), day('2026-12-08', [null]),
  ])('rejects a malformed day file: %j', async bad => {
    await expect(fetchDay('2026-12-08', json(bad))).rejects.toThrow('invalid radar day');
  });
  it('refuses a date that is not a calendar date before fetching anything', async () => {
    const fetcher = vi.fn(json(day()));
    await expect(fetchDay('../latest', fetcher)).rejects.toThrow('invalid radar day');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('radar loader', () => {
  it('fetches each day once while it loads or after it loaded, and retries a failed day when reopened', async () => {
    const calls: string[] = [];
    let failing = true;
    const fetcher = async (url: RequestInfo | URL) => {
      calls.push(String(url));
      if (String(url).endsWith('2026-12-07.json') && failing) return new Response('nope', { status: 500 });
      return new Response(JSON.stringify(String(url).endsWith('2026-12-07.json') ? day('2026-12-07') : day()));
    };
    const changes: Record<string, unknown>[] = [];
    const loader = createRadarLoader(fetcher, days => changes.push(days));
    loader.loadDay('2026-12-08');
    loader.loadDay('2026-12-08');
    expect(changes.at(-1)).toEqual({ '2026-12-08': { status: 'loading' } });
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ '2026-12-08': { status: 'ok', works: [work] } }));
    loader.loadDay('2026-12-07');
    loader.loadDay('2026-12-07');
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ '2026-12-08': { status: 'ok', works: [work] }, '2026-12-07': { status: 'error' } }));
    loader.loadDay('2026-12-08');
    expect(calls).toEqual([dayUrl('2026-12-08'), dayUrl('2026-12-07')]);
    failing = false;
    loader.loadDay('2026-12-07');
    expect(changes.at(-1)).toMatchObject({ '2026-12-07': { status: 'loading' } });
    await vi.waitFor(() => expect(changes.at(-1)).toMatchObject({ '2026-12-07': { status: 'ok' } }));
    loader.loadDay('2026-12-07');
    expect(calls).toEqual([dayUrl('2026-12-08'), dayUrl('2026-12-07'), dayUrl('2026-12-07')]);
  });
  it.each(['response', 'failure'])('never reports a late %s after close', async outcome => {
    let settle!: (response: Response | Error) => void;
    const fetcher = () => new Promise<Response>((resolve, reject) => { settle = value => value instanceof Error ? reject(value) : resolve(value); });
    const changes: unknown[] = [];
    const loader = createRadarLoader(fetcher, days => changes.push(days));
    loader.loadDay('2026-12-08');
    expect(changes).toHaveLength(1);
    loader.close();
    settle(outcome === 'response' ? new Response(JSON.stringify(day())) : new Error('offline'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(changes).toHaveLength(1);
  });
  it('gives every request its own 12 second deadline, body included, and aborts all on close', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init!.signal!);
      return new Response(new ReadableStream({ start(controller) { init!.signal!.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true }); } }));
    });
    const changes: Record<string, unknown>[] = [];
    const loader = createRadarLoader(fetcher, days => changes.push(days));
    const pending = loader.loadIndex().catch(error => error);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(signals[0].aborted).toBe(false);
    loader.loadDay('2026-12-08');
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0].aborted).toBe(true);
    expect(await pending).toBeInstanceOf(Error);
    expect(signals[1].aborted).toBe(false);
    loader.close();
    expect(signals[1].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
