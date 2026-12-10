import type { Language } from '@/lib/i18n';
import type { Event, Kind } from '@/lib/movie-radar/shared';

const dayParts = (date: string) => { const [y, m, d] = date.split('-').map(Number); return { m, d, w: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }; };
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DE_MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];

// Only the navigation label belongs in the site's shared translation bundle.
type Strings = {
  title: string; subtitle: string; loading: string; empty: string; error: string;
  updated: string; official: string; fresh: string; articles: string; videos: string; method: string;
  sources: (n: number) => string; ago: (n: number) => string;
  covered: (channel: string, date: string) => string;
  dayError: string; day: (date: string) => string; count: (n: number) => string; groups: { film: string; drama: string; other: string }; events: Record<Event, string>; kinds: Record<Exclude<Kind, 'unknown'>, string>;
};
export const strings: Record<Language, Strings> = {
  ko: {
    title: '기대작 레이더', subtitle: '곧 만날 영화·드라마, 지금 영상으로 소개할 후보.',
    loading: '소식 불러오는 중…', empty: '최근 48시간에 잡힌 작품이 없어.', error: '소식을 불러오지 못했어. 잠시 후 새로고침해 줘.',
    updated: '마지막 갱신', official: '[공식]', fresh: '48시간 이내', articles: '대표 기사', videos: '공식 영상',
    sources: n => `매체 ${n}개`, ago: n => `${n}시간 전`, covered: (channel, date) => `${channel}가 ${date}에 다룸`,
    dayError: '이 날짜를 불러오지 못했어. 접었다 다시 펼치면 다시 시도해.', day: date => { const { m, d, w } = dayParts(date); return `${m}월 ${d}일 (${'일월화수목금토'[w]})`; }, count: n => `${n}편`, groups: { film: '영화', drama: '드라마', other: '기타' },
    kinds: { film: '영화', drama: '드라마' },
    events: { casting: '캐스팅', filming: '크랭크인', production: '제작 확정', still: '스틸', poster: '포스터', trailer: '티저/예고편', release: '공개일' },
    method: '하루 두 번 · 최근 48시간 뉴스 · 날짜마다 그날 나온 기사·공식 영상만 · 경쟁 채널 30일. 제목 기준 자동 분류라 누락·오분류가 있을 수 있어. 영상 피드는 채널의 최근 업로드만 제공해. 처음 뜬 시각은 수집으로 확인한 가장 이른 기사 시각이야.',
  },
  en: {
    title: 'Upcoming Release Radar', subtitle: 'Upcoming Korean films and dramas to consider for your next video.',
    loading: 'Loading news…', empty: 'No matching works in the last 48 hours.', error: 'Could not load the news. Please refresh shortly.',
    updated: 'Last updated', official: '[Official]', fresh: 'Within 48 hours', articles: 'Selected articles', videos: 'Official videos',
    sources: n => `${n} sources`, ago: n => `${n} hours ago`, covered: (channel, date) => `${channel} covered this on ${date}`,
    dayError: 'Could not load this day. Close and reopen the section to try again.', day: date => { const { m, d, w } = dayParts(date); return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][w]}, ${EN_MONTHS[m - 1]} ${d}`; }, count: n => `${n} works`, groups: { film: 'Film', drama: 'Series', other: 'Other' },
    kinds: { film: 'Film', drama: 'Series' },
    events: { casting: 'Casting', filming: 'Filming', production: 'Production confirmed', still: 'Stills', poster: 'Poster', trailer: 'Teaser/trailer', release: 'Release date' },
    method: 'Twice daily · 48-hour news · each date lists only articles and official videos from that day · 30-day competitor videos. Title-based matching can miss or misclassify works. Video feeds only include recent channel uploads. First seen means the earliest article observed by this collector.',
  },
  ja: {
    title: '期待作レーダー', subtitle: '次の動画で紹介したい、公開予定の韓国映画・ドラマ。',
    loading: 'ニュースを読み込み中…', empty: '直近48時間に該当する作品はありません。', error: 'ニュースを取得できませんでした。しばらくして再読み込みしてください。',
    updated: '最終更新', official: '[公式]', fresh: '48時間以内', articles: '主な記事', videos: '公式動画',
    sources: n => `${n}媒体`, ago: n => `${n}時間前`, covered: (channel, date) => `${channel}が${date}に紹介済み`,
    dayError: 'この日の情報を取得できませんでした。閉じてもう一度開くと再試行します。', day: date => { const { m, d, w } = dayParts(date); return `${m}月${d}日(${'日月火水木金土'[w]})`; }, count: n => `${n}件`, groups: { film: '映画', drama: 'ドラマ', other: 'その他' },
    kinds: { film: '映画', drama: 'ドラマ' },
    events: { casting: 'キャスティング', filming: '撮影開始', production: '制作決定', still: 'スチール', poster: 'ポスター', trailer: 'ティザー・予告編', release: '公開日' },
    method: '1日2回 · ニュース48時間 · 日付ごとにその日の記事・公式動画のみ · 競合動画30日。タイトルによる分類には漏れや誤りがあります。動画フィードは直近の投稿のみ。初出は収集できた最も古い記事の日時です。',
  },
  de: {
    title: 'Film- und Serienradar', subtitle: 'Kommende koreanische Filme und Serien für dein nächstes Video.',
    loading: 'Nachrichten werden geladen…', empty: 'Keine passenden Werke in den letzten 48 Stunden.', error: 'Nachrichten konnten nicht geladen werden. Bitte später neu laden.',
    updated: 'Zuletzt aktualisiert', official: '[Offiziell]', fresh: 'Innerhalb von 48 Stunden', articles: 'Ausgewählte Artikel', videos: 'Offizielle Videos',
    sources: n => `${n} Quellen`, ago: n => `vor ${n} Stunden`, covered: (channel, date) => `${channel} berichtete am ${date}`,
    dayError: 'Dieser Tag konnte nicht geladen werden. Zum erneuten Versuch den Abschnitt schließen und wieder öffnen.', day: date => { const { m, d, w } = dayParts(date); return `${['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'][w]}, ${d}. ${DE_MONTHS[m - 1]}`; }, count: n => `${n} Titel`, groups: { film: 'Film', drama: 'Serie', other: 'Sonstige' },
    kinds: { film: 'Film', drama: 'Serie' },
    events: { casting: 'Besetzung', filming: 'Drehbeginn', production: 'Produktion bestätigt', still: 'Szenenbilder', poster: 'Plakat', trailer: 'Teaser/Trailer', release: 'Veröffentlichung' },
    method: 'Zweimal täglich · Nachrichten: 48 Stunden · pro Datum nur Artikel und offizielle Videos dieses Tages · Konkurrenz: 30 Tage. Die Titelzuordnung kann Werke übersehen oder falsch einordnen. Video-Feeds enthalten nur die neuesten Uploads. Erstmals gesehen bezeichnet den frühesten erfassten Artikel.',
  },
};
