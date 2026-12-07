// Exercise client effects without a browser: React's SSR renderer alone never
// runs effects, so explicitly mount/unmount the captured callback and rerender.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from '@/app/(main)/[lang]/movie-radar/page';
import { strings } from '@/app/(main)/[lang]/movie-radar/strings';

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effect: undefined as (() => (() => void)) | undefined }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }];
  },
  useEffect: (effect: () => (() => void)) => { hooks.effect = effect; },
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ lang: 'ko' }), useRouter: () => ({ push() {} }) }));
vi.mock('@/components/Header', () => ({ default: () => null }));
vi.mock('@/components/Footer', () => ({ default: () => null }));
const at = '2026-12-07T03:00:00Z';
const index = { updatedAt: at, dates: [{ date: '2026-12-07', count: 0 }, { date: '2026-12-06', count: 0 }] };
const day = (date: string) => ({ date, updatedAt: at, works: [] });
const serve = (overrides: Record<string, () => Response | Promise<Response>> = {}) => vi.fn(async (url: RequestInfo | URL) => {
  const name = String(url).split('/').pop()!;
  if (name in overrides) return overrides[name]();
  return new Response(JSON.stringify(name === 'index.json' ? index : day(name.slice(0, 10))));
});
const render = () => { hooks.cursor = 0; return renderToStaticMarkup(createElement(Page)); };
let cleanup: (() => void) | undefined;
beforeEach(() => { hooks.values = []; hooks.effect = undefined; vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T04:00:00Z')); });
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('radar client lifecycle', () => {
  it('loads the index and then only the newest day, advances the clock, and clears its timers on unmount', async () => {
    const fetcher = serve();
    vi.stubGlobal('fetch', fetcher);
    expect(render()).toContain(strings.ko.loading);
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher.mock.calls.map(call => String(call[0]).split('/').slice(-2).join('/'))).toEqual(['days/index.json', 'days/2026-12-07.json']);
    expect(render()).toContain('2026-12-07 12:00 KST');
    expect(render()).toContain('12월 7일 (월)');
    expect(hooks.values[2]).toBe('2026-12-07T04:00:00.000Z');
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hooks.values[2]).toBe('2026-12-07T04:01:00.000Z');
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('replaces loading with a visible error after a failed index request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    render();
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    expect(render()).toContain(strings.ko.error);
    expect(render()).not.toContain(strings.ko.loading);
  });
  it('keeps the page and shows the error inside the section when the newest day file is bad', async () => {
    vi.stubGlobal('fetch', serve({ '2026-12-07.json': () => new Response('{}') }));
    render();
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    const html = render();
    expect(html).toContain(strings.ko.dayError);
    expect(html).toContain('12월 6일 (일)');
    expect(html).not.toContain(strings.ko.error);
  });
  it('shows an empty list without a page error or a day request when the index has no dates', async () => {
    const fetcher = serve({ 'index.json': () => new Response(JSON.stringify({ updatedAt: at, dates: [] })) });
    vi.stubGlobal('fetch', fetcher);
    render();
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(render()).toContain(strings.ko.empty);
    expect(render()).not.toContain(strings.ko.error);
  });
  it('fetches an older day once, when the page passes its open event to the loader', async () => {
    const fetcher = serve();
    vi.stubGlobal('fetch', fetcher);
    render();
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
    hooks.cursor = 0;
    const find = (node: unknown): ((date: string) => void) | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      if (!node || typeof node !== 'object' || !('props' in node)) return undefined;
      const props = (node as { props: { onOpen?: (date: string) => void; children?: unknown } }).props;
      return props.onOpen ?? find(props.children);
    };
    const onOpen = find(Page())!;
    onOpen('2026-12-06');
    onOpen('2026-12-06');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it.each(['success', 'failure'])('ignores a late %s after unmount', async outcome => {
    let resolve!: (value: Response) => void;
    let reject!: (reason: Error) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((yes, no) => { resolve = yes; reject = no; })));
    render();
    cleanup = hooks.effect!();
    cleanup();
    if (outcome === 'success') resolve(new Response(JSON.stringify(index)));
    else reject(new Error('offline'));
    await vi.advanceTimersByTimeAsync(0);
    expect(hooks.values[0]).toBe(null);
    expect(hooks.values[1]).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it.each(['deadline', 'unmount'])('aborts a partial response body on %s', async reason => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    signal = init?.signal;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"updatedAt":'));
        signal?.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true });
      },
    }));
  }));
  render();
  cleanup = hooks.effect!();
  await vi.advanceTimersByTimeAsync(0);
  if (reason === 'unmount') cleanup();
  else await vi.advanceTimersByTimeAsync(12_000);
  expect(signal?.aborted).toBe(true);
  if (reason === 'deadline') {
    expect(render()).toContain(strings.ko.error);
    expect(render()).not.toContain(strings.ko.loading);
  } else {
    expect(vi.getTimerCount()).toBe(0);
  }
});
