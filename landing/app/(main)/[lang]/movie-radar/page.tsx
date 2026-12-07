'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { languages, type Language } from '@/lib/i18n';
import { fetchSnapshot } from '@/lib/movie-radar/client';
import { type Snapshot } from '@/lib/movie-radar/shared';
import { strings } from './strings';
import { RadarContent } from './RadarContent';

export default function MovieRadarPage() {
  const router = useRouter();
  const params = useParams();
  const lang: Language = languages.some(l => l.code === params.lang) ? params.lang as Language : 'en';
  const s = strings[lang];
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState(false);
  const [now, setNow] = useState('');
  useEffect(() => {
    let cancelled = false;
    setNow(new Date().toISOString());
    const timer = setInterval(() => setNow(new Date().toISOString()), 60_000);
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 12_000);
    fetchSnapshot(fetch, controller.signal).then(data => { if (!cancelled) setSnapshot(data); }).catch(() => { if (!cancelled) setError(true); }).finally(() => clearTimeout(deadline));
    return () => { cancelled = true; controller.abort(); clearTimeout(deadline); clearInterval(timer); };
  }, []);
  return <main className="min-h-screen">
    <Header lang={lang} onLanguageChange={next => router.push(`/${next}/movie-radar/`)} />
    <section className="pt-28 pb-16 px-4"><div className="max-w-3xl mx-auto">
      <h1 className="text-3xl sm:text-4xl font-bold mb-3">{s.title}</h1>
      <p className="text-gray-600 dark:text-gray-400 mb-6">{s.subtitle}</p>
      <RadarContent snapshot={snapshot} error={error} lang={lang} now={now} />
      <p className="mt-10 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{s.method}</p>
    </div></section>
    <Footer lang={lang} />
  </main>;
}
