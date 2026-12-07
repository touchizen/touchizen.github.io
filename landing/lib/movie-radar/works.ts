import { CLUE_CONTEXT, DRAMA_CHANNELS, DRAMA_CLUES, DRAMA_ONLY_CLUES, EXCLUDED_WORKS, FILM_CHANNELS, FILM_CLUES, NOISE, NON_TITLES, PERSON_NAME } from './config';
import type { NewsItem, Video } from './feeds';
import { within, isFresh, OFFICIAL_VIDEO_HOURS, type Event, type Kind, type Work } from './shared';
export { isFresh, type Event, type Work, type Snapshot } from './shared';

export const EVENT_PATTERNS = {
  casting: /출연\s*확정|캐스팅/,
  filming: /크랭크인|촬영\s*(돌입|시작)/,
  production: /제작\s*확정/,
  still: /스틸(?!러)/,
  poster: /포스터/,
  trailer: /티저|예고편/,
  release: /(?:개봉일|개봉|편성)\s*확정|(?<!(?:티저|예고편|포스터|스틸)[^,.;!?…⋯→|‘’'"]*)공개일?\s*확정/,
} satisfies Record<Event, RegExp>;
const QUOTED_TITLE = /‘([^’]+)’|'([^']*)'|「([^」]+)」|《([^》]+)》|〈([^〉]+)〉|“([^”]+)”|"([^"]*)"/g;
const eventText = (title: string) => title.replace(QUOTED_TITLE, match => ' '.repeat(match.length)).replace(/\s(?:및|그리고)\s/g, match => ',' + ' '.repeat(match.length - 1));

export const normalizeTitle = (title: string) => title.normalize('NFKC').toLowerCase().replace(new RegExp('[^\\p{L}\\p{N}]', 'gu'), '');
function titleCandidates(title: string): { name: string; index: number }[] {
  return Array.from(title.matchAll(QUOTED_TITLE))
    .flatMap(match => {
      const name = (match.slice(1).find(v => v !== undefined) ?? '').replace(/^\\+|\\+$/g, '').trim();
      const key = normalizeTitle(name);
      const workMarker = /(?:영화|드라마|시리즈|작품)\s*$/.test(title.slice(0, match.index)) || /^\s*(?:영화|드라마|시리즈)/.test(title.slice(match.index! + match[0].length));
      if (PERSON_NAME.test(name) && !workMarker) return [];
      if (!key || Array.from(name).length > 25 || NON_TITLES.has(name) || /(?:한국 |새 |신작 |표 )(?:영화|드라마|시리즈)$/.test(name)) return [];
      return [{ name, index: match.index! }];
    });
}
export function classifyEvents(title: string): Event[] {
  title = eventText(title);
  return (Object.keys(EVENT_PATTERNS) as Event[]).filter(event => EVENT_PATTERNS[event].test(title));
}
// 안방극장 is a stock drama phrase; 시리즈 after a quoted title or before 새/최초/사상 names a franchise, not a series.
const voteText = (headline: string) => headline.replace(/안방\s*극장/g, '드라마').replace(/(^|[^니])시리즈\s*(?:새(?=\s)|최초|사상)/g, '$1').replace(new RegExp(`(${QUOTED_TITLE.source})(?:\\s*시리즈)?`, 'g'), '$1');
const clueFound = (text: string, clue: string) => new RegExp(CLUE_CONTEXT[clue] ?? (/^[A-Za-z]+$/.test(clue) ? `(?:^|[^A-Za-z])${clue}(?![A-Za-z])` : clue), 'i').test(text);
const hasClue = (text: string, clues: string[]) => clues.some(clue => clueFound(text, clue));
export const stripSource = (item: NewsItem) => item.title.endsWith(` - ${item.source}`) ? item.title.slice(0, -` - ${item.source}`.length) : item.title;
// One vote per headline or channel; a headline with both film and drama clues abstains.
export function classifyKind(headlines: string[], channels: string[]): Kind {
  let film = 0, drama = 0;
  for (const headline of headlines.map(voteText)) {
    const f = hasClue(headline, FILM_CLUES), d = hasClue(headline, DRAMA_ONLY_CLUES);
    if (f !== d) f ? film++ : drama++;
  }
  for (const channel of channels) {
    if (FILM_CHANNELS.includes(channel)) film++;
    else if (DRAMA_CHANNELS.includes(channel)) drama++;
  }
  return film === drama ? 'unknown' : film > drama ? 'film' : 'drama';
}
function matchingVideos(videos: Video[], key: string, now: string, hours: number): Video[] {
  // Preserve word boundaries before normalization: "D.P." is not GoodPartner,
  // and a common noun inside a sentence is not evidence of a matching work.
  const letters = '[^\\p{L}\\p{N}]';
  const pattern = new RegExp(`(^|${letters})${Array.from(key).join(`${letters}*`)}($|${letters})`, 'iu');
  return Array.from(new Map(videos.filter(v => within(v.publishedAt, now, hours) && pattern.test(v.title.normalize('NFKC')) && !NOISE.test(v.title)).map(v => [v.videoId, v])).values())
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}
function eventSubjects(title: string, events: Event[]): { title: string; events: Event[] }[] {
  const candidates = titleCandidates(title);
  const selected = new Map<string, Set<Event>>();
  for (const event of events) {
    for (const match of Array.from(eventText(title).matchAll(new RegExp(EVENT_PATTERNS[event].source, 'g')))) {
      const preceding = candidates.filter(c => c.index < match.index!);
      const subject = preceding[preceding.length - 1] ?? candidates[0];
      if (!subject) continue;
      const assigned = selected.get(subject.name) ?? new Set<Event>();
      assigned.add(event);
      selected.set(subject.name, assigned);
    }
  }
  return Array.from(selected, ([name, assigned]) => ({ title: name, events: Array.from(assigned) }));
}

export function buildWorks(news: NewsItem[], official: Video[], competitors: Video[], now: string, previous: Pick<Work, 'key' | 'firstSeenAt'>[] = []): Work[] {
  const groups = new Map<string, { title: string; articles: Map<string, NewsItem>; events: Set<Event>; multi: Set<string> }>();
  for (const item of news) {
    const headline = stripSource(item);
    if (!within(item.publishedAt, now, 48) || NOISE.test(headline)) continue;
    const events = classifyEvents(headline);
    if (!events.length) continue;
    const subjects = eventSubjects(headline, events);
    for (const subject of subjects) {
      const { title } = subject;
      const key = normalizeTitle(title);
      if (EXCLUDED_WORKS.some(work => work.key === key)) continue;
      const unconditional = subject.events.some(e => ['casting', 'filming', 'production'].includes(e));
      if (!unconditional && !DRAMA_CLUES.some(clue => headline.toLowerCase().includes(clue.toLowerCase())) && !matchingVideos(official, key, now, OFFICIAL_VIDEO_HOURS).length) continue;
      const group = groups.get(key) ?? { title, articles: new Map<string, NewsItem>(), events: new Set<Event>(), multi: new Set<string>() };
      const existing = group.articles.get(item.url);
      if (!existing || Date.parse(item.publishedAt) < Date.parse(existing.publishedAt)) group.articles.set(item.url, item);
      if (new Set(subjects.map(s => normalizeTitle(s.title))).size > 1) group.multi.add(item.url);
      subject.events.forEach(event => group.events.add(event));
      groups.set(key, group);
    }
  }
  return Array.from(groups.entries()).map(([key, group]): Work => {
    const articles = Array.from(group.articles.values()).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.url.localeCompare(b.url));
    const old = previous.find(w => w.key === key)?.firstSeenAt;
    const firstSeenAt = [...articles.map(a => a.publishedAt), ...(old && Number.isFinite(Date.parse(old)) ? [old] : [])].sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const officialVideos = matchingVideos(official, key, now, OFFICIAL_VIDEO_HOURS);
    const competitorVideos = matchingVideos(competitors, key, now, 30 * 24);
    const sourceCount = new Set(articles.map(a => a.source)).size;
    const isOfficial = articles.some(a => /\[공식\]/.test(a.title));
    const events = (Object.keys(EVENT_PATTERNS) as Event[]).filter(e => group.events.has(e));
    return { key, title: group.title, events, sourceCount, official: isOfficial, kind: classifyKind(Array.from(group.articles.values()).filter(a => !group.multi.has(a.url)).map(stripSource), Array.from(new Set(officialVideos.map(v => v.channel)))), firstSeenAt, latestAt: articles[0].publishedAt, fresh: isFresh(firstSeenAt, now), articles: articles.slice(0, 5), officialVideos, competitorVideos, score: sourceCount + (isOfficial ? 2 : 0) + officialVideos.length };
  }).sort((a, b) => b.score - a.score || Date.parse(b.latestAt) - Date.parse(a.latestAt) || a.key.localeCompare(b.key, 'ko'));
}
