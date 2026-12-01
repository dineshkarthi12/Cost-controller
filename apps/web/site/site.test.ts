import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allPages, marketingPaths, siteUrl } from './build';
import { render } from './layout';

const SITE = 'https://example.test';
const pages = allPages(SITE);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('public website', () => {
  it('every page has a unique path, file, title and a description of a useful length', () => {
    for (const key of ['path', 'file', 'title'] as const) expect(new Set(pages.map((p) => p[key])).size).toBe(pages.length);
    for (const p of pages) {
      expect(p.title.length, p.path).toBeLessThanOrEqual(70);
      expect(p.description.length, p.path).toBeGreaterThan(70);
      expect(p.description.length, p.path).toBeLessThanOrEqual(170);
    }
  });

  it('each page renders one h1, a canonical link and valid JSON-LD', () => {
    for (const p of pages) {
      const html = render(p, { url: SITE, css: '/site/site.css', year: 2026 });
      expect(html.match(/<h1[ >]/g)?.length, p.path).toBe(1);
      expect(html).toContain(`<link rel="canonical" href="${SITE}${p.path === '/' ? '/' : p.path}">`);
      for (const m of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) expect(() => JSON.parse(m[1]), p.path).not.toThrow();
      for (const m of html.matchAll(/<img [^>]*>/g)) expect(m[0], p.path).toMatch(/alt="[^"]*".*width="\d+".*height="\d+"/);
    }
  });

  it('internal links point at pages that exist (or the app)', () => {
    const known = new Set([...pages.map((p) => p.path), '/login', '/signup']);
    for (const p of pages) {
      const html = render(p, { url: SITE, css: '/site/site.css', year: 2026 });
      for (const m of html.matchAll(/href="(\/[^"#?]*)/g)) {
        const href = m[1];
        if (/^\/(site|brand)\/|\.(png|svg|css)$/.test(href)) continue;
        expect(known.has(href), `${p.path} → ${href}`).toBe(true);
      }
    }
  });

  it('the hosts send every public path to its page', () => {
    const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
    const rule = vercel.rewrites.find((r: { destination: string }) => r.destination === '/site/:page.html');
    const nginx = readFileSync(join(root, 'apps/web/nginx.conf'), 'utf8');
    for (const path of marketingPaths(pages)) {
      expect(rule.source, path).toMatch(new RegExp(`[(|]${path}[|)]`));
      expect(nginx, path).toMatch(new RegExp(`[(|]${path}[|)]`));
    }
    // Signed-in people opening "/" get the app; everyone else the home page.
    const i = vercel.rewrites.findIndex((r: { source: string; has?: unknown }) => r.source === '/' && r.has);
    expect(vercel.rewrites[i].destination).toBe('/app.html');
    expect(vercel.rewrites[i + 1]).toEqual({ source: '/', destination: '/site/index.html' });
  });

  it('the public address comes from SITE_URL, then the Vercel production address', () => {
    expect(siteUrl({ SITE_URL: 'https://a.in/' })).toBe('https://a.in');
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'b.vercel.app', APP_BASE_URL: 'https://c.in' })).toBe('https://b.vercel.app');
    expect(siteUrl({ APP_BASE_URL: 'https://c.in' })).toBe('https://c.in');
  });
});
