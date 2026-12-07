import type { Channel } from './config';

export type NewsItem = { title: string; url: string; publishedAt: string; source: string; originalPublishedAt?: string };
export type Video = { videoId: string; title: string; url: string; publishedAt: string; channel: string };

// Only the text fields in these two public feeds are needed. Never evaluate XML,
// fetch entities or carry markup into the page; React escapes the resulting text.
function text(value: string): string {
  return value.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g).map(part => {
    if (part.startsWith('<![CDATA[')) return part.slice(9, -3);
    return part.replace(/<[^>]*>/g, '').replace(
      /&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
      (entity, key: string) => {
        if (key.startsWith('#')) {
          const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
          return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : entity;
        }
        return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[key.toLowerCase()];
      },
    );
  }).join('').trim();
}
function field(xml: string, tag: string): string {
  return text(xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))?.[1] ?? '');
}
function blocks(xml: string, root: string, tag: string, label: string): string[] {
  if (!new RegExp(`<${root}(?:\\s[^>]*)?>[\\s\\S]*</${root}>`, 'i').test(xml)) throw new Error(`not a complete ${label} feed`);
  const entries = Array.from(xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi')), m => m[1]);
  const starts = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'gi'))?.length ?? 0;
  if (starts !== entries.length) throw new Error(`truncated ${label} entries`);
  return entries;
}
function date(value: string): string | null {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function parseNews(xml: string): NewsItem[] {
  const entries = blocks(xml, 'rss', 'item', 'RSS');
  const items = entries.flatMap(item => {
    const title = field(item, 'title');
    const url = field(item, 'link');
    const publishedAt = date(field(item, 'pubDate'));
    const originalPublishedAt = date(field(item, 'dc:date'));
    const source = field(item, 'source') || (title.includes(' - ') ? title.slice(title.lastIndexOf(' - ') + 3).trim() : '') || '';
    if (!title || !/^https?:\/\//i.test(url) || !publishedAt || !source) return [];
    return [{ title, url, publishedAt, source, ...(originalPublishedAt ? { originalPublishedAt } : {}) }];
  });
  if (entries.length && !items.length) throw new Error('all RSS items failed to parse');
  return items;
}
export function parseVideos(xml: string, channel: Channel): Video[] {
  return blocks(xml, 'feed', 'entry', 'Atom').flatMap(entry => {
    const videoId = field(entry, 'yt:videoId');
    const title = field(entry, 'title');
    const publishedAt = date(field(entry, 'published'));
    if (!/^[\w-]{11}$/.test(videoId) || !title || !publishedAt) return [];
    return [{ videoId, title, publishedAt, channel: channel.name, url: `https://www.youtube.com/watch?v=${videoId}` }];
  });
}
