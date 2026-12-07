import type { Metadata } from 'next';

// A private-use candidate list, not original editorial content for search or ads.
export const metadata: Metadata = {
  title: 'Movie Radar | Touchizen',
  alternates: {},
  robots: { index: false, follow: false },
};
export default function MovieRadarLayout({ children }: { children: React.ReactNode }) {
  return children;
}
