'use client';

import { usePathname } from 'next/navigation';

const RADAR = /^\/[^/]+\/movie-radar(\/|$)/;

// Percent-encoded paths can serve the radar HTML; decode first, and treat undecodable paths as radar (no ads).
function isRadar(pathname: string): boolean {
  try {
    return RADAR.test(decodeURIComponent(pathname));
  } catch {
    return true;
  }
}

/** News-title aggregation is deliberately ad-free, including its exported HTML. */
export default function SiteAds() {
  const pathname = usePathname();
  if (!pathname || isRadar(pathname)) return null;
  return <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1889477374800958" crossOrigin="anonymous" />;
}
