// 애드센스 자동 광고는 **모든 페이지의 <head>** 에 같은 코드가 있어야 한다 (support.google.com/adsense/answer/9274019).
//
// 이 사이트의 페이지는 두 군데서 나온다 — Next 루트 레이아웃(`<html>` 을 그리는 layout.tsx)과,
// deploy.yml 이 `landing/out/` 에 그대로 복사하는 손으로 쓴 정적 HTML. 한쪽만 고치면 나머지가
// 조용히 빠지므로 **모양 전체**에 건다 — 새 레이아웃이나 새 정적 폴더를 더해도 이 테스트가 잡는다.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SiteDocument from '@/components/SiteDocument';
import { languages } from '@/lib/i18n';

let pathname = '/ko/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const LANDING = process.cwd();
const REPO = join(LANDING, '..');

const ADSENSE_SRC =
  'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1889477374800958';

/** 일부러 광고를 안 붙이는 정적 페이지. 이유 없이 넣지 마라. */
const NO_ADS: Record<string, string> = {
  '404.html': 'Next 기본 404 — main 빌드에서도 광고 없음',
  '404/index.html': 'Next 기본 404 — main 빌드에서도 광고 없음',
  'srt2short/callback.html': 'OAuth 인증 완료 화면 — 콘텐츠 없는 화면에 광고 금지(애드센스 정책)',
  'solvemath/ChatView.html': '개발용 채팅 UI 예제 페이지',
  'solvemath/mmd.html': '개발용 Mathpix 렌더링 예제 페이지',
  'transnote/ChatUI.html': '개발용 채팅 UI 예제 페이지',
  'transnote/newChatUI.html': '개발용 채팅 UI 예제 페이지',
  'transnote/lottie.html': '개발용 Lottie 예제 페이지',
};

function walk(dir: string, keep: (file: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : walk(full, keep);
    return keep(full) ? [full] : [];
  });
}

/** deploy.yml 의 `cp -r <dir> landing/out/` 줄 = 배포되는 정적 폴더. */
function deployedStaticDirs(): string[] {
  const yml = readFileSync(join(REPO, '.github', 'workflows', 'deploy.yml'), 'utf8');
  return Array.from(yml.matchAll(/cp -r (\S+) landing\/out\//g), (m) => m[1]);
}

function headOf(html: string): string {
  const end = html.search(/<\/head>/i);
  return end < 0 ? '' : html.slice(0, end);
}

describe('AdSense auto ads code', () => {
  it('is in the <head> of each public root layout through the shared ad gate', () => {
    // The site's root layouts ([lang] and the Spanish drama blog's es) draw <html> through one shared
    // shell, so that is where their <head> is.
    const SHELL = join(LANDING, 'components', 'SiteDocument.tsx');
    const rootLayouts = Array.from(new Set(walk(join(LANDING, 'app'), (f) => f.endsWith('layout.tsx'))
      .map((f) => (readFileSync(f, 'utf8').includes('<SiteDocument') ? SHELL : f))))
      .filter((f) => readFileSync(f, 'utf8').includes('<html'));
    expect(rootLayouts.length).toBeGreaterThan(0);
    expect(rootLayouts).toContain(SHELL);

    const missing = rootLayouts
      .filter((f) => !headOf(readFileSync(f, 'utf8')).includes('<SiteAds') && !headOf(readFileSync(f, 'utf8')).includes(ADSENSE_SRC))
      .map((f) => relative(LANDING, f));
    expect(missing).toEqual([]);
  });

  it.each(['en', 'ko', 'ja', 'de'])('omits all ad code from the %s radar document', (lang) => {
    pathname = `/${lang}/movie-radar/`;
    const html = renderToStaticMarkup(createElement(SiteDocument, { lang: 'ko', children: 'radar' }));
    expect(html).not.toMatch(/adsbygoogle|googlesyndication|ca-pub-/);
    pathname = `/${lang}/movie-radar`;
    expect(renderToStaticMarkup(createElement(SiteDocument, { lang: 'ko', children: 'radar' }))).not.toContain(ADSENSE_SRC);
  });

  it.each(['/ko/movie-radar/index.html', '/ja/movie-radar/index.html', '/de/movie-radar/'])('omits ads on the radar route %s', route => {
    pathname = route;
    expect(renderToStaticMarkup(createElement(SiteDocument, { lang: 'ko', children: 'radar' }))).not.toContain(ADSENSE_SRC);
  });

  it.each(['/ko/movie%2Dradar/', '/ko/movie%2dradar', '/ko/movie%ZZradar/', '/fr/movie-radar/'])('omits ads on the encoded or unlisted-language radar route %s', route => {
    pathname = route;
    expect(renderToStaticMarkup(createElement(SiteDocument, { lang: 'ko', children: 'radar' }))).not.toContain(ADSENSE_SRC);
  });

  it('keeps ads on a look-alike path that is not the radar', () => {
    pathname = '/ko/movie-radar-foo/';
    expect(renderToStaticMarkup(createElement(SiteDocument, { lang: 'ko', children: 'x' }))).toContain(ADSENSE_SRC);
  });

  it.each(['/ko/blog/', '/de/blog/', '/en/', '/ja/products/', '/es/drama/'])('keeps ads exactly once in ordinary documents: %s', route => {
    pathname = route;
    const html = renderToStaticMarkup(createElement(SiteDocument, { lang: 'ko', children: 'blog' }));
    expect(headOf(html).split(ADSENSE_SRC)).toHaveLength(2);
  });

  it('is in the <head> of every deployed static HTML page exactly once, or says why not', () => {
    const pages = deployedStaticDirs().flatMap((dir) =>
      // `._*` 는 macOS AppleDouble 바이너리 — HTML 이 아니다.
      walk(join(REPO, dir), (f) => f.endsWith('.html') && !f.split('/').pop()!.startsWith('._')),
    );
    expect(pages.length).toBeGreaterThan(0);

    const wrong = pages
      .map((f) => relative(REPO, f))
      .filter((rel) => {
        const html = readFileSync(join(REPO, rel), 'utf8');
        const count = html.split(ADSENSE_SRC).length - 1;
        if (rel in NO_ADS) return count !== 0;
        return count !== 1 || !headOf(html).includes(ADSENSE_SRC);
      });
    expect(wrong).toEqual([]);
  });

  it('is backed by an ads.txt that authorizes the same publisher', () => {
    // Next 가 public/ 을 out/ 루트로 복사한다 → touchizen.com/ads.txt
    const adsTxt = readFileSync(join(LANDING, 'public', 'ads.txt'), 'utf8');
    expect(adsTxt).toContain('google.com, pub-1889477374800958, DIRECT, f08c47fec0942fa0');
  });
});

const exported = join(LANDING, 'out');
// Only meaningful right after a fresh build (deploy.yml sets CHECK_BUILT_HTML=1); a stale out/ would lie.
it.skipIf(!process.env.CHECK_BUILT_HTML)('checks built HTML ads and bundle syntax across languages and sections', () => {
  expect(existsSync(exported), 'CHECK_BUILT_HTML is set but landing/out/ is missing; run npm run build first').toBe(true);
  const pages = walk(exported, file => file.endsWith('.html'));
  const radar = pages.filter(file => /^[^/]+\/movie-radar\/index\.html$/.test(relative(exported, file).split(sep).join('/')));
  expect(radar).toHaveLength(languages.length);
  for (const file of radar) {
    const html = readFileSync(file, 'utf8');
    expect(html, file).toContain('noindex');
    expect(html, file).not.toMatch(/rel="canonical"|hreflang=/i);
  }
  for (const file of radar) expect(readFileSync(file, 'utf8'), file).not.toMatch(/adsbygoogle|googlesyndication|ca-pub-/);
  for (const file of pages.filter(file => !radar.includes(file))) {
    const route = relative(exported, file);
    const html = readFileSync(file, 'utf8');
    if (route in NO_ADS) {
      expect(html, route).not.toMatch(/adsbygoogle|googlesyndication|ca-pub-/);
    } else {
      expect(headOf(html).split(ADSENSE_SRC), route).toHaveLength(2);
      // Flight payloads can repeat the URL as data; count executable script tags.
      const ads = (html.match(/<script\b[^>]*>/gi) ?? []).filter(tag => tag.includes(ADSENSE_SRC));
      expect(ads, route).toHaveLength(1);
    }
  }
  // Safari < 16.4 cannot parse regex lookbehind; every script the radar page loads must be free of it.
  const radarHtml = readFileSync(join(exported, 'ko', 'movie-radar', 'index.html'), 'utf8');
  const chunks = Array.from(radarHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+\.js)"/g), m => m[1]);
  expect(chunks.length).toBeGreaterThan(0);
  for (const src of chunks) {
    const code = readFileSync(join(exported, decodeURIComponent(src).replace(/^\//, '')), 'utf8');
    expect(code, src).not.toMatch(/\(\?<[=!]/);
  }
});
