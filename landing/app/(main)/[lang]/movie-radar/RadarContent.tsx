import type { Language } from '@/lib/i18n';
import { formatKst, hoursAgo, type DayState } from '@/lib/movie-radar/client';
import { isFresh, type DayIndex, type Work } from '@/lib/movie-radar/shared';
import { strings } from './strings';

const external = { target: '_blank', rel: 'noopener noreferrer', className: 'underline underline-offset-2 break-words hover:text-primary-500' };

type Props = { index: DayIndex | null; days: Record<string, DayState>; error: boolean; lang: Language; now: string; onOpen: (date: string) => void };
const GROUPS = ['film', 'drama', 'other'] as const;

export function RadarContent({ index, days, error, lang, now, onOpen }: Props) {
  const s = strings[lang];
  const card = (work: Work) => {
    // A failed cron leaves old JSON online, and day files go stale. Freshness must
    // follow the reader's clock, not the flag frozen in the file.
    const fresh = isFresh(work.firstSeenAt, now);
    return <li key={work.key} data-fresh={fresh} className={`rounded-2xl border p-4 sm:p-6 ${fresh ? 'border-primary-400 dark:border-primary-600 bg-primary-50/30 dark:bg-primary-900/20' : 'border-gray-200 dark:border-gray-800'}`}>
      <h2 className="text-xl font-bold break-words">{work.title}</h2>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {work.kind && work.kind !== 'unknown' && <span className="rounded-full bg-gray-100 dark:bg-gray-800 px-2.5 py-1">{s.kinds[work.kind]}</span>}
        {work.events.map(event => <span key={event} className="rounded-full bg-gray-100 dark:bg-gray-800 px-2.5 py-1">{s.events[event]}</span>)}
        {work.official && <span className="rounded-full bg-blue-100 dark:bg-blue-950 px-2.5 py-1">{s.official}</span>}
        {fresh && <span className="rounded-full bg-primary-100 dark:bg-primary-900 px-2.5 py-1">{s.fresh}</span>}
      </div>
      <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{s.sources(work.sourceCount)} · <time dateTime={work.firstSeenAt} title={formatKst(work.firstSeenAt)}>{s.ago(hoursAgo(work.firstSeenAt, now))}</time></p>
      <h3 className="mt-4 mb-2 text-sm font-semibold">{s.articles}</h3>
      <ul className="space-y-3 text-sm">
        {work.articles.map(article => <li key={article.url}><a href={article.url} {...external}>{article.title}</a><span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">{article.source} · <time dateTime={article.publishedAt}>{formatKst(article.publishedAt)}</time></span></li>)}
      </ul>
      {work.officialVideos.length > 0 && <>
        <h3 className="mt-4 mb-2 text-sm font-semibold">{s.videos}</h3>
        <ul className="space-y-3 text-sm">{work.officialVideos.map(video => <li key={video.videoId}><a href={video.url} {...external}>{video.title}</a><span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">{video.channel} · {formatKst(video.publishedAt)}</span></li>)}</ul>
      </>}
      {work.competitorVideos.map(video => <p key={video.videoId} className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200"><a href={video.url} {...external}>{s.covered(video.channel, formatKst(video.publishedAt, true))}</a></p>)}
    </li>;
  };
  const groupsOf = (works: Work[]) => GROUPS.map(group => ({ group, works: works.filter(work => (work.kind === 'film' || work.kind === 'drama' ? work.kind : 'other') === group).sort((a, b) => b.score - a.score) })).filter(g => g.works.length);
  return (
    <>
      {error && <p role="alert" className="mb-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-4 text-amber-800 dark:text-amber-200">{s.error}</p>}
      {!index && !error && <p role="status">{s.loading}</p>}
      {index && <>
        <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">
          {s.updated}: <time dateTime={index.updatedAt}>{formatKst(index.updatedAt)}</time>
        </p>
        {index.dates.length === 0 && <p>{s.empty}</p>}
        <div className="space-y-4">
          {index.dates.map((entry, position) => {
            const state = days[entry.date];
            return <details key={entry.date} open={position === 0} onToggle={event => { if (event.currentTarget.open) onOpen(entry.date); }} className="rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6">
              <summary className="cursor-pointer text-lg font-bold">{`${s.day(entry.date)} · ${s.count(entry.count)}`}</summary>
              {(!state || state.status === 'loading') && <p role="status" className="mt-4">{s.loading}</p>}
              {state?.status === 'error' && <p role="alert" className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-4 text-amber-800 dark:text-amber-200">{s.dayError}</p>}
              {state?.status === 'ok' && groupsOf(state.works).map(({ group, works }) => <div key={group} data-group={group}>
                <h3 className="mt-6 mb-3 text-base font-semibold">{s.groups[group]}</h3>
                <ul className="space-y-5">{works.map(card)}</ul>
              </div>)}
            </details>;
          })}
        </div>
      </>}
    </>
  );
}
