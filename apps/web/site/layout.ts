/** HTML shell of the public website: head (SEO tags, JSON-LD), header, footer. */
import { PLANS, TRIAL_DAYS } from '@toprock/shared';

export type Lang = 'en' | 'ta' | 'hi';
export interface Page {
  /** Public path, e.g. "/pricing" ("/" for home). */
  path: string;
  /** File written under dist/site/ (served at `path` by the host's rewrites). */
  file: string;
  lang: Lang;
  title: string;
  description: string;
  body: string;
  jsonld?: object[];
  /** Same page in other languages (hreflang). */
  alternates?: Array<{ lang: Lang; path: string }>;
  /** Sitemap priority. */
  priority?: number;
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const UI: Record<Lang, { features: string; pricing: string; signIn: string; trial: string; solutions: string; product: string; languages: string; rights: string; skip: string; home: string }> = {
  en: { features: 'Features', pricing: 'Pricing', signIn: 'Sign in', trial: 'Start free trial', solutions: 'Solutions', product: 'Product', languages: 'Languages', rights: 'Construction cost control software for India.', skip: 'Skip to content', home: 'Home' },
  ta: { features: 'வசதிகள்', pricing: 'விலை', signIn: 'உள்நுழை', trial: 'இலவசமாகத் தொடங்கு', solutions: 'தீர்வுகள்', product: 'தயாரிப்பு', languages: 'மொழிகள்', rights: 'இந்தியக் கட்டுமான நிறுவனங்களுக்கான செலவுக் கட்டுப்பாட்டு மென்பொருள்.', skip: 'உள்ளடக்கத்துக்குச் செல்', home: 'முகப்பு' },
  hi: { features: 'सुविधाएँ', pricing: 'कीमत', signIn: 'साइन इन', trial: 'मुफ़्त ट्रायल शुरू करें', solutions: 'समाधान', product: 'प्रोडक्ट', languages: 'भाषाएँ', rights: 'भारत की निर्माण कंपनियों के लिए लागत नियंत्रण सॉफ़्टवेयर।', skip: 'सामग्री पर जाएँ', home: 'होम' },
};

export const SOLUTIONS = [
  { path: '/construction-cost-control-software', name: 'Construction cost control' },
  { path: '/boq-estimation-software', name: 'BOQ & estimation' },
  { path: '/construction-material-management-software', name: 'Material & purchase management' },
  { path: '/subcontractor-billing-software', name: 'Subcontractor RA billing' },
  { path: '/site-diary-app', name: 'Site diary & labour app' },
];

const OG_LOCALE: Record<Lang, string> = { en: 'en_IN', ta: 'ta_IN', hi: 'hi_IN' };

export function render(page: Page, site: { url: string; css: string; year: number; supportEmail?: string }) {
  const t = UI[page.lang];
  const url = site.url + (page.path === '/' ? '/' : page.path);
  const home = page.lang === 'en' ? '/' : `/${page.lang}`;
  const alts = page.alternates ?? [];
  const hreflang = alts.length
    ? [...alts.map((a) => `<link rel="alternate" hreflang="${a.lang === 'en' ? 'en-IN' : `${a.lang}-IN`}" href="${site.url}${a.path === '/' ? '/' : a.path}">`), `<link rel="alternate" hreflang="x-default" href="${site.url}/">`].join('\n    ')
    : '';
  const ld = (page.jsonld ?? []).map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n    ');
  return `<!doctype html>
<html lang="${page.lang === 'en' ? 'en-IN' : `${page.lang}-IN`}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(page.title)}</title>
    <meta name="description" content="${esc(page.description)}">
    <meta name="robots" content="index, follow, max-image-preview:large">
    <link rel="canonical" href="${url}">
    ${hreflang}
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="Cost Control">
    <meta property="og:title" content="${esc(page.title)}">
    <meta property="og:description" content="${esc(page.description)}">
    <meta property="og:url" content="${url}">
    <meta property="og:image" content="${site.url}/site/og.jpg">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:locale" content="${OG_LOCALE[page.lang]}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${esc(page.title)}">
    <meta name="twitter:description" content="${esc(page.description)}">
    <meta name="twitter:image" content="${site.url}/site/og.jpg">
    <meta name="theme-color" content="#0f2a5f">
    <link rel="icon" type="image/png" href="/favicon.png">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">
    <link rel="stylesheet" href="${site.css}">
    ${ld}
  </head>
  <body>
    <a class="skip" href="#main">${t.skip}</a>
    <header class="top">
      <div class="wrap">
        <a class="logo" href="${home}"><img src="/brand/mark.svg" alt="" width="32" height="32">Cost Control</a>
        <nav class="nav" aria-label="Main">
          <a class="hide-sm" href="/features">${t.features}</a>
          <a class="hide-sm" href="/pricing">${t.pricing}</a>
          ${page.lang === 'en' ? '<a class="lang hide-sm" href="/ta" hreflang="ta">தமிழ்</a><a class="lang hide-sm" href="/hi" hreflang="hi">हिंदी</a>' : '<a class="lang hide-sm" href="/" hreflang="en">English</a>'}
          <a href="/login">${t.signIn}</a>
          <a class="btn btn-primary" href="/signup">${t.trial}</a>
        </nav>
      </div>
    </header>
    <main id="main">
${page.body}
    </main>
    <footer>
      <div class="wrap">
        <div class="cols">
          <div>
            <a class="logo" href="${home}" style="color:#fff"><img src="/brand/mark.svg" alt="" width="32" height="32">Cost Control</a>
            <p>${t.rights}</p>
            ${site.supportEmail ? `<p><a href="mailto:${esc(site.supportEmail)}">${esc(site.supportEmail)}</a></p>` : ''}
          </div>
          <div>
            <h4>${t.product}</h4>
            <ul>
              <li><a href="/features">${t.features}</a></li>
              <li><a href="/pricing">${t.pricing}</a></li>
              <li><a href="/signup">${t.trial}</a></li>
              <li><a href="/login">${t.signIn}</a></li>
            </ul>
          </div>
          <div>
            <h4>${t.solutions}</h4>
            <ul>
              ${SOLUTIONS.map((s) => `<li><a href="${s.path}">${s.name}</a></li>`).join('\n              ')}
            </ul>
          </div>
          <div>
            <h4>${t.languages}</h4>
            <ul>
              <li><a href="/" hreflang="en">English</a></li>
              <li><a href="/ta" hreflang="ta">தமிழ் (Tamil)</a></li>
              <li><a href="/hi" hreflang="hi">हिंदी (Hindi)</a></li>
            </ul>
          </div>
        </div>
        <p class="legal">© ${site.year} Cost Control · ${TRIAL_DAYS}-day free trial · Prices in Indian rupees, GST extra.</p>
      </div>
    </footer>
  </body>
</html>
`;
}

/* ───────── shared pieces of content ───────── */

export const ICON: Record<string, string> = {
  calc: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8"/></svg>',
  cart: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>',
  bill: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 2v20l3-2 3 2 3-2 3 2 3-2 1 1V2l-1 1-3-2-3 2-3-2-3 2-3-2z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  chart: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
  shield: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  globe: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg>',
  ruler: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 7L7 21l-4-4L17 3z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg>',
  box: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
  users: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/></svg>',
};

export const card = (icon: string, title: string, text: string) => `<div class="card"><div class="icon">${ICON[icon] ?? ''}</div><h3>${title}</h3><p>${text}</p></div>`;
export const faq = (items: Array<[string, string]>) => items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n');
export const faqLd = (items: Array<[string, string]>) => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '') } })) });
export const crumbsLd = (site: string, items: Array<[string, string]>) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: site + path })) });

/** The product, its price range and where it runs (Google "software app" result). */
export function softwareLd(site: string) {
  const paid = PLANS.filter((p) => p.monthly !== null);
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Cost Control',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Construction cost control',
    operatingSystem: 'Web, Android, iOS (browser)',
    url: `${site}/`,
    image: `${site}/site/og.jpg`,
    description: 'Construction cost control software for contractors, builders and interior fit-out companies in India: BOQ and estimates, purchases, site reports, subcontractor and client bills, budgets and approvals in one app.',
    inLanguage: ['en-IN', 'ta-IN', 'hi-IN', 'ar'],
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: Math.min(...paid.map((p) => p.monthly!)),
      highPrice: Math.max(...paid.map((p) => p.monthly!)),
      offerCount: paid.length,
      offers: paid.map((p) => ({ '@type': 'Offer', name: p.name, price: p.monthly, priceCurrency: 'INR', url: `${site}/pricing`, description: `${p.maxUsers} users, ${p.maxProjects} live projects, per month before GST` })),
    },
  };
}
export const orgLd = (site: string) => ({ '@context': 'https://schema.org', '@type': 'Organization', name: 'Cost Control', url: `${site}/`, logo: `${site}/icon-512.png` });
