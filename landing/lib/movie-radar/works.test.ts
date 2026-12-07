import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseNews, parseVideos, type NewsItem, type Video } from './feeds';
import { fetchDay } from './client';
import { DRAMA_CHANNELS, DRAMA_CLUES, DRAMA_ONLY_CLUES, FILM_CHANNELS, FILM_CLUES, OFFICIAL_CHANNELS } from './config';
import { normalizeTitle, classifyEvents, classifyKind, buildWorks, isFresh } from './works';

const now = '2026-12-07T03:00:00.000Z';
const news = parseNews(readFileSync('lib/__fixtures__/movie-radar/news.xml', 'utf8'));
const videos = parseVideos(readFileSync('lib/__fixtures__/movie-radar/videos.xml', 'utf8'), OFFICIAL_CHANNELS[5]);
const article = (over: Partial<NewsItem> = {}): NewsItem => ({ ...news[0], ...over });
const keysOf = (title: string) => buildWorks([article({ title })], [], [], now).map(w => w.key);
const video = (over: Partial<Video> = {}): Video => ({ ...videos[0], ...over });

describe('work names and events', () => {
  it.each(['‘빛’', "'빛'", '「빛」', '《빛》', '〈빛〉', '“빛”', '"빛"'])('extracts paired quotes: %s', title => {
    expect(keysOf(`${title} 영화 제작 확정`)).toEqual(['빛']);
  });
  it('rejects long titles and normalizes titles', () => {
    expect(keysOf("'김남길' '사짜 변호사' ‘사짜변호사’ '" + '가'.repeat(26) + "' 제작 확정")).toEqual(['사짜변호사']);
    expect(normalizeTitle(' 사짜 : 변호사! ')).toBe('사짜변호사');
  });
  it('merges differently-spelled titles from different sources into one work', () => {
    const works = buildWorks([
      article({ title: "'사짜 변호사' 출연 확정", source: 'A', url: 'https://example.com/a' }),
      article({ title: '‘사짜변호사’ 출연 확정', source: 'B', url: 'https://example.com/b' }),
    ], [], [], now);
    expect(works).toHaveLength(1);
    expect(works[0].sourceCount).toBe(2);
  });
  it.each(["'공식' 제작 확정", "'' 제작 확정", "'…' 제작 확정"])('rejects a generic or empty title: %s', title => {
    expect(keysOf(title)).toEqual([]);
  });
  it('rejects a listed non-title that is not a person-name shape', () => {
    expect(keysOf("'출연 확정' 제작 확정")).toEqual([]);
  });
  it.each([
    ['출연 확정·캐스팅', ['casting']], ['크랭크인·촬영 돌입·촬영 시작', ['filming']], ['제작 확정', ['production']], ['첫 스틸 공개', ['still']], ['포스터 공개', ['poster']], ['티저 예고편', ['trailer']], ["'현혹' 티저 예고편 공개⋯12월 18일 공개 확정", ['trailer', 'release']], ["'현혹' 티저 공개→12월 18일 공개 확정", ['trailer', 'release']], ["'현혹' 티저 공개|12월 18일 공개 확정", ['trailer', 'release']], ['공개 확정·개봉 확정·편성 확정', ['release']], ['출연 검토 중', []],
  ])('classifies %s', (title, events) => expect(classifyEvents(title)).toEqual(events));
});

describe('ranked works', () => {
  it('groups fixture titles and admits clue-free stills only with a matching official video', () => {
    const works = buildWorks(news, videos, [], now);
    expect(works.map(w => w.title)).toEqual(['사짜변호사', '현혹', '꽃은 미끼야', '궁에는 개꽃이 산다', '금지된 여자']);
    expect(works[0]).toMatchObject({ key: '사짜변호사', events: ['casting'], sourceCount: 2, official: true, firstSeenAt: '2026-12-07T01:00:00.000Z', fresh: true, score: 5 });
    expect(buildWorks(news, [], [], now).some(w => w.title === '현혹')).toBe(false);
  });
  it('rejects entertainment, brand films and cars even with a channel match or broadcasting clue', () => {
    const junk = news.slice(7).concat(article({ title: "KBS 예능 '무대' 캐스팅 확정" }));
    const matching = junk.map((n, i) => video({ title: n.title, videoId: String(i) }));
    expect(buildWorks(junk, matching, [], now)).toEqual([]);
  });
  it('deduplicates links and publishers, limits articles to five, and unions events', () => {
    const rows = Array.from({ length: 8 }, (_, i) => article({ url: `https://example.com/${i}`, source: i < 4 ? 'A' : 'B', title: `'사짜변호사' ${i === 7 ? '크랭크인' : '출연 확정'}` }));
    const [work] = buildWorks([...rows, rows[0]], [], [], now);
    expect(work.sourceCount).toBe(2);
    expect(work.articles).toHaveLength(5);
    expect(work.events).toEqual(['casting', 'filming']);
    expect(work.score).toBe(2);
  });
  it('uses 7-day official and 30-day competitor windows, deduplicating video IDs', () => {
    const official = video({ title: '사짜변호사 티저', publishedAt: '2026-11-30T03:00:00Z' });
    const competitor = video({ title: '사짜변호사 소개', channel: '매드무비', publishedAt: '2026-11-07T03:00:00Z' });
    const [work] = buildWorks([article()], [official, official, { ...official, videoId: 'old', publishedAt: '2026-11-30T02:59:59Z' }, { ...official, videoId: 'future', publishedAt: '2026-12-08T03:00:00Z' }], [competitor, { ...competitor, videoId: 'old', publishedAt: '2026-11-07T02:59:59Z' }], now);
    expect(work.officialVideos).toHaveLength(1);
    expect(work.competitorVideos).toEqual([competitor]);
    expect(work.score).toBe(4);
  });
  it('drops out-of-window and future news but preserves earlier first observation for recurring works', () => {
    const prior = buildWorks([article({ publishedAt: '2026-12-05T03:00:00Z' })], [], [], '2026-12-05T04:00:00Z');
    const [work] = buildWorks([article()], [], [], now, prior);
    expect(work.firstSeenAt).toBe('2026-12-05T03:00:00Z');
    expect(work.fresh).toBe(true);
    expect(buildWorks([article()], [], [], '2026-12-07T04:00:00Z', prior)[0].fresh).toBe(false);
    expect(buildWorks([article({ publishedAt: '2026-12-05T02:59:59Z' }), article({ publishedAt: '2026-12-08T00:00:00Z' })], [], [], now)).toEqual([]);
    expect(isFresh('2026-12-05T03:00:00Z', now)).toBe(true);
    expect(isFresh('2026-12-08T00:00:00Z', now)).toBe(false);
  });
  it('breaks score ties by the latest article', () => {
    const works = buildWorks([article({ title: "'먼저' 출연 확정" }), article({ title: "'나중' 출연 확정", publishedAt: now, url: 'https://example.com/new' })], [], [], now);
    expect(works.map(w => w.title)).toEqual(['나중', '먼저']);
  });
});

// Regressions found in the first live snapshot: past roles and quoted ad copy
// are not separate releases, and D.P. must not match the middle of GoodPartner.
describe('live headline regressions', () => {
  it.each([
    ["김남길, ENA '사짜변호사' 출연 확정..'열혈사제'·'트리거' 잇는다 - Chosunbiz", ['사짜변호사']],
    ['‘서른, 아홉’ 김지현, ‘D.P.’ 시즌2 출연 확정 - JTBC', []],
    ['영화 ‘젠플루언서’ 메인 예고편 공개, “내가 사라질수록 그녀는 완벽해진다” - ABC뉴스', ['젠플루언서']],
    ["디즈니+ 제대로 준비했다…호화 캐스팅으로 공개 전부터 난리난 '한국 드라마' - 위키트리", []],
    ['TV CHOSUN [시고르 아모르] 김지훈-박주현, 초 신박 ‘메이드인 시장표 드라마’ 출격! 2차 티저 대공개! - 경기평화신문', []],
  ])('selects the event subject from %s', (title, expected) => {
    expect(buildWorks([article({ title })], [], [], now).map(w => w.title)).toEqual(expected);
  });
  it('matches whole work names, allowing punctuation and spacing but not word interiors', () => {
    const dp = article({ title: "영화 'A.B.' 티저 공개" });
    const blood = article({ title: "영화 '혈육' 캐스팅 확정", url: 'https://example.com/blood' });
    const official = [video({ title: '#GrabBag #sbsdrama' }), video({ videoId: 'match', title: '[A. B.] 공식 예고편' }), video({ videoId: 'blood', title: '[연애남매2] 혈육들의 솔직한 연애 상담' })];
    const works = buildWorks([dp, blood], official, [], now);
    expect(works.find(w => w.title === 'A.B.')?.officialVideos.map(v => v.videoId)).toEqual(['match']);
    expect(works.find(w => w.title === '혈육')?.officialVideos).toEqual([]);
  });
});

it('assigns each event only to its subject, including repeated event mentions', () => {
  const result = buildWorks([article({ title: "영화 '하늘' 포스터 공개, '바다' 티저 공개, '구름' 포스터 공개" })], [], [], now);
  expect(result.find(w => w.title === '하늘')?.events).toEqual(['poster']);
  expect(result.find(w => w.title === '바다')?.events).toEqual(['trailer']);
  expect(result.find(w => w.title === '구름')?.events).toEqual(['poster']);
});

it('rejects an unlisted likely person name unless explicitly identified as a work', () => {
  expect(keysOf("'박보검' 출연 확정")).toEqual([]);
  expect(keysOf("영화 '김비서' 캐스팅 확정")).toEqual(['김비서']);
});

it('excludes released and non-Korean works identified in snapshot headlines', () => {
  // Headlines inspected in the committed snapshot; keep this fixture independent
  // of future collector commits, which should no longer contain these works.
  const headlines = [
    '‘서른, 아홉’ 김지현, ‘D.P.’ 시즌2 출연 확정 - JTBC',
    "이제훈, '모범택시3' 출연 확정됐다 - 브런치",
    '영화 ‘약사의 혼잣말’ 최종 예고편, 사상 최대의 위기에 빠진 마오마오 - Hypebeast.KR',
    '‘리갈하이’ 원작 리메이크 티저 공개…진구X서은수, 싱크로율↑ - JTBC',
  ];
  expect(buildWorks(headlines.map(title => article({ title })), [], [], now)).toEqual([]);
});

it('assigns events using quote positions rather than earlier unquoted words', () => {
  const result = buildWorks([article({ title: '바다를 배경으로 한 영화 ‘하늘’ 포스터 공개, 영화 ‘바다’ 티저 공개' })], [], [], now);
  expect(result.find(w => w.title === '하늘')?.events).toEqual(['poster']);
  expect(result.find(w => w.title === '바다')?.events).toEqual(['trailer']);
});

it.each([
  ['‘하늘’ 메인 예고편 공개 확정', ['trailer']],
  ['‘하늘’ 티저 공개 확정', ['trailer']],
  ['‘하늘’ 포스터 공개 확정', ['poster']],
  ['‘하늘’ 공개일 확정', ['release']],
  ['‘하늘’ 개봉일 확정', ['release']],
  ['‘하늘’ 포스터 공개 확정, 개봉일 확정', ['poster', 'release']],
])('distinguishes release dates from promotional announcements: %s', (title, events) => {
  expect(classifyEvents(title)).toEqual(events);
  expect(buildWorks([article({ title: `영화 ${title}` })], [], [], now)[0].events).toEqual(events);
});

it('retains repeated quote positions when assigning later events', () => {
  const title = '영화 ‘하늘’ 포스터 공개, 영화 ‘바다’ 티저 공개, 영화 ‘하늘’ 제작 확정';
  const result = buildWorks([article({ title })], [], [], now);
  expect(result.find(w => w.title === '하늘')?.events).toEqual(['production', 'poster']);
  expect(result.find(w => w.title === '바다')?.events).toEqual(['trailer']);
});

it.each([
  ['영화 ‘하늘’ 티저 12월 10일 공개 확정', ['trailer']],
  ['영화 ‘하늘’ 메인 포스터 오늘 공개 확정', ['poster']],
  ['영화 ‘하늘’ 포스터 공개, 공개일 확정', ['poster', 'release']],
])('keeps dated promotional announcements out of release tags: %s', (title, events) => {
  expect(classifyEvents(title)).toEqual(events);
  expect(buildWorks([article({ title })], [], [], now)[0].events).toEqual(events);
});

it.each([
  ['영화 ‘하늘’ 포스터 공개일 확정', ['poster']],
  ['영화 ‘하늘’ 첫 스틸 공개 확정', ['still']],
  ['영화 ‘하늘’ 스틸 공개일 확정', ['still']],
])('excludes promotional release confirmations: %s', (title, events) => {
  expect(classifyEvents(title)).toEqual(events);
  expect(buildWorks([article({ title })], [], [], now)[0].events).toEqual(events);
});

it('ignores event words inside quoted titles while preserving subject positions', () => {
  const title = '영화 ‘스틸 라이프’ 주연 검토 중';
  expect(classifyEvents(title)).toEqual([]);
  expect(buildWorks([article({ title })], [], [], now)).toEqual([]);
  const result = buildWorks([article({ title: '영화 ‘포스터’ 주연 검토 중, 영화 ‘하늘’ 티저 공개, 영화 ‘스틸 라이프’ 제작 확정' })], [], [], now);
  expect(result.map(w => [w.title, w.events])).toEqual(expect.arrayContaining([
    ['하늘', ['trailer']], ['스틸 라이프', ['production']],
  ]));
  expect(result).toHaveLength(2);
});

it.each([
  '라이언 고슬링 ‘스타워즈’ 세계관 합류…‘스타파이터’ 2027년 5월 개봉 확정 - 스포츠동아',
  '영화 "삭 숲 특수부대" 포스터에서 르 쉬안 티엔은 맨손으로 악어의 입을 막고 있다. - Vietnam.vn',
])('excludes confirmed foreign films from snapshot headlines: %s', title => {
  expect(buildWorks([article({ title })], [], [], now)).toEqual([]);
});

const sixOutletWorks = buildWorks(Array.from({ length: 6 }, (_, i) => article({
  url: `https://example.com/${i}`, source: `Outlet ${i}`,
  title: `영화 ‘빛’ 캐스팅 확정${i === 5 ? ' [공식]' : ''}`,
})), [], [], now);
it.each([
  ['committed', JSON.parse(readFileSync('../data/movie-radar/latest.json', 'utf8'))],
  ['six outlets with official sixth article', { generatedAt: now, windowHours: 48, errors: [], works: sixOutletWorks, seen: { 빛: sixOutletWorks[0].firstSeenAt } }],
])('stores valid snapshot invariants: %s', async (_name, stored) => {
  const day = { date: '2026-12-07', updatedAt: now, works: stored.works };
  await expect(fetchDay('2026-12-07', async () => new Response(JSON.stringify(day)))).resolves.toEqual(day);
  for (const work of stored.works) {
    expect(work.score).toBeGreaterThanOrEqual(work.sourceCount);
    expect(work.sourceCount).toBeGreaterThanOrEqual(new Set(work.articles.map((a: NewsItem) => a.source.trim())).size);
    expect(work.articles.length).toBeLessThanOrEqual(5);
  }
});

it('scores all six fixture outlets including the hidden official article', () => {
  expect(sixOutletWorks[0]).toMatchObject({ sourceCount: 6, official: true, score: 8 });
  expect(sixOutletWorks[0].articles).toHaveLength(5);
});

it.each([false, true])('preserves the earliest duplicate article timestamp regardless of order: %s', reverse => {
  const rows = [article({ publishedAt: '2026-12-06T10:00:00.000Z' }), article()];
  const [work] = buildWorks(reverse ? rows.reverse() : rows, [], [], now);
  expect(work.firstSeenAt).toBe('2026-12-06T10:00:00.000Z');
  expect(work.articles).toHaveLength(1);
});

describe('outlet suffix is not headline text', () => {
  it('does not treat an outlet name as a drama clue', () => {
    expect(buildWorks([article({ title: "아이브 '리부트' 티저 공개 - iMBC 연예", source: 'iMBC 연예' })], [], [], now)).toEqual([]);
  });
  it('does not classify an event from the outlet name', () => {
    expect(buildWorks([article({ title: "영화 '하늘' 주연 검토 중 - 스틸데일리", source: '스틸데일리' })], [], [], now)).toEqual([]);
  });
  it('does not drop a headline because the outlet name matches NOISE', () => {
    expect(buildWorks([article({ title: "영화 '하늘' 캐스팅 확정 - 한국광고신문", source: '한국광고신문' })], [], [], now).map(w => w.key)).toEqual(['하늘']);
  });
});

it('ends a promo clause at a conjunction before a release announcement', () => {
  const title = '영화 ‘빛’ 티저 공개 및 12월 공개 확정';
  expect(classifyEvents(title)).toEqual(['trailer', 'release']);
  expect(buildWorks([article({ title })], [], [], now)[0].events).toEqual(['trailer', 'release']);
});

it.each([
  "고인범, '오늘은 뭐묵지' 시즌3 출연 확정...구수한 생활 연기 선보인다! - RNX뉴스",
  '드디어 새 포스터 ‘시맨틱에러:더무비’ 설레는 명장면 - JTBC',
])('excludes already released works from the round-three snapshot headlines: %s', title => {
  expect(buildWorks([article({ title })], [], [], now)).toEqual([]);
});

it.each(['명품 신스틸러 임철수, ‘은퇴요원’ 출연 확정', '신스틸러 임철수, 드라마 ‘은퇴요원’ 합류'])('does not treat 신스틸러 as a still event: %s', title => {
  expect(classifyEvents(title)).not.toContain('still');
});
it('classifies 신스틸러 headline with 출연 확정 as casting only', () => {
  expect(classifyEvents('명품 신스틸러 임철수, ‘은퇴요원’ 출연 확정')).toEqual(['casting']);
});
it('strips stray backslashes around an escaped quoted title', () => {
  const works = buildWorks([article({ title: "\\'꽃은 미끼야\\' 캐스팅 확정" })], [], [], now);
  expect(works[0].title).toBe('꽃은 미끼야');
});

describe('film/drama kind', () => {
  it.each([
    ["김남길·이주빈 만남 성사…ENA '사짜변호사' 출연 확정", 'drama'],
    ["김예림, SBS 새 드라마 '꽃은 미끼야' 캐스팅…", 'drama'],
    ["영화 '신병 더 무비' 캐릭터 포스터 11종 공개", 'film'],
    ["영화 '젠플루언서' 메인 예고편 공개", 'film'],
    ["'빛' 출연 확정", 'unknown'],
  ])('classifies %s as %s', (title, kind) => {
    expect(classifyKind([title], [])).toBe(kind);
    expect(buildWorks([article({ title: `${title} - 매체`, source: '매체' })], [], [], now).map(w => w.kind)).toEqual([kind]);
  });
  it('lets official channels vote and ignores ambiguous platforms', () => {
    expect(classifyKind([], ['쇼박스'])).toBe('film');
    expect(classifyKind([], ['tvN DRAMA'])).toBe('drama');
    expect(classifyKind([], ['Netflix Korea', 'TVING', '스튜디오지니'])).toBe('unknown');
    for (const channel of ['Netflix Korea', 'Disney Plus Korea', 'TVING', '쿠팡플레이', 'wavve', '스튜디오지니']) expect(classifyKind([], [channel])).toBe('unknown');
  });
  it('only names real official channels', () => {
    const names = OFFICIAL_CHANNELS.map(c => c.name);
    for (const name of [...FILM_CHANNELS, ...DRAMA_CHANNELS]) expect(names).toContain(name);
  });
  it('counts official video channels in buildWorks, once per channel', () => {
    const recent = new Date(Date.parse(now) - 3_600_000).toISOString();
    const clip = (channel: string, id: string) => video({ title: '빛 공식 예고편', channel, videoId: id, publishedAt: recent });
    const film = buildWorks([article({ title: "'빛' 출연 확정" })], [clip('쇼박스', 'aaaaaaaaaaa')], [], now);
    expect(film.map(w => w.kind)).toEqual(['film']);
    const dupes = buildWorks([
      article({ title: "영화 '빛' 출연 확정", url: 'https://example.com/1' }),
      article({ title: "'빛' 개봉 확정", url: 'https://example.com/2' }),
    ], ['bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'].map(id => clip('tvN DRAMA', id)), [], now);
    expect(dupes.map(w => w.kind)).toEqual(['film']);
  });
  it('casts one vote per source: mixed clues abstain, ties and no votes are unknown, majority wins', () => {
    expect(classifyKind(['영화 드라마 캐스팅'], [])).toBe('unknown');
    expect(classifyKind(['영화 캐스팅', 'SBS 드라마 캐스팅'], [])).toBe('unknown');
    expect(classifyKind(['영화 캐스팅', '개봉 확정', 'tvN 캐스팅'], [])).toBe('film');
    expect(classifyKind(['드라마 캐스팅', '드라마 캐스팅'], ['쇼박스'])).toBe('drama');
  });
  it.each([
    ["'빛' 편성 확정", 'drama'],
    ["12부작 '빛' 캐스팅", 'drama'],
    ["tvn '빛' 캐스팅", 'drama'],
    ["'빛' 캐스팅 수목드라마", 'drama'],
    ["박은빈, '빛' 출연 확정…2년 만에 안방극장 복귀", 'drama'],
    ["'빛' 방영 확정", 'drama'],
    ["영화배우 김OO, 넷플릭스 시리즈의 주인공 됐다…'빛' 출연 확정", 'unknown'],
    ["영화제 수상 OOO, 미니시리즈 새 도전…'빛' 출연 확정", 'unknown'],
    ["'빛' 캐스팅 확정…새 미니시리즈의 주인공", 'drama'],
    ["'신과함께' 시리즈 김용화 감독 신작 '빛' 제작 확정", 'unknown'],
    ["'범죄도시5' 캐스팅 확정…시리즈 최초 여성 빌런", 'unknown'],
    ['영화배우 김OO "시리즈는 처음"…\'빛\' 출연 확정', 'unknown'],
    ["'빛' 캐스팅 확정…시리즈 사상 최대 규모", 'unknown'],
    ["영화배우 김OO, '빛' 출연 확정…'시리즈 첫 도전'", 'unknown'],
    ['영화배우 김OO "설렌다"…\'빛\' 출연 확정 "시리즈는 처음"', 'unknown'],
    ["넷플릭스 시리즈 새해 첫 작품 '빛' 캐스팅", 'drama'],
    ["'빛' Arena 캐스팅", 'unknown'],
    ["'빛' ENAble 캐스팅", 'unknown'],
    ["'부작용' 캐스팅 확정", 'unknown'],
    ["'수목원의 봄' 출연 확정", 'unknown'],
    ["'빛' Scenario 캐스팅", 'unknown'],
    ["마동석 '범죄도시5' 크랭크인…시리즈 새 빌런은", 'unknown'],
  ])('matches kind clues as words: %s', (title, kind) => {
    expect(classifyKind([title], [])).toBe(kind);
  });
  it('keeps one work spelled two ways as a single subject', () => {
    expect(buildWorks([article({ title: "tvN '사짜 변호사' 출연 확정…‘사짜변호사’ 포스터 공개" })], [], [], now).map(w => w.kind)).toEqual(['drama']);
  });
  it('pins the kind clue lists', () => {
    expect(FILM_CLUES).toEqual(['영화', '개봉', '극장', '관객', '무비']);
    expect(DRAMA_ONLY_CLUES).toEqual(['드라마', '시리즈', '첫 방송', '편성', '부작', '방영', '월화', '수목', '금토', '토일', '일일', '미니시리즈', 'tvN', 'KBS', 'SBS', 'MBC', 'JTBC', 'ENA']);
    expect(FILM_CHANNELS).toEqual(['CJ ENM Movie', '롯데엔터테인먼트', '쇼박스', '플러스엠', '바이포엠스튜디오']);
    expect(DRAMA_CHANNELS).toEqual(['tvN DRAMA', 'KBS Drama', 'SBS Drama', 'MBCdrama', 'JTBC Drama', 'ENA DRAMA', 'ENA']);
  });
  it('does not vote for headlines that name two works', () => {
    const title = "영화 '가나다' 캐스팅 확정, '라마바사' 출연 확정";
    expect(buildWorks([article({ title })], [], [], now).map(w => w.kind)).toEqual(['unknown', 'unknown']);
  });
  it('votes over every article, not just the five shown', () => {
    const at = (h: number) => new Date(Date.parse(now) - h * 3_600_000).toISOString();
    const items = [1, 2, 3].map(h => article({ title: "드라마 '빛' 출연 확정", url: `https://example.com/d${h}`, publishedAt: at(h) }))
      .concat([4, 5, 6].map(h => article({ title: "영화 '빛' 출연 확정", url: `https://example.com/f${h}`, publishedAt: at(h) })));
    expect(buildWorks(items, [], [], now).map(w => w.kind)).toEqual(['unknown']);
  });
  it('lets 더 무비 alone vote film', () => {
    expect(classifyKind(["'신병 더 무비', 캐릭터 포스터 11종 공개.."], [])).toBe('film');
  });
  it('does not admit works whose only clue is a kind-only word (gate unchanged)', () => {
    for (const clue of ['관객', '첫 방송', '무비']) expect(keysOf(`'빛' 포스터 공개 ${clue}`)).toEqual([]);
    expect(keysOf("새 수목 '빛' 포스터 공개")).toEqual(['빛']);
    expect(DRAMA_CLUES).toEqual(['영화', '드라마', '시리즈', '주연', '극장', '개봉', '넷플릭스', '디즈니', '티빙', '쿠팡', '웨이브', 'tvN', 'KBS', 'SBS', 'MBC', 'JTBC', 'ENA', '수목', '월화', '금토', '토일', '일일', '미니시리즈']);
  });
  it('strips the outlet suffix before voting', () => {
    const works = buildWorks([article({ title: "'빛' 출연 확정 - 영화뉴스", source: '영화뉴스' })], [], [], now);
    expect(works[0].kind).toBe('unknown');
  });
});
