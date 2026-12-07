import { EVENT_KEYS, KIND_KEYS, validDate, validUrl, type Day, type DayIndex, type Snapshot, type Work } from './shared';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const list = (value: unknown, valid: (item: unknown) => boolean) => Array.isArray(value) && value.every(valid);
const article = (value: unknown) => record(value) && nonempty(value.title) && validUrl(value.url) && validDate(value.publishedAt) && nonempty(value.source);
const video = (value: unknown) => record(value) && nonempty(value.title) && validUrl(value.url) && validDate(value.publishedAt) && nonempty(value.channel) && typeof value.videoId === 'string' && /^[\w-]{11}$/.test(value.videoId);
const work = (value: unknown) => record(value) && nonempty(value.key) && nonempty(value.title)
  && validDate(value.firstSeenAt) && validDate(value.latestAt)
  && list(value.events, event => typeof event === 'string' && EVENT_KEYS.some(key => key === event))
  && (value.kind === undefined || KIND_KEYS.some(kind => kind === value.kind))
  && typeof value.sourceCount === 'number' && Number.isInteger(value.sourceCount) && value.sourceCount >= 0
  && typeof value.score === 'number' && Number.isFinite(value.score)
  && typeof value.official === 'boolean' && typeof value.fresh === 'boolean'
  && list(value.articles, article) && list(value.officialVideos, video) && list(value.competitorVideos, video);

export { work as isWork };

// Collector commits are visible through the raw CDN without a site rebuild.
const DATA_URL = 'https://raw.githubusercontent.com/touchizen/touchizen.github.io/main/data/movie-radar';
export const SNAPSHOT_URL = `${DATA_URL}/latest.json`;
export const INDEX_URL = `${DATA_URL}/days/index.json`;
export const dayUrl = (date: string) => `${DATA_URL}/days/${date}.json`;
const validDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
export async function fetchSnapshot(fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Snapshot> {
  const response = await fetcher(SNAPSHOT_URL, { signal });
  if (!response.ok) throw new Error(`snapshot HTTP ${response.status}`);
  const snapshot: unknown = await response.json();
  if (!record(snapshot) || !validDate(snapshot.generatedAt) || snapshot.windowHours !== 48 || !list(snapshot.works, work) || !list(snapshot.errors, nonempty)) throw new Error('invalid radar snapshot');
  return snapshot as Snapshot;
}

export function formatKst(date: string, short = false): string {
  const kst = new Date(Date.parse(date) + 9 * 3_600_000).toISOString();
  return short ? kst.slice(5, 10) : `${kst.slice(0, 10)} ${kst.slice(11, 16)} KST`;
}
export const hoursAgo = (date: string, now: string) => Math.max(0, Math.floor((Date.parse(now) - Date.parse(date)) / 3_600_000));

async function fetchJson(url: string, fetcher: typeof fetch, signal?: AbortSignal): Promise<unknown> {
  const response = await fetcher(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
export async function fetchIndex(fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<DayIndex> {
  const index = await fetchJson(INDEX_URL, fetcher, signal);
  if (!record(index) || !validDate(index.updatedAt) || !list(index.dates, entry => record(entry) && validDay(entry.date) && Number.isInteger(entry.count) && (entry.count as number) >= 0)) throw new Error('invalid radar index');
  return index as DayIndex;
}
export async function fetchDay(date: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Day> {
  if (!validDay(date)) throw new Error('invalid radar day');
  const day = await fetchJson(dayUrl(date), fetcher, signal);
  if (!record(day) || day.date !== date || !validDate(day.updatedAt) || !list(day.works, work)) throw new Error('invalid radar day');
  return day as Day;
}

export type DayState = { status: 'loading' | 'error' } | { status: 'ok'; works: Work[] };
// Every request gets its own 12 second deadline (body included); close() aborts
// whatever is still running. Each day is requested at most once.
export function createRadarLoader(fetcher: typeof fetch, onChange: (days: Record<string, DayState>) => void) {
  const active = new Map<AbortController, ReturnType<typeof setTimeout>>();
  const requested = new Set<string>();
  let days: Record<string, DayState> = {};
  let closed = false;
  async function run<T>(job: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    active.set(controller, setTimeout(() => controller.abort(), 12_000));
    try { return await job(controller.signal); } finally { clearTimeout(active.get(controller)); active.delete(controller); }
  }
  const set = (date: string, state: DayState) => { days = { ...days, [date]: state }; if (!closed) onChange(days); };
  return {
    loadIndex: () => run(signal => fetchIndex(fetcher, signal)),
    loadDay(date: string) {
      if (requested.has(date)) return;
      requested.add(date);
      set(date, { status: 'loading' });
      run(signal => fetchDay(date, fetcher, signal)).then(day => set(date, { status: 'ok', works: day.works }), () => set(date, { status: 'error' }));
    },
    close() { closed = true; active.forEach((deadline, controller) => { clearTimeout(deadline); controller.abort(); }); },
  };
}
