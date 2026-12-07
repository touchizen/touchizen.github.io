import type { Language } from '@/lib/i18n';
import { formatKst, hoursAgo } from '@/lib/movie-radar/client';
import { isFresh, type Snapshot } from '@/lib/movie-radar/shared';
import { strings } from './strings';

const external = { target: '_blank', rel: 'noopener noreferrer', className: 'underline underline-offset-2 break-words hover:text-primary-500' };

export function RadarContent({ snapshot, error, lang, now }: { snapshot: Snapshot | null; error: boolean; lang: Language; now: string }) {
  const s = strings[lang];
  return (
    <>
      {error && <p role="alert" className="mb-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-4 text-amber-800 dark:text-amber-200">{s.error}</p>}
      {!snapshot && !error && <p role="status">{s.loading}</p>}
      {snapshot && <>
        <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">
          {s.updated}: <time dateTime={snapshot.generatedAt}>{formatKst(snapshot.generatedAt)}</time> · {s.errors(snapshot.errors.length)}
        </p>
        {snapshot.works.length === 0 && <p>{s.empty}</p>}
        <ul className="space-y-5">
          {snapshot.works.map(work => {
            // A failed cron leaves old JSON online. Freshness must follow the
            // reader's clock, not the flag frozen in the last good snapshot.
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
          })}
        </ul>
      </>}
    </>
  );
}
