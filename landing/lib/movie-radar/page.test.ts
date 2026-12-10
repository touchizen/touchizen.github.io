import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { languages } from '../i18n';
import { parseNews, parseVideos } from './feeds';
import { OFFICIAL_CHANNELS } from './config';
import { buildWorks, isFresh, type Snapshot } from './works';
import { fetchDay, formatKst, hoursAgo, type DayState } from './client';
import MovieRadarPage, * as pageExports from '@/app/(main)/[lang]/movie-radar/page';
import { RadarContent } from '@/app/(main)/[lang]/movie-radar/RadarContent';
import { metadata } from '@/app/(main)/[lang]/movie-radar/layout';
import { strings } from '@/app/(main)/[lang]/movie-radar/strings';

const push = vi.fn();
let onLanguageChange: (lang: string) => void;
vi.mock('next/navigation', () => ({ useParams: () => ({ lang: 'ko' }), useRouter: () => ({ push }) }));
vi.mock('@/components/Header', () => ({ default: (props: { onLanguageChange: typeof onLanguageChange }) => { onLanguageChange = props.onLanguageChange; return null; } }));
vi.mock('@/components/Footer', () => ({ default: () => null }));
const now = '2026-12-07T03:00:00.000Z';
const news = parseNews(readFileSync('lib/__fixtures__/movie-radar/news.xml', 'utf8'));
const videos = parseVideos(readFileSync('lib/__fixtures__/movie-radar/videos.xml', 'utf8'), OFFICIAL_CHANNELS[5]);
const snapshot: Snapshot = { generatedAt: now, windowHours: 48, errors: ['feed unavailable'], works: buildWorks(news, videos, [{ ...videos[1], channel: '매드무비' }], now) };
const date = '2026-12-07';
const view = (data: Snapshot, at = now, onOpen: (date: string) => void = () => {}) => ({
  index: { updatedAt: data.generatedAt, dates: data.works.length ? [{ date, count: data.works.length }] : [] },
  days: { [date]: { status: 'ok', works: data.works } } as Record<string, DayState>, error: false, lang: 'ko' as const, now: at, onOpen,
});
const render = (data: Snapshot | null, error = false, at = now) => renderToStaticMarkup(createElement(RadarContent, data ? { ...view(data, at), error } : { index: null, days: {}, error, lang: 'ko', now: at, onOpen: () => {} }));

describe('time formatting', () => {
  it('formats absolute dates in KST, including day rollover, and elapsed whole hours', () => {
    expect(formatKst('2026-12-06T23:00:00Z')).toBe('2026-12-07 08:00 KST');
    expect(formatKst('2026-12-06T23:00:00Z', true)).toBe('12-07');
    expect(hoursAgo('2026-12-07T01:01:00Z', now)).toBe(1);
  });
});

describe('radar cards', () => {
  it('exports only the route component from the Next page module', () => {
    expect(Object.keys(pageExports)).toEqual(['default']);
  });
  it('shows Korean data, events, source counts, official links, KST update and competitor warning', () => {
    const html = render(snapshot);
    for (const text of ['사짜변호사', '캐스팅', '매체 2개', '[공식]', '2시간 전', '2026-12-07 12:00 KST', 'Netflix Korea', '매드무비가 12-06에 다룸']) expect(html).toContain(text);
    expect(html).toContain('https://news.google.com/articles/1');
    expect(html).toContain('https://www.youtube.com/watch?v=lmnopqrstuv');
    expect(html).toContain('data-fresh="true"');
  });
  it('recomputes freshness at view time when the collector has been down', () => {
    expect(render(snapshot, false, '2026-12-10T03:00:00Z')).not.toContain('data-fresh="true"');
  });
  it('shows loading, empty and fetch failure states, keeping data visible if present', () => {
    expect(render(null)).toContain(strings.ko.loading);
    expect(render({ ...snapshot, works: [] })).toContain(strings.ko.empty);
    expect(render(null, true)).toContain(strings.ko.error);
    expect(render(snapshot, true)).toContain('사짜변호사');
  });
  it.each(languages)('localizes the interface in $code without translating article data', ({ code }) => {
    const html = renderToStaticMarkup(createElement(RadarContent, { ...view(snapshot), lang: code }));
    expect(html).toContain(strings[code].sources(2));
    expect(html).toContain(strings[code].events.casting);
    expect(html).toContain('사짜변호사');
    expect(Object.keys(strings[code]).sort()).toEqual(Object.keys(strings.en).sort());
  });
  it('switches languages on the radar route', () => {
    expect(renderToStaticMarkup(createElement(MovieRadarPage))).toContain(strings.ko.title);
    onLanguageChange('en');
    expect(push).toHaveBeenCalledWith('/en/movie-radar/');
  });
  it('explicitly disables indexing and following and has no sitemap entry', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(readFileSync('public/sitemap-pages.xml', 'utf8')).not.toContain('movie-radar');
    expect(readFileSync('../.github/workflows/deploy.yml', 'utf8')).toContain('path: ./landing/out');
    expect(readFileSync('next.config.js', 'utf8')).toContain("output: 'export'");
  });
});

const loadDay = (works: unknown[], extra: object = {}) => fetchDay('2026-12-07', async () => new Response(JSON.stringify({ date: '2026-12-07', updatedAt: now, works, ...extra })));

it.each([
  null, {}, { firstSeenAt: 'never' }, { latestAt: null }, { title: null }, { key: '' },
  { events: ['unknown'] }, { events: null }, { sourceCount: -1 }, { official: 'yes' },
  { fresh: null }, { score: 'high' }, { articles: [null] }, { articles: [{ ...news[0], publishedAt: 'bad' }] },
  { articles: [{ ...news[0], source: null }] }, { articles: [{ ...news[0], url: 'javascript:alert(1)' }] },
  { officialVideos: null }, { officialVideos: [{ ...videos[0], videoId: null }] },
  { competitorVideos: [{ ...videos[0], channel: null }] }, { competitorVideos: [{ ...videos[0], publishedAt: 'bad' }] },
])('rejects malformed cards before rendering: %j', async invalid => {
  const work = invalid === null || Object.keys(invalid).length === 0 ? invalid : { ...snapshot.works[0], ...invalid };
  await expect(loadDay([work])).rejects.toThrow('invalid radar day');
});

it('rejects dates that overflow during KST conversion', async () => {
  await expect(loadDay([snapshot.works[0]], { updatedAt: '+275760-09-13T00:00:00.000Z' })).rejects.toThrow('invalid radar day');
});

it.each(['https://', 'http://', 'https://[broken'])('rejects snapshot links without a valid hostname: %s', url => {
  const work = { ...snapshot.works[0], articles: [{ ...news[0], url }] };
  return expect(loadDay([work])).rejects.toThrow('invalid radar day');
});

it('tells readers in every language that reopening a failed day retries it', () => {
  expect(Object.fromEntries(languages.map(l => [l.code, strings[l.code].dayError]))).toEqual({
    ko: '이 날짜를 불러오지 못했어. 접었다 다시 펼치면 다시 시도해.',
    en: 'Could not load this day. Close and reopen the section to try again.',
    ja: 'この日の情報を取得できませんでした。閉じてもう一度開くと再試行します。',
    de: 'Dieser Tag konnte nicht geladen werden. Zum erneuten Versuch den Abschnitt schließen und wieder öffnen.',
  });
});

describe('kind tag', () => {
  const base = snapshot.works[0];
  const cards = (['film', 'drama', 'unknown', undefined] as const).map(kind => ({ ...base, key: `k-${kind}`, title: `T-${kind}`, kind }));
  const card = (html: string, kind: string) => html.split('<li ').find(part => part.includes(`T-${kind}<`)) ?? '';
  const tags = { ko: ['영화', '드라마'], en: ['Film', 'Series'], ja: ['映画', 'ドラマ'], de: ['Film', 'Serie'] } as const;
  const badges = (html: string, kind: string) => (card(html, kind).split('text-xs">')[1]?.split('</div>')[0].match(/<span /g) ?? []).length;
  it.each(languages.map(l => l.code))('shows film and drama tags only in %s', lang => {
    const html = renderToStaticMarkup(createElement(RadarContent, { ...view({ ...snapshot, works: cards }), lang }));
    const [film, drama] = tags[lang];
    expect(card(html, 'film')).toContain(`>${film}<`);
    expect(card(html, 'drama')).toContain(`>${drama}<`);
    const plain = base.events.length + Number(base.official) + Number(isFresh(base.firstSeenAt, now));
    expect(badges(html, 'film')).toBe(plain + 1);
    expect(badges(html, 'drama')).toBe(plain + 1);
    for (const kind of ['unknown', 'undefined']) expect(badges(html, kind)).toBe(plain);
  });
  it('validates kind in the client: optional, but only the three values', async () => {
    const fetchWith = (kind: unknown) => loadDay([{ ...base, kind }]);
    for (const kind of ['film', 'drama', 'unknown']) await expect(fetchWith(kind)).resolves.toBeTruthy();
    await expect(fetchWith(undefined)).resolves.toBeTruthy();
    for (const kind of ['movie', 1, null]) await expect(fetchWith(kind)).rejects.toThrow();
  });
});

describe('date groups', () => {
  const base = snapshot.works[0];
  const mk = (key: string, kind: 'film' | 'drama' | 'unknown' | undefined, score: number) => ({ ...base, key, title: `T-${key}`, kind, score });
  const index = { updatedAt: now, dates: [{ date: '2026-12-08', count: 2 }, { date: '2026-12-07', count: 3 }] };
  const ok = (works: ReturnType<typeof mk>[]): DayState => ({ status: 'ok', works });
  const props = (days: Record<string, DayState>, lang: 'ko' | 'en' | 'ja' | 'de' = 'ko', onOpen: (date: string) => void = () => {}) => ({ index, days, error: false, lang, now, onOpen });
  const html = (days: Record<string, DayState>, lang: 'ko' | 'en' | 'ja' | 'de' = 'ko') => renderToStaticMarkup(createElement(RadarContent, props(days, lang)));
  const mixed = ok([mk('u1', undefined, 9), mk('d1', 'drama', 1), mk('f1', 'film', 1), mk('f2', 'film', 7), mk('u2', 'unknown', 2)]);

  it('lists dates newest first and opens only the newest', () => {
    const out = html({ '2026-12-08': mixed });
    expect(out.match(/<details/g)).toHaveLength(2);
    expect(out.match(/<details[^>]* open=""/g)).toHaveLength(1);
    expect(out.indexOf('12월 8일')).toBeLessThan(out.indexOf('12월 7일'));
    expect(out.indexOf('open=""')).toBeLessThan(out.indexOf('12월 7일'));
  });
  it('groups film, drama, other in that order, by score descending, omitting empty groups', () => {
    const out = html({ '2026-12-08': mixed });
    const groups = Array.from(out.matchAll(/data-group="(\w+)"/g), m => m[1]);
    expect(groups).toEqual(['film', 'drama', 'other']);
    const titles = Array.from(out.matchAll(/>(T-\w+)</g), m => m[1]);
    expect(titles).toEqual(['T-f2', 'T-f1', 'T-d1', 'T-u1', 'T-u2']);
    expect(Array.from(html({ '2026-12-08': ok([mk('d1', 'drama', 1)]) }).matchAll(/data-group="(\w+)"/g), m => m[1])).toEqual(['drama']);
  });
  it.each([
    ['ko', '12월 8일 (화)', '12월 7일 (월)', '2편', ['영화', '드라마', '기타']],
    ['en', 'Tue, Dec 8', 'Mon, Dec 7', '2 works', ['Film', 'Series', 'Other']],
    ['ja', '12月8日(火)', '12月7日(月)', '2件', ['映画', 'ドラマ', 'その他']],
    ['de', 'Di., 8. Dez.', 'Mo., 7. Dez.', '2 Titel', ['Film', 'Serie', 'Sonstige']],
  ] as const)('localizes date headers, counts and group labels in %s', (lang, first, second, count, labels) => {
    const out = html({ '2026-12-08': mixed }, lang);
    expect(out).toContain(`${first} · ${count}`);
    expect(out).toContain(second);
    labels.forEach(label => expect(out).toContain(`>${label}</h3>`));
  });
  it('shows loading for a day that is not loaded and an error only inside the failed section', () => {
    const out = html({ '2026-12-08': mixed, '2026-12-07': { status: 'error' } });
    expect(out).toContain(strings.ko.dayError);
    expect(out.match(new RegExp(strings.ko.dayError, 'g'))).toHaveLength(1);
    expect(out).toContain('T-f2');
    expect(html({})).toContain(strings.ko.loading);
    expect(html({ '2026-12-08': { status: 'loading' } })).not.toContain(strings.ko.dayError);
  });
  it('asks for a day only when its section is opened', () => {
    const opened: string[] = [];
    const tree = RadarContent(props({ '2026-12-08': mixed }, 'ko', date => opened.push(date)));
    const found: { onToggle: (event: unknown) => void }[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object' || !('props' in node)) return;
      const { type, props: p } = node as { type: unknown; props: { onToggle?: (event: unknown) => void; children?: unknown } };
      if (type === 'details') found.push({ onToggle: p.onToggle! });
      walk(p.children);
    };
    walk(tree);
    expect(found).toHaveLength(2);
    found[1].onToggle({ currentTarget: { open: false } });
    expect(opened).toEqual([]);
    found[1].onToggle({ currentTarget: { open: true } });
    expect(opened).toEqual(['2026-12-07']);
  });
  it('computes the 48 hour badge from firstSeenAt and the clock, not the stored flag', () => {
    const fresh = { ...mk('new', 'film', 1), firstSeenAt: '2026-12-07T01:00:00Z', fresh: false };
    const stale = { ...mk('old', 'film', 1), firstSeenAt: '2026-12-01T01:00:00Z', fresh: true };
    const out = html({ '2026-12-08': ok([fresh, stale]) });
    expect(out).toContain('data-fresh="true"');
    expect(out.match(/data-fresh="true"/g)).toHaveLength(1);
    expect(out.match(new RegExp(strings.ko.fresh, 'g'))).toHaveLength(1);
  });
  it('shows the page error when the index failed and the empty state for no dates', () => {
    expect(renderToStaticMarkup(createElement(RadarContent, { ...props({}), index: null, error: true }))).toContain(strings.ko.error);
    expect(renderToStaticMarkup(createElement(RadarContent, { ...props({}), index: { updatedAt: now, dates: [] } }))).toContain(strings.ko.empty);
  });
});

it.each([
  ['ko', '날짜마다 그날 나온 기사·공식 영상만'],
  ['en', 'each date lists only articles and official videos from that day'],
  ['ja', '日付ごとにその日の記事・公式動画のみ'],
  ['de', 'pro Datum nur Artikel und offizielle Videos dieses Tages'],
] as const)('explains in %s that each date lists only that day\'s articles and official videos', (lang, phrase) => {
  expect(strings[lang].method).toContain(phrase);
  expect(strings[lang].method).not.toMatch(/7\s*(?:일|-day|日|Tage)/);
});
