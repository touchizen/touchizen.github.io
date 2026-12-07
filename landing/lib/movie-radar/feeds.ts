import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { validDate, validUrl } from './shared';
import type { Channel } from './config';

export type NewsItem = { title: string; url: string; publishedAt: string; source: string; originalPublishedAt?: string };
export type Video = { videoId: string; title: string; url: string; publishedAt: string; channel: string };

// Parse structure without resolving external entities; preserve CDATA as literal text.
type XmlNode = { [tag: string]: XmlNode[] | string };
const parser = new XMLParser({ preserveOrder: true, htmlEntities: true, cdataPropName: '#cdata', trimValues: false, parseTagValue: false });
function children(nodes: XmlNode[], tag: string): XmlNode[][] {
  return nodes.flatMap(node => Array.isArray(node[tag]) ? [node[tag] as XmlNode[]] : []);
}
function text(nodes: XmlNode[]): string {
  return nodes.map(node => Object.values(node).map(value => Array.isArray(value) ? text(value) : value).join('')).join('');
}
function field(nodes: XmlNode[], tag: string): string {
  return text(children(nodes, tag)[0] ?? []).trim();
}
function blocks(xml: string, root: string, tag: string, label: string): XmlNode[][] {
  if (XMLValidator.validate(xml) !== true) throw new Error(`not a complete ${label} feed`);
  const document = parser.parse(xml) as XmlNode[];
  const elements = document.filter(node => Object.keys(node).some(tag => !tag.startsWith('?') && !tag.startsWith('#')));
  const roots = children(elements, root);
  if (elements.length !== 1 || roots.length !== 1) throw new Error(`not a complete ${label} feed`);
  const containers = root === 'rss' ? children(roots[0], 'channel') : roots;
  if (containers.length !== 1) throw new Error(`not a complete ${label} feed`);
  return children(containers[0], tag);
}
function date(value: string): string | null {
  const ms = Date.parse(value);
  return validDate(value) ? new Date(ms).toISOString() : null;
}

export function parseNews(xml: string): NewsItem[] {
  const entries = blocks(xml, 'rss', 'item', 'RSS');
  const items = entries.flatMap(item => {
    const title = field(item, 'title');
    const url = field(item, 'link');
    const publishedAt = date(field(item, 'pubDate'));
    const originalPublishedAt = date(field(item, 'dc:date'));
    const source = field(item, 'source') || (title.includes(' - ') ? title.slice(title.lastIndexOf(' - ') + 3).trim() : '') || '';
    if (!title || !validUrl(url) || !publishedAt || !source) return [];
    return [{ title, url, publishedAt, source, ...(originalPublishedAt && Date.parse(originalPublishedAt) <= Date.parse(publishedAt) ? { originalPublishedAt } : {}) }];
  });
  if (entries.length && !items.length) throw new Error('all RSS items failed to parse');
  return items;
}
export function parseVideos(xml: string, channel: Channel): Video[] {
  const entries = blocks(xml, 'feed', 'entry', 'Atom');
  const videos = entries.flatMap(entry => {
    const videoId = field(entry, 'yt:videoId');
    const title = field(entry, 'title');
    const publishedAt = date(field(entry, 'published'));
    if (!/^[\w-]{11}$/.test(videoId) || !title || !publishedAt) return [];
    return [{ videoId, title, publishedAt, channel: channel.name, url: `https://www.youtube.com/watch?v=${videoId}` }];
  });
  if (entries.length && !videos.length) throw new Error('all Atom entries failed to parse');
  return videos;
}
