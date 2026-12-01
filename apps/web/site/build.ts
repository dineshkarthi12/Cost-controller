/**
 * Builds the public website after `vite build`: static HTML pages (no JavaScript) in dist/site/,
 * sitemap.xml and robots.txt at the root, and dist/app.html (the signed-in app, never indexed).
 *
 *   SITE_URL   public address used in canonical links and the sitemap (default: the Vercel
 *              production address, then APP_BASE_URL).
 *
 * Run from apps/web:  npx tsx site/build.ts
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, type Page } from './layout';
import { featuresPage, homePage, pricingPage, solutionPages } from './pages-en';
import { localPages } from './pages-local';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const out = join(dist, 'site');

export function siteUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw =
    env.SITE_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    env.APP_BASE_URL ||
    'https://cost-controller-demo.vercel.app';
  return raw.replace(/\/+$/, '');
}

export function allPages(site: string): Page[] {
  return [homePage(site), featuresPage(site), pricingPage(site), ...solutionPages(site), ...localPages(site)];
}

/** Marketing paths without the leading slash, for the host's rewrites (vercel.json, nginx, preview server). */
export const marketingPaths = (pages: Page[]) => pages.filter((p) => p.path !== '/').map((p) => p.path.slice(1));

function main() {
  if (!existsSync(join(dist, 'index.html')) && !existsSync(join(dist, 'app.html'))) throw new Error('Run vite build first: dist/index.html is missing.');
  const site = siteUrl();
  const indexable = process.env.VERCEL_ENV ? process.env.VERCEL_ENV === 'production' : true;
  mkdirSync(join(out, 'img'), { recursive: true });

  // Stylesheet with a content hash in the query, so a changed file is fetched again.
  const css = readFileSync(join(here, 'site.css'));
  writeFileSync(join(out, 'site.css'), css);
  const cssHref = `/site/site.css?v=${createHash('sha256').update(css).digest('hex').slice(0, 10)}`;
  for (const f of readdirSync(join(here, 'img'))) copyFileSync(join(here, 'img', f), join(out, 'img', f));
  copyFileSync(join(here, 'og.jpg'), join(out, 'og.jpg'));

  const pages = allPages(site);
  const year = new Date().getFullYear();
  for (const p of pages) writeFileSync(join(out, p.file), render(p, { url: site, css: cssHref, year, supportEmail: process.env.SUPPORT_EMAIL || undefined }));

  const today = new Date().toISOString().slice(0, 10);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages
  .map((p) => {
    const alt = [
      ...(p.alternates ?? []).map((a) => `    <xhtml:link rel="alternate" hreflang="${a.lang}-IN" href="${site}${a.path === '/' ? '/' : a.path}"/>`),
      ...(p.alternates?.length ? [`    <xhtml:link rel="alternate" hreflang="x-default" href="${site}/"/>`] : []),
    ].join('\n');
    return `  <url>\n    <loc>${site}${p.path === '/' ? '/' : p.path}</loc>\n    <lastmod>${today}</lastmod>\n    <priority>${(p.priority ?? 0.5).toFixed(1)}</priority>${alt ? `\n${alt}` : ''}\n  </url>`;
  })
  .join('\n')}
</urlset>
`;
  writeFileSync(join(dist, 'sitemap.xml'), sitemap);
  writeFileSync(
    join(dist, 'robots.txt'),
    indexable
      ? `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${site}/sitemap.xml\n`
      : 'User-agent: *\nDisallow: /\n',
  );

  // The signed-in app (index.html has noindex). app.html is what the host serves for app pages:
  // Vercel removes index.html so "/" can be the public home page; index.html stays for nginx and preview.
  if (existsSync(join(dist, 'index.html'))) copyFileSync(join(dist, 'index.html'), join(dist, 'app.html'));
  writeFileSync(join(out, 'paths.json'), JSON.stringify(marketingPaths(pages)));

  console.log(`Public site: ${pages.length} pages for ${site}${indexable ? '' : ' (preview: not indexed)'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
