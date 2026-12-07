'use client';

import { usePathname } from 'next/navigation';

/** News-title aggregation is deliberately ad-free, including its exported HTML. */
export default function SiteAds() {
  const pathname = usePathname();
  if (!pathname || /^\/(en|ko|ja|de)\/movie-radar(\/|$)/.test(pathname)) return null;
  return <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1889477374800958" crossOrigin="anonymous" />;
}
