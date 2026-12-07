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
const snapshot = { generatedAt: '2026-12-07T03:00:00Z', windowHours: 48, works: [], errors: [] };
const render = () => { hooks.cursor = 0; return renderToStaticMarkup(createElement(Page)); };
let cleanup: (() => void) | undefined;
beforeEach(() => { hooks.values = []; hooks.effect = undefined; vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T04:00:00Z')); });
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('radar client lifecycle', () => {
  it('loads the fetched snapshot, advances the clock, and clears its timer on unmount', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(snapshot))));
    expect(render()).toContain(strings.ko.loading);
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    expect(render()).toContain(strings.ko.empty);
    expect(render()).toContain('2026-12-07 12:00 KST');
    expect(hooks.values[2]).toBe('2026-12-07T04:00:00.000Z');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hooks.values[2]).toBe('2026-12-07T04:01:00.000Z');
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('replaces loading with a visible error after a failed request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    render();
    cleanup = hooks.effect!();
    await vi.advanceTimersByTimeAsync(0);
    expect(render()).toContain(strings.ko.error);
    expect(render()).not.toContain(strings.ko.loading);
  });
  it.each(['success', 'failure'])('ignores a late %s after unmount', async outcome => {
    let resolve!: (value: Response) => void;
    let reject!: (reason: Error) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((yes, no) => { resolve = yes; reject = no; })));
    render();
    cleanup = hooks.effect!();
    cleanup();
    if (outcome === 'success') resolve(new Response(JSON.stringify(snapshot)));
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
        controller.enqueue(new TextEncoder().encode('{"generatedAt":'));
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
