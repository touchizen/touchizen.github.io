import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Header from '@/components/Header';
import { languages, translations } from '../i18n';
// Open the mobile menu during server rendering to inspect both sets of links.
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: () => [true, () => {}] }));
vi.mock('@/components/ThemeToggle', () => ({ default: () => null }));
vi.mock('@/components/LanguageToggle', () => ({ default: () => null }));

describe('radar navigation', () => {
  it.each(languages)('links desktop and mobile menus in $code', ({ code }) => {
    const html = renderToStaticMarkup(createElement(Header, { lang: code, onLanguageChange() {} }));
    expect(html.match(new RegExp(`href="/${code}/movie-radar/"`, 'g'))).toHaveLength(2);
    expect(html).toContain(translations[code].nav_movie_radar);
  });
  it('uses the requested Korean label', () => expect(translations.ko.nav_movie_radar).toBe('기대작 레이더'));
});
