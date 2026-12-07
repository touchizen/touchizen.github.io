export type Channel = { name: string; id: string };

export const NEWS_QUERIES = [
  '출연 확정', '캐스팅 확정', '크랭크인', '촬영 돌입', '제작 확정', '첫 스틸 공개',
  '포스터 공개 영화', '포스터 공개 드라마', '티저 공개 영화', '티저 공개 드라마',
  '예고편 공개 영화', '공개 확정 시리즈', '개봉 확정',
];

export const OFFICIAL_CHANNELS: Channel[] = [
  { name: 'CJ ENM Movie', id: 'UCRV0Gb4i99Aj9UiqCE8xlvw' },
  { name: '롯데엔터테인먼트', id: 'UCC2F35lZ0drUeMJOATXde2g' },
  { name: '쇼박스', id: 'UCvvsOdnAQH4fl50DY17eV1A' },
  { name: '플러스엠', id: 'UCsLHf-l27Rb4CK-i8cmqEEw' },
  { name: '바이포엠스튜디오', id: 'UClhcOuj5GDEmUAfg2R6LkGQ' },
  { name: 'Netflix Korea', id: 'UCiEEF51uRAeZeCo8CJFhGWw' },
  { name: 'Disney Plus Korea', id: 'UCtdz9LWNNQKUg4Xpma_40Ug' },
  { name: 'TVING', id: 'UCNIiH_4ArJNd_cDZApZ7AFg' },
  { name: '쿠팡플레이', id: 'UCjn-VbcIkAeXQKCmLJV8YwQ' },
  { name: 'wavve', id: 'UCym5538xAEEppbridXozfgw' },
  { name: 'tvN DRAMA', id: 'UC9w-h_ciMmX64TcLRcb1xPg' },
  { name: 'KBS Drama', id: 'UChpjIaEgwtDZtmWEkzFulSA' },
  { name: 'SBS Drama', id: 'UC6erIDuvbOaAO-OT5rB2Xew' },
  { name: 'MBCdrama', id: 'UC7lb15P-Hux7A5gBuhCxtuQ' },
  { name: 'JTBC Drama', id: 'UCkbJc8jMcTXwhtmN5VMwfXg' },
  { name: 'ENA DRAMA', id: 'UCw0ZKmxFBc9donV317twWeA' },
  { name: 'ENA', id: 'UCAP8OK0GHFbnL5OkY3j04Xw' },
  { name: '스튜디오지니', id: 'UCXmRJfZ3atLVLDiO5Ufycvw' },
];
export const COMPETITOR_CHANNELS: Channel[] = [
  { name: '매드무비', id: 'UCBquPwf_YEAzCmPpd_tfzAA' },
];

export const FILM_CLUES = ['영화', '개봉', '극장', '관객', '무비'];
export const DRAMA_ONLY_CLUES = ['드라마', '시리즈', '첫 방송', '편성', '부작', '방영', '월화', '수목', '금토', '토일', '일일', '미니시리즈', 'tvN', 'KBS', 'SBS', 'MBC', 'JTBC', 'ENA'];
// Kind clues that need context to avoid false hits (부작용, 수목원); ASCII clues always match as whole words.
export const CLUE_CONTEXT: Record<string, string> = { 부작: '\\d\\s*부작', 수목: '수목(?:극|드라마)' };
// Netflix/Disney+/TVING/Coupang Play/wavve/스튜디오지니 carry both kinds, so they gate works but never vote.
export const FILM_CHANNELS = ['CJ ENM Movie', '롯데엔터테인먼트', '쇼박스', '플러스엠', '바이포엠스튜디오'];
export const DRAMA_CHANNELS = ['tvN DRAMA', 'KBS Drama', 'SBS Drama', 'MBCdrama', 'JTBC Drama', 'ENA DRAMA', 'ENA'];
export const DRAMA_CLUES = ['영화', '드라마', '시리즈', '주연', '극장', '개봉', '넷플릭스', '디즈니', '티빙', '쿠팡', '웨이브', 'tvN', 'KBS', 'SBS', 'MBC', 'JTBC', 'ENA', '수목', '월화', '금토', '토일', '일일', '미니시리즈'];
export const NOISE = /예능|미스터트롯|미스트롯|브랜드\s*필름|광고|자동차|현대차|기아차|SUV|뮤직비디오|뮤지컬|콘서트|오디션|재방송|종영|최종회/i;
// Ambiguous three-syllable names need an explicit film/drama marker to count as works.
export const PERSON_NAME = /^[김이박최정강조윤장임한오서신권황안송류유홍전고문양손배백허남심노하곽성차주우구민진지엄채원천방공현변함도][가-힣]{2}$/;
// A small denylist, not a claim that short Korean words can reliably be identified as people.
export const NON_TITLES = new Set(['공식', '단독', '출연 확정', '캐스팅 확정', '제작 확정', '첫 스틸', '티저', '예고편', '포스터', '영화', '드라마', '주연', '김남길', '이주빈', '김예림', '우도환', '박은빈', '김재원', '오윤아', '안솔빈', '신용석', '정선경', '이화겸', '수지', '김선호', '신세경']);

export const newsUrl = (query: string) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:2d`)}&hl=ko&gl=KR&ceid=KR:ko`;
export const videoUrl = (channel: Channel) =>
  `https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`;

// Normalized title keys; revisit explicitly when a new season is announced.
export const EXCLUDED_WORKS: { key: string; seasonNote?: string }[] = [
  { key: '오늘은뭐묵지', seasonNote: 'Snapshot casting headline names 고인범 in season 3, already premiered November 26.' },
  { key: '시맨틱에러더무비', seasonNote: 'Snapshot JTBC poster headline: film released August 31, 2022.' },
  { key: '스타파이터', seasonNote: 'Snapshot headline names Ryan Gosling joining Star Wars: US film.' },
  { key: '삭숲특수부대', seasonNote: 'Vietnam.vn snapshot headline names 르 쉬안 티엔: Vietnamese film.' },
  { key: 'dp', seasonNote: 'Snapshot headline announces 김지현 joining season 2 (2023).' },
  { key: '모범택시3', seasonNote: 'Snapshot headline announces 이제훈 joining season 3, already released.' },
  { key: '약사의혼잣말', seasonNote: 'Snapshot trailer headline names 마오마오: Japanese animation.' },
  { key: '리갈하이', seasonNote: 'Snapshot teaser names 진구 and 서은수: the released Korean remake.' },
];
