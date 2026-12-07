import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { languages } from '../i18n';
import { parseNews, parseVideos } from './feeds';
import { OFFICIAL_CHANNELS } from './config';
import { buildWorks, isFresh, type Snapshot } from './works';
import { fetchSnapshot, formatKst, hoursAgo, SNAPSHOT_URL } from './client';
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
const render = (data: Snapshot | null, error = false, at = now) => renderToStaticMarkup(createElement(RadarContent, { snapshot: data, error, lang: 'ko', now: at }));

describe('raw snapshot client', () => {
  it('loads the main-branch snapshot without a site rebuild', async () => {
    expect(SNAPSHOT_URL).toBe('https://raw.githubusercontent.com/touchizen/touchizen.github.io/main/data/movie-radar/latest.json');
    expect(await fetchSnapshot(async url => {
      expect(url).toBe(SNAPSHOT_URL);
      return new Response(JSON.stringify(snapshot));
    })).toEqual(snapshot);
  });
  it('rejects a missing snapshot, malformed JSON or wrong schema', async () => {
    await expect(fetchSnapshot(async () => new Response('', { status: 404 }))).rejects.toThrow();
    await expect(fetchSnapshot(async () => new Response('not json'))).rejects.toThrow();
    await expect(fetchSnapshot(async () => new Response('{}'))).rejects.toThrow();
  });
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
    for (const text of ['사짜변호사', '캐스팅', '매체 2개', '[공식]', '2시간 전', '2026-12-07 12:00 KST', '피드 오류 1개', 'Netflix Korea', '매드무비가 12-06에 다룸']) expect(html).toContain(text);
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
    const html = renderToStaticMarkup(createElement(RadarContent, { snapshot, error: false, lang: code, now }));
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

it.each([
  null, {}, { firstSeenAt: 'never' }, { latestAt: null }, { title: null }, { key: '' },
  { events: ['unknown'] }, { events: null }, { sourceCount: -1 }, { official: 'yes' },
  { fresh: null }, { score: 'high' }, { articles: [null] }, { articles: [{ ...news[0], publishedAt: 'bad' }] },
  { articles: [{ ...news[0], source: null }] }, { articles: [{ ...news[0], url: 'javascript:alert(1)' }] },
  { officialVideos: null }, { officialVideos: [{ ...videos[0], videoId: null }] },
  { competitorVideos: [{ ...videos[0], channel: null }] }, { competitorVideos: [{ ...videos[0], publishedAt: 'bad' }] },
])('rejects malformed cards before rendering: %j', async invalid => {
  const work = invalid === null || Object.keys(invalid).length === 0 ? invalid : { ...snapshot.works[0], ...invalid };
  await expect(fetchSnapshot(async () => new Response(JSON.stringify({ ...snapshot, works: [work] })))).rejects.toThrow('invalid radar snapshot');
});

it('rejects dates that overflow during KST conversion', async () => {
  const generatedAt = '+275760-09-13T00:00:00.000Z';
  await expect(fetchSnapshot(async () => new Response(JSON.stringify({ ...snapshot, generatedAt })))).rejects.toThrow('invalid radar snapshot');
});

it.each(['https://', 'http://', 'https://[broken'])('rejects snapshot links without a valid hostname: %s', url => {
  const work = { ...snapshot.works[0], articles: [{ ...news[0], url }] };
  return expect(fetchSnapshot(async () => new Response(JSON.stringify({ ...snapshot, works: [work] })))).rejects.toThrow('invalid radar snapshot');
});

describe('kind tag', () => {
  const base = snapshot.works[0];
  const cards = (['film', 'drama', 'unknown', undefined] as const).map(kind => ({ ...base, key: `k-${kind}`, title: `T-${kind}`, kind }));
  const card = (html: string, kind: string) => html.split('<li ').find(part => part.includes(`T-${kind}<`)) ?? '';
  const tags = { ko: ['영화', '드라마'], en: ['Film', 'Series'], ja: ['映画', 'ドラマ'], de: ['Film', 'Serie'] } as const;
  const badges = (html: string, kind: string) => (card(html, kind).split('text-xs">')[1]?.split('</div>')[0].match(/<span /g) ?? []).length;
  it.each(languages.map(l => l.code))('shows film and drama tags only in %s', lang => {
    const html = renderToStaticMarkup(createElement(RadarContent, { snapshot: { ...snapshot, works: cards }, error: false, lang, now }));
    const [film, drama] = tags[lang];
    expect(card(html, 'film')).toContain(`>${film}<`);
    expect(card(html, 'drama')).toContain(`>${drama}<`);
    const plain = base.events.length + Number(base.official) + Number(isFresh(base.firstSeenAt, now));
    expect(badges(html, 'film')).toBe(plain + 1);
    expect(badges(html, 'drama')).toBe(plain + 1);
    for (const kind of ['unknown', 'undefined']) expect(badges(html, kind)).toBe(plain);
  });
  it('validates kind in the client: optional, but only the three values', async () => {
    const fetchWith = (kind: unknown) => fetchSnapshot(async () => new Response(JSON.stringify({ ...snapshot, works: [{ ...base, kind }] })));
    for (const kind of ['film', 'drama', 'unknown']) await expect(fetchWith(kind)).resolves.toBeTruthy();
    await expect(fetchWith(undefined)).resolves.toBeTruthy();
    for (const kind of ['movie', 1, null]) await expect(fetchWith(kind)).rejects.toThrow();
  });
});
