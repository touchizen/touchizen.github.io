import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NEWS_QUERIES, OFFICIAL_CHANNELS, COMPETITOR_CHANNELS, newsUrl, videoUrl } from './config';
import { parseNews, parseVideos } from './feeds';

const fixture = (name: string) => readFileSync(`lib/__fixtures__/movie-radar/${name}.xml`, 'utf8');

describe('configured public feeds', () => {
  it('requests all thirteen two-day Korean news searches', () => {
    expect(NEWS_QUERIES).toHaveLength(13);
    expect(new Set(NEWS_QUERIES).size).toBe(13);
    expect(newsUrl('출연 확정')).toBe('https://news.google.com/rss/search?q=%EC%B6%9C%EC%97%B0%20%ED%99%95%EC%A0%95%20when%3A2d&hl=ko&gl=KR&ceid=KR:ko');
  });
  it('keeps eighteen official channels separate from the extensible competitor list', () => {
    expect(OFFICIAL_CHANNELS).toHaveLength(18);
    expect(OFFICIAL_CHANNELS.find(c => c.name === 'Netflix Korea')?.id).toBe('UCiEEF51uRAeZeCo8CJFhGWw');
    expect(COMPETITOR_CHANNELS).toEqual([{ name: '매드무비', id: 'UCBquPwf_YEAzCmPpd_tfzAA' }]);
    expect(videoUrl(COMPETITOR_CHANNELS[0])).toBe('https://www.youtube.com/feeds/videos.xml?channel_id=UCBquPwf_YEAzCmPpd_tfzAA');
  });
});

describe('feed parsing', () => {
  it('reads Google titles, dates, links and source with suffix fallback', () => {
    const news = parseNews(fixture('news'));
    expect(news).toHaveLength(10);
    expect(news[0]).toEqual({ title: '[공식] 김남길, ‘사짜변호사’ 출연 확정 - 스포츠동아', url: 'https://news.google.com/articles/1', publishedAt: '2026-12-07T01:00:00.000Z', source: '스포츠동아' });
    expect(news[1].source).toBe('이투데이');
  });
  it('reads Atom IDs, CDATA, numeric entities, channel and dates', () => {
    const videos = parseVideos(fixture('videos'), OFFICIAL_CHANNELS[5]);
    expect(videos[0]).toMatchObject({ videoId: 'abcdefghijk', title: '현혹 | 공식 티저 & 첫 스틸 | 넷플릭스', channel: 'Netflix Korea', url: 'https://www.youtube.com/watch?v=abcdefghijk', publishedAt: '2026-12-06T23:00:00.000Z' });
    expect(videos[1].title).toBe('사짜 변호사 | 공식 예고편 & 인터뷰');
  });
  it('prefers source and skips malformed items and unsafe links', () => {
    const xml = '<rss><channel><item><title>&quot;빛&quot; 영화 티저 - suffix</title><link>https://example.com/?a=1&amp;b=2</link><pubDate>2026-12-07</pubDate><source>Actual</source></item><item><title>bad</title><link>javascript:alert(1)</link><pubDate>2026-12-07</pubDate></item><item><title>bad date</title><link>https://example.com</link><pubDate>never</pubDate></item></channel></rss>';
    expect(parseNews(xml)).toEqual([{ title: '"빛" 영화 티저 - suffix', url: 'https://example.com/?a=1&b=2', publishedAt: '2026-12-07T00:00:00.000Z', source: 'Actual' }]);
  });
  it('distinguishes an empty feed from a failed or truncated response', () => {
    expect(parseNews('<rss><channel></channel></rss>')).toEqual([]);
    expect(() => parseNews('<html>blocked</html>')).toThrow(/RSS/);
    expect(() => parseNews('<rss><channel><item>')).toThrow(/RSS/);
    expect(() => parseVideos('<html>blocked</html>', OFFICIAL_CHANNELS[0])).toThrow(/Atom/);
    expect(parseVideos('<feed></feed>', OFFICIAL_CHANNELS[0])).toEqual([]);
  });
});

it('takes the last publisher suffix when a headline itself contains a separator', () => {
  const [item] = parseNews('<rss><channel><item><title>영화 티저 - 부제 - 신문</title><link>https://example.com</link><pubDate>2026-12-07</pubDate></item></channel></rss>');
  expect(item.source).toBe('신문');
});

it('preserves literal CDATA while decoding adjacent plain XML text', () => {
  const [item] = parseNews('<rss><channel><item><title>영화 <![CDATA[‘A <B> &amp; C’]]> &amp; 제작 확정 - 신문</title><link>https://example.com</link><pubDate>2026-12-07</pubDate></item></channel></rss>');
  expect(item.title).toBe('영화 ‘A <B> &amp; C’ & 제작 확정 - 신문');
});

it.each(['<rss><channel><item/></channel></rss>', '<rss></rss>', '<rss><other><channel/></other></rss>'])('rejects invalid RSS structure or entirely invalid items: %s', xml => {
  expect(() => parseNews(xml)).toThrow(/RSS/);
});

it('counts real RSS items without treating CDATA markup as nodes', () => {
  const xml = '<rss><channel><item><title><![CDATA[영화 <item> 제작 확정 - 신문]]></title><link>https://example.com</link><pubDate>2026-12-07</pubDate></item></channel></rss>';
  expect(parseNews(xml)[0].title).toBe('영화 <item> 제작 확정 - 신문');
});

it.each(['<entry/>', '<entry><title>missing ID and date</title></entry>'])('rejects Atom feeds with no valid entries: %s', entry => {
  expect(() => parseVideos(`<feed>${entry}</feed>`, COMPETITOR_CHANNELS[0])).toThrow(/all Atom entries/);
});

it.each(['+275760-09-13T00:00:00.000Z', '2026-12-08T00:00:00Z', 'invalid'])('omits unusable original dates: %s', original => {
  const [item] = parseNews(`<rss><channel><item><title>영화 ‘빛’ 캐스팅 확정 - 신문</title><link>https://example.com/a</link><pubDate>2026-12-07</pubDate><dc:date>${original}</dc:date></item></channel></rss>`);
  expect(item.originalPublishedAt).toBeUndefined();
});
it('rejects publication dates that overflow in KST', () => {
  expect(() => parseNews('<rss><channel><item><title>빛 - 신문</title><link>https://example.com/a</link><pubDate>+275760-09-13T00:00:00.000Z</pubDate></item></channel></rss>')).toThrow(/failed to parse/);
});

it.each(['<rss><channel/></rss><html/>', '<html/><rss><channel/></rss>'])('rejects additional top-level RSS elements: %s', xml => {
  expect(() => parseNews(xml)).toThrow(/not a complete RSS/);
});
it('rejects additional top-level Atom elements', () => {
  expect(() => parseVideos('<feed/><html/>', OFFICIAL_CHANNELS[0])).toThrow(/not a complete Atom/);
});
it('accepts a single root with XML declaration and comments', () => {
  expect(parseNews('<?xml version="1.0"?><!-- feed --><rss><channel/></rss>')).toEqual([]);
});

it.each(['https://', 'http://', 'https://[broken'])('rejects article links without a valid hostname: %s', url => {
  expect(() => parseNews(`<rss><channel><item><title>빛 - 신문</title><link>${url}</link><pubDate>2026-12-07</pubDate></item></channel></rss>`)).toThrow(/failed to parse/);
});
