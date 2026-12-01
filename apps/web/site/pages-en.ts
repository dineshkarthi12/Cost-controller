/** English pages of the public website. Every claim describes what the app does today. */
import { DEFAULT_ROLES, PLANS, TRIAL_DAYS } from '@toprock/shared';
import { card, crumbsLd, faq, faqLd, orgLd, softwareLd, type Page } from './layout';

const img = (name: string, alt: string, w: number, h: number, eager = false) =>
  `<img class="shot" src="/site/img/${name}.webp" alt="${alt}" width="${w}" height="${h}"${eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}>`;
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const ALTS = [{ lang: 'en' as const, path: '/' }, { lang: 'ta' as const, path: '/ta' }, { lang: 'hi' as const, path: '/hi' }];

const band = `<section class="band"><div class="wrap center"><h2>Try it on one of your projects</h2><p>${TRIAL_DAYS} days free with every feature. No card needed. Import your BOQ and invite your team in the first hour.</p><div class="cta" style="justify-content:center"><a class="btn btn-ghost" href="/signup">Start free trial</a><a class="btn btn-ghost" href="/pricing">See pricing</a></div></div></section>`;

const HOME_FAQ: Array<[string, string]> = [
  ['What is Cost Control?', 'A web app where a construction or interior fit-out company plans, approves and tracks the money on every project: BOQ and estimate, budget, purchases, site reports, subcontractor bills, client bills and the month-end close. Everyone works in the same place, so the figures are the same for the site, the office and management.'],
  ['Who is it for?', 'Contractors, builders and interior fit-out companies in India, and the people in them: managing directors and project directors, project managers, cost control and QS, estimators, site engineers and supervisors, storekeepers, procurement and accounts.'],
  ['Does it work on a phone at site?', 'Yes. Site engineers write the site diary and labour report, raise material requests, record measurements and take photos from their phone. It can be added to the home screen like an app, and photos taken with a weak signal upload later.'],
  ['Which languages does it support?', 'English, Tamil, Hindi and Arabic. Each person chooses their own language; documents and figures stay the same.'],
  ['Can we bring our existing BOQ and masters?', 'Yes. BOQ (including estimator-style workbooks with sections and item headings), bills of materials, cost codes, materials, suppliers and opening stock can be imported from Excel, with a preview before anything is saved. About 1,450 common construction materials with indicative rates come ready.'],
  ['How much does it cost?', `Starter is ${inr(2999)} a month and Growth ${inr(7999)} a month, before GST; paying yearly costs ten months. Every company starts with a ${TRIAL_DAYS}-day free trial. See <a href="/pricing">pricing</a>.`],
  ['Is our data kept separate from other companies?', 'Yes. Every company has its own workspace. Inside it, people see only their projects and the screens their role allows, every change is recorded in an audit trail that cannot be edited, and two-step sign-in is available.'],
  ['Does it connect to Tally or our accounting software?', 'Not directly today. Registers and reports export to Excel, CSV and PDF, which your accounts team can use.'],
];

export function homePage(site: string): Page {
  return {
    path: '/',
    file: 'index.html',
    lang: 'en',
    title: 'Construction Cost Control Software for India | Cost Control',
    description: `BOQ, budgets, purchases, site reports and RA bills in one app for contractors and builders. Works on phones, in English, Tamil and Hindi. ${TRIAL_DAYS}-day free trial.`,
    alternates: ALTS,
    priority: 1,
    jsonld: [softwareLd(site), orgLd(site), faqLd(HOME_FAQ)],
    body: `
<section class="hero"><div class="wrap">
  <div>
    <span class="eyebrow">Construction cost control</span>
    <h1>Every rupee of every project, planned, approved and tracked in one app</h1>
    <p class="lead">From the first enquiry to project closeout: BOQ and estimate, budget, purchases, site reports, subcontractor and client bills. Site, office and management see the same numbers, live.</p>
    <div class="cta"><a class="btn btn-primary" href="/signup">Start ${TRIAL_DAYS}-day free trial</a><a class="btn btn-ghost" href="/features">See how it works</a></div>
    <p class="note">No card needed · English, தமிழ், हिंदी · Works on phones</p>
  </div>
  <div>${img('dashboard', 'Project dashboard with budget, forecast final cost, progress, receivables and pending approvals', 1280, 800, true)}</div>
</div></section>

<section><div class="wrap">
  <h2 class="center">Why cost overruns are found too late</h2>
  <p class="sub center">Budgets live in one Excel file, purchase orders in another, site reports on WhatsApp and bills in accounts. By the time someone adds it all up, the money is already spent.</p>
  <div class="grid g3">
    ${card('chart', 'One cost record', 'Every approved PO, goods receipt, invoice, certified bill, expense and own-labour report posts to the same ledger. Budget, committed, spent and forecast final cost per cost code are always current.')}
    ${card('check', 'Nothing moves without approval', 'POs, bills, invoices, budget changes and variations go through the approvers and limits you set. Nobody approves their own request, and every action is recorded.')}
    ${card('phone', 'Built for site and office', 'Site staff report from their phone with photos. The office works on desktop. Management gets the dashboard and a daily summary on WhatsApp.')}
  </div>
</div></section>

<section class="alt"><div class="wrap">
  <h2 class="center">The whole project, in ten steps</h2>
  <p class="sub center">Each document is made from the one before it, so nothing is typed twice and nothing is paid without a request, an order and a receipt.</p>
  <div class="steps">
    <div class="step"><b>Enquiry</b><span>Tender register, due dates, documents</span></div>
    <div class="step"><b>Estimate</b><span>BOQ, rates, BOM, markups, approval</span></div>
    <div class="step"><b>Won</b><span>Project and budget from the estimate</span></div>
    <div class="step"><b>Plan & team</b><span>Schedule, roles, approval limits</span></div>
    <div class="step"><b>Site work</b><span>Site diary, labour, photos on phones</span></div>
    <div class="step"><b>Buy materials</b><span>MR → PR → RFQ → PO → GRN → invoice</span></div>
    <div class="step"><b>Subcontractors</b><span>Measurement book, RA bills, retention</span></div>
    <div class="step"><b>Bill the client</b><span>Client bills, variations, receipts</span></div>
    <div class="step"><b>Control</b><span>Dashboard, reports, month-end close</span></div>
    <div class="step"><b>Closeout</b><span>Final cost, retention, lessons</span></div>
  </div>
</div></section>

<section><div class="wrap split">
  <div>
    <span class="eyebrow">Estimation</span>
    <h2>From client BOQ to an approved, priced tender</h2>
    <ul class="ticks">
      <li>Import the client's BOQ from Excel, measure quantities with Nos × L × B × D take-off sheets</li>
      <li>Rate analysis, rate library and bill of materials with wastage</li>
      <li>Contingency, overhead and profit with cost per sqft and a comparison with past projects</li>
      <li>What-if on steel or labour rates; versions v1, v2… compared line by line</li>
      <li>Approval by the estimation head and director, then a priced client BOQ on your letterhead</li>
    </ul>
    <p><a href="/boq-estimation-software">BOQ and estimation software →</a></p>
  </div>
  <div>${img('estimate', 'Estimate summary with material, labour, equipment and subcontract split, markups and cost per square foot', 1280, 800)}</div>
</div></section>

<section class="alt"><div class="wrap split rev">
  <div>
    <span class="eyebrow">Purchases</span>
    <h2>Every purchase checked before it is approved</h2>
    <ul class="ticks">
      <li>Site raises a material request; the app checks it against the BOM quantity and rate</li>
      <li>Budget check on every purchase request: warn, or stop, when a cost code would go over</li>
      <li>Quotations side by side with the lowest marked; award turns into a draft PO</li>
      <li>PO approval by procurement manager, QS validation and management</li>
      <li>Goods receipt at the store, stock and issues, invoice three-way matched with PO and GRN</li>
    </ul>
    <p><a href="/construction-material-management-software">Material and purchase management →</a></p>
  </div>
  <div>${img('approval', 'Purchase order waiting for QS validation with BOM, rate and budget checks', 1280, 800)}</div>
</div></section>

<section><div class="wrap split">
  <div>
    <span class="eyebrow">At site</span>
    <h2>Daily reports from the phone, with photos as proof</h2>
    <ul class="ticks">
      <li>Today page: what each person must do today, approvals waiting first</li>
      <li>Site diary (DPR) with "same as yesterday", weather, stoppages and next-day plan</li>
      <li>Daily labour report: morning allocation, evening output, profit or loss against norms</li>
      <li>Measurements for contractor bills, verified by another person before billing</li>
      <li>Evening reminder when a report is missing</li>
    </ul>
    <p><a href="/site-diary-app">Site diary and labour app →</a></p>
  </div>
  <div style="max-width:360px;margin:0 auto">${img('phone', 'Today page on a phone listing approvals and site reports due', 420, 855)}</div>
</div></section>

<section class="alt"><div class="wrap">
  <h2 class="center">Everything a project team needs</h2>
  <p class="sub center">More than 50 modules, from tenders to closeout, with role-based access for every member of the team.</p>
  <div class="grid g4">
    ${card('calc', 'Tenders & estimates', 'Tender register, BOQ, take-off, rate analysis, BOM, estimate versions and approval.')}
    ${card('chart', 'Budget & forecast', 'Baseline budget, revisions and transfers, forecast final cost, cash flow.')}
    ${card('cart', 'Procurement', 'MR, PR, RFQ, PO, GRN, inspection, stock, issues and reconciliation.')}
    ${card('bill', 'Billing', 'Subcontractor RA bills with retention and TDS; client bills, variations, receipts.')}
    ${card('ruler', 'Measurements', 'Measurement book and JMR with verification and certification.')}
    ${card('users', 'Manpower', 'Daily labour report, attendance, manpower reports and payroll summary.')}
    ${card('shield', 'Quality & safety', 'Inspections with checklists, NCRs, incidents and toolbox talks.')}
    ${card('send', 'Reports & Daily Send', 'More than 50 reports for any period, and the day’s pack on WhatsApp.')}
  </div>
  <p class="center" style="margin-top:24px"><a class="btn btn-ghost" href="/features">All features</a></p>
</div></section>

<section><div class="wrap">
  <h2 class="center">Simple pricing in rupees</h2>
  <p class="sub center">Start free for ${TRIAL_DAYS} days. Then choose a plan for the number of people and live projects you have.</p>
  <div class="plans">
    ${PLANS.map((p) => `<div class="plan${p.code === 'GROWTH' ? ' best' : ''}"><h3>${p.name}${p.code === 'GROWTH' ? ' <span class="tag">Most teams</span>' : ''}</h3><p class="price">${p.monthly ? `${inr(p.monthly)}<small> / month</small>` : 'Let’s talk'}</p><p class="yr">${p.yearly ? `or ${inr(p.yearly)} a year · GST extra` : 'For larger companies'}</p><ul class="ticks"><li>${p.maxUsers ? `${p.maxUsers} users` : 'Users as agreed'}</li><li>${p.maxProjects ? `${p.maxProjects} live projects` : 'Projects as agreed'}</li><li>Every module and language</li></ul><a class="btn ${p.code === 'GROWTH' ? 'btn-primary' : 'btn-ghost'}" href="${p.selfServe ? '/signup' : '/pricing#enterprise'}">${p.selfServe ? 'Start free trial' : 'Contact us'}</a></div>`).join('')}
  </div>
</div></section>

<section class="alt"><div class="wrap article" style="margin:0 auto">
  <h2 class="center">Questions</h2>
  ${faq(HOME_FAQ)}
</div></section>
${band}`,
  };
}

const FEATURES: Array<{ id: string; title: string; intro: string; items: string[]; img?: [string, string] }> = [
  { id: 'estimation', title: 'Tenders and estimation', intro: 'Win work with estimates you can defend.', items: ['Tender register with due dates, reminders, documents and revisions (R0, R1…), win rate', 'BOQ import from Excel, including estimator workbooks with sections, item headings and a/b/c lines', 'Quantity take-off sheets (Nos × L × B × D, deductions) linked to BOQ items', 'Rate analysis per item and a company rate library', 'Bill of materials with wastage, linked to the material list and current rates', 'Contingency, overhead and profit; cost per sqft; comparison with past projects', 'What-if on material and labour rates; versions compared line by line', 'Estimate approval (estimation head → director) and a priced or blank client BOQ in Excel and PDF'], img: ['estimate', 'Estimate summary'] },
  { id: 'budget', title: 'Budget, forecast and cost control', intro: 'Know where every cost code stands, every day.', items: ['Budget built from the BOQ or BOM in one click, with expected margin', 'Baseline lock; revisions and transfers only through approval', 'Committed, accrued and actual cost per cost code from a single append-only ledger', 'Forecast final cost (EAC), cost to complete, earned value (CPI, SPI)', 'Alerts when a cost code goes over budget or the forecast crosses it', 'Cash flow planned against actual; month-end checklist, sign-off and period lock'], img: ['budget', 'Budget control by cost code'] },
  { id: 'procurement', title: 'Material and procurement', intro: 'Nothing bought without a request, nothing paid without a receipt.', items: ['Material requests from site checked against the BOM quantity and rate', 'Purchase requests with a budget check (warn or block)', 'RFQs to several suppliers with a side-by-side comparison and award', 'Purchase orders with a configurable approval chain and QS validation; PO PDF; amendments and short-close', 'Goods receipt with over-receipt control; the delivery challan can be read from a photo', 'Stores, stock ledger at weighted average cost, issues, returns, transfers, wastage and physical counts', 'Supplier invoices three-way matched with PO and GRN; duplicate invoices blocked', 'Supplier rating from delivery and rejection history'], img: ['approval', 'PO approval with checks'] },
  { id: 'site', title: 'Site operations on the phone', intro: 'Site staff report where the work happens.', items: ['Today page with each person’s work for the day', 'Site diary (DPR) with weather, stoppages, observations and next-day plan', 'Daily labour report: allocation, output against norms, profit or loss on labour', 'Manpower reports and attendance with audited corrections', 'Site photos with time and location, uploaded later when the signal is weak', 'Equipment logs, progress entries, schedule with critical path'], img: ['phone', 'Today on a phone'] },
  { id: 'billing', title: 'Subcontractor and client billing', intro: 'Bill and pay on measured, verified work.', items: ['Work orders with items, rates, retention, advance and tax', 'Measurement book and joint measurement records, verified by another person', 'RA bills from certified quantities with retention, advance recovery, GST and TDS', 'Certification workflow, payment vouchers, retention release', 'Client bills (IPC) at contract rates plus approved variations; client certification, receipts and ageing', 'Variations with cost and time impact; claims and extensions of time'], img: ['rabill', 'Subcontractor RA bill'] },
  { id: 'control', title: 'Approvals, reports and management', intro: 'Management sees the truth without asking.', items: ['One approvals inbox across projects; approve many at once where the rules allow', 'Approval steps by amount, approval limits, delegation during leave, escalation of late approvals', 'Dashboard with budget health, forecast, progress, receivables and payables', 'More than 50 reports for any period: daily, weekly or monthly, as on a date, in Excel, PDF or CSV', 'Daily Send: one PDF of the day’s documents on every project, shared on WhatsApp', 'Audit trail of every change that cannot be edited'], img: ['reports', 'Reports with a period bar'] },
  { id: 'platform', title: 'Your company, your way', intro: 'Set it up once; change it when you need to.', items: ['Your company name and logo on screens, PDFs, Excel files and emails', `${DEFAULT_ROLES.length} ready-made roles; permissions per role; different roles on different projects`, 'English, Tamil, Hindi and Arabic, chosen by each person', 'Two-step sign-in, account lock-out, sessions that expire', 'Bulk actions on ticked documents: approve, pay, one PDF, Excel, share, follow-up tasks, compare'] },
];

export function featuresPage(site: string): Page {
  return {
    path: '/features',
    file: 'features.html',
    lang: 'en',
    title: 'Features: BOQ, Purchases, Site Reports, RA Bills | Cost Control',
    description: 'Every feature of Cost Control: tenders and estimates, budgets, procurement and stores, site diary and labour, subcontractor and client billing, approvals and reports.',
    priority: 0.9,
    jsonld: [crumbsLd(site, [['Home', '/'], ['Features', '/features']])],
    body: `
<section class="hero"><div class="wrap" style="display:block">
  <p class="crumbs"><a href="/">Home</a> / Features</p>
  <h1>Features</h1>
  <p class="lead" style="max-width:760px">Everything a construction or interior fit-out company needs to control the cost of its projects, from the first enquiry to closeout.</p>
  <p>${FEATURES.map((f) => `<a href="#${f.id}">${f.title}</a>`).join(' · ')}</p>
</div></section>
${FEATURES.map((f, i) => `<section id="${f.id}"${i % 2 ? ' class="alt"' : ''}><div class="wrap ${f.img ? `split${i % 2 ? ' rev' : ''}` : ''}">
  <div><h2>${f.title}</h2><p class="lead" style="font-size:18px">${f.intro}</p><ul class="ticks">${f.items.map((x) => `<li>${x}</li>`).join('')}</ul></div>
  ${f.img ? `<div${f.img[0] === 'phone' ? ' style="max-width:360px;margin:0 auto"' : ''}>${img(f.img[0], f.img[1], f.img[0] === 'phone' ? 420 : 1280, f.img[0] === 'phone' ? 855 : 800)}</div>` : ''}
</div></section>`).join('\n')}
${band}`,
  };
}

const PRICE_FAQ: Array<[string, string]> = [
  ['How does the free trial work?', `Sign up with your company name and email. You get ${TRIAL_DAYS} days with every feature for up to 20 users and 10 live projects. No card is needed.`],
  ['What happens when the trial ends?', 'Your company becomes read-only: everything can still be seen and downloaded, but nothing new can be added until a plan is chosen. Nothing is deleted.'],
  ['Is GST included?', 'No. Prices are in Indian rupees before GST; 18 % GST is added on the invoice.'],
  ['What counts as a live project?', 'A project that is planning, active or on hold. Tenders being estimated and closed projects do not count.'],
  ['Can we change plans later?', 'Yes. Move to a bigger plan when your team or number of projects grows; a yearly plan costs ten months.'],
  ['How do we choose a plan?', 'From Plan & billing inside the app, or contact us for Enterprise.'],
];

export function pricingPage(site: string): Page {
  return {
    path: '/pricing',
    file: 'pricing.html',
    lang: 'en',
    title: `Pricing from ${inr(2999)}/month, ${TRIAL_DAYS}-day Free Trial | Cost Control`,
    description: `Starter ${inr(2999)} and Growth ${inr(7999)} a month before GST; yearly costs ten months. ${TRIAL_DAYS}-day free trial with every feature, no card needed.`,
    priority: 0.9,
    jsonld: [softwareLd(site), crumbsLd(site, [['Home', '/'], ['Pricing', '/pricing']]), faqLd(PRICE_FAQ)],
    body: `
<section class="hero"><div class="wrap" style="display:block">
  <p class="crumbs"><a href="/">Home</a> / Pricing</p>
  <h1>Pricing</h1>
  <p class="lead" style="max-width:760px">Every plan has every module and every language. Choose by the number of people and live projects. Start with a ${TRIAL_DAYS}-day free trial.</p>
</div></section>
<section style="padding-top:0"><div class="wrap">
  <div class="plans">
    ${PLANS.map((p) => `<div class="plan${p.code === 'GROWTH' ? ' best' : ''}"${p.code === 'ENTERPRISE' ? ' id="enterprise"' : ''}><h2 style="font-size:24px">${p.name}${p.code === 'GROWTH' ? ' <span class="tag">Most teams</span>' : ''}</h2><p class="price">${p.monthly ? `${inr(p.monthly)}<small> / month</small>` : 'Let’s talk'}</p><p class="yr">${p.yearly ? `or ${inr(p.yearly)} a year (10 months) · GST extra` : 'For larger companies and groups'}</p><ul class="ticks"><li>${p.maxUsers ? `Up to ${p.maxUsers} users` : 'Users as agreed'}</li><li>${p.maxProjects ? `Up to ${p.maxProjects} live projects` : 'Projects as agreed'}</li><li>All modules, phone app, 4 languages</li><li>Your logo on PDFs and Excel</li><li>Unlimited tenders and closed projects</li></ul><a class="btn ${p.code === 'GROWTH' ? 'btn-primary' : 'btn-ghost'}" href="${p.selfServe ? '/signup' : '/signup'}">${p.selfServe ? 'Start free trial' : 'Start a trial and ask us'}</a></div>`).join('')}
  </div>
  <table class="cmp" style="margin-top:32px">
    <thead><tr><th></th>${PLANS.map((p) => `<th>${p.name}</th>`).join('')}</tr></thead>
    <tbody>
      <tr><td>Price per month (before GST)</td>${PLANS.map((p) => `<td>${p.monthly ? inr(p.monthly) : 'Agreed'}</td>`).join('')}</tr>
      <tr><td>Price per year (before GST)</td>${PLANS.map((p) => `<td>${p.yearly ? inr(p.yearly) : 'Agreed'}</td>`).join('')}</tr>
      <tr><td>Users</td>${PLANS.map((p) => `<td>${p.maxUsers ?? 'As agreed'}</td>`).join('')}</tr>
      <tr><td>Live projects</td>${PLANS.map((p) => `<td>${p.maxProjects ?? 'As agreed'}</td>`).join('')}</tr>
      <tr><td>All modules and languages</td>${PLANS.map(() => '<td>✓</td>').join('')}</tr>
    </tbody>
  </table>
</div></section>
<section class="alt"><div class="wrap article" style="margin:0 auto"><h2 class="center">Pricing questions</h2>${faq(PRICE_FAQ)}</div></section>
${band}`,
  };
}

/** Pages written for what people search for ("construction cost control software", "BOQ software"…). */
interface Solution { path: string; file: string; title: string; description: string; h1: string; lead: string; sections: Array<[string, string]>; img: [string, string]; faq: Array<[string, string]> }
const SOL: Solution[] = [
  {
    path: '/construction-cost-control-software', file: 'construction-cost-control-software.html',
    title: 'Construction Cost Control Software | Budget vs Actual, EAC',
    description: 'Control project cost with a live budget, commitments, actual cost and forecast final cost per cost code. Approvals, alerts and month-end close for builders in India.',
    h1: 'Construction cost control software',
    lead: 'See budget, committed, spent and forecast final cost for every cost code of every project, updated the moment a PO is approved or a bill is certified.',
    img: ['budget', 'Budget control showing original and approved budget, cost incurred, commitments and forecast per cost code'],
    sections: [
      ['Why spreadsheets miss overruns', '<p>On most projects the budget sits in one workbook, purchase orders in another and certified bills with accounts. Cost is added up at month end, so an overrun on steel or labour is seen weeks after the money was committed. Cost Control records every commitment and cost as it happens, against the cost code it belongs to.</p>'],
      ['One ledger for commitment, accrual and actual', '<ul class="ticks"><li><b>Committed</b> when a purchase order or work order is approved</li><li><b>Accrued</b> when material is received and the invoice has not come yet</li><li><b>Actual</b> when an invoice is approved, a contractor bill is certified, or an expense or own-labour report is approved</li><li>Remaining budget = budget − (spent + committed). Forecast final cost = spent + committed + cost to come</li></ul><p>Payments change cash, not cost; issuing material from the store does not change cost either, because cost was counted when it was received. Entries are never edited: a correction is a reversal, so the history always adds up.</p>'],
      ['Control before the money is spent', '<ul class="ticks"><li>Budget check on every purchase request: warn, or stop, when a cost code would go over</li><li>Purchase match check against the bill of materials for quantity and rate</li><li>Approval steps and limits by amount; nobody approves their own request</li><li>Alerts when a cost code crosses its budget or its forecast does</li><li>Variations shown as exposure until approved, then a budget revision</li></ul>'],
      ['Reports management actually reads', '<p>A dashboard per project with budget health, forecast, progress, receivables and payables. Budget vs actual, cost-to-complete, earned value (CPI and SPI), cost value reconciliation and project profitability, for any period or as on any date, in Excel or PDF. Every evening the day’s documents go to management as one PDF on WhatsApp.</p>'],
      ['Month-end close that holds', '<p>A checklist per month with live counts (goods received but not invoiced, bills awaiting certification…), sign-off through approval, and a period lock so closed months cannot change. Reopening needs a reason and is recorded.</p>'],
    ],
    faq: [['What is EAC in construction?', 'Estimate at completion: the forecast final cost of the project or a cost code. In Cost Control it is cost incurred plus open commitments plus the cost still to come.'], ['Can the budget come from our estimate?', 'Yes. When a tender is won, the budget is built from the BOQ cost rates (or the bill of materials) with contingency and overhead, and the expected margin is shown before you lock it.']],
  },
  {
    path: '/boq-estimation-software', file: 'boq-estimation-software.html',
    title: 'BOQ & Estimation Software for Builders | Rate Analysis, BOM',
    description: 'Import BOQs from Excel, measure take-offs, build rate analysis and BOM, set markups, compare versions, approve and issue a priced client BOQ. Built for India.',
    h1: 'BOQ and estimation software',
    lead: 'Turn the client’s BOQ into an approved, priced tender, then into your project budget, without retyping a line.',
    img: ['estimate', 'Estimate summary with direct cost split, markups and cost per square foot'],
    sections: [
      ['Start from the client’s Excel', '<p>Import the BOQ as it comes, including estimator-style workbooks with sections, item headings and a/b/c sub-lines; the total is checked against the file. Every row is previewed before it is saved. Tender documents and their revisions (R0, R1…) stay with the tender.</p>'],
      ['Quantities, rates and materials', '<ul class="ticks"><li>Take-off sheets per BOQ item: location, drawing, Nos × L × B × D, deductions for openings</li><li>Rate analysis from material, labour and equipment, from a company rate library</li><li>Bill of materials with wastage, linked to the material list and its current rates</li><li>Material and labour summary for procurement</li></ul>'],
      ['Price it with confidence', '<ul class="ticks"><li>Contingency, overhead and profit with the total and cost per sqft</li><li>Comparison with past tenders and projects of the same type</li><li>What-if: steel +10 %, labour +5 %, without changing the estimate</li><li>Versions v1, v2… compared item by item</li></ul>'],
      ['Approve, submit, win, build', '<p>A saved version goes to the estimation head and the director for approval. The priced client BOQ is produced on your letterhead in Excel and PDF, with the amount in words. When the tender is won, the estimate becomes the project: contract BOQ, BOM and documents move across and the budget is built from the cost rates.</p>'],
    ],
    faq: [['Can we keep our own BOQ format?', 'Yes. The Excel view of the BOQ shows sections, item headings with their specification, sub-lines and totals as in your workbook, and exports back to Excel.'], ['Does it include material rates?', 'About 1,450 common construction materials come with indicative rates by trade. Your purchase orders update the latest rates as you buy.']],
  },
  {
    path: '/construction-material-management-software', file: 'construction-material-management-software.html',
    title: 'Construction Material & Purchase Management Software',
    description: 'Material requests, purchase requests with budget check, RFQ comparison, purchase orders, goods receipt, stock, issues and invoice three-way match for construction sites.',
    h1: 'Material and purchase management for construction',
    lead: 'From the site’s request to the supplier’s payment, every step made from the one before and checked against the BOM and the budget.',
    img: ['rfq', 'Quotation comparison of three suppliers with the lowest marked'],
    sections: [
      ['Request, check, approve', '<p>Site engineers raise material requests from their phone. Each line is checked against the bill of materials: is the material in it, is the quantity within the balance, is the rate within tolerance. Procurement turns approved requests into purchase requests with a budget check on the cost code.</p>'],
      ['Buy at the right price', '<ul class="ticks"><li>RFQs to several suppliers; quotations side by side with the lowest marked</li><li>Award to a draft purchase order with the justification recorded</li><li>PO approval: procurement manager, QS validation, management (configurable)</li><li>PO PDF on your letterhead; amendments and short-close through approval</li></ul>'],
      ['Receive, store, issue', '<ul class="ticks"><li>Goods receipt against the PO with accepted and rejected quantity; over-receipt control</li><li>Read the supplier’s delivery challan from a photo</li><li>Stores and stock at weighted average cost; issues, returns, transfers, wastage and damage</li><li>Physical counts and theoretical against actual consumption</li></ul>'],
      ['Pay only what was received', '<p>Supplier invoices are matched with the PO rate and the received quantity; differences show as exceptions for the approver, and duplicate invoice numbers are blocked. Approved invoices of a supplier can be paid together in one voucher.</p>'],
    ],
    faq: [['Can site staff raise requests without seeing prices?', 'Yes. Roles decide what each person sees: site engineers can raise material requests without access to procurement or prices.'], ['What is a three-way match?', 'Checking the invoice against the purchase order (rate) and the goods receipt (quantity) before it is approved.']],
  },
  {
    path: '/subcontractor-billing-software', file: 'subcontractor-billing-software.html',
    title: 'Subcontractor RA Bill Software | Measurement, Retention, TDS',
    description: 'Work orders, measurement book, verification, RA bills with retention, advance recovery, GST and TDS, certification and payment for subcontractors in India.',
    h1: 'Subcontractor RA billing software',
    lead: 'Pay contractors on measured, verified and certified work, with retention, advances, GST and TDS worked out for you.',
    img: ['rabill', 'Certified subcontractor RA bill showing work value, retention and amount still to pay'],
    sections: [
      ['Measure, then verify', '<p>Site engineers record work done in the measurement book or joint measurement record, with location, drawing and dimensions. A different person verifies the quantity on site; the one who recorded it cannot. Certified quantities are the only ones that can be billed.</p>'],
      ['RA bills worked out for you', '<ul class="ticks"><li>Current work value from certified quantities and approved variations</li><li>Retention per bill with a cap on the total, advance recovery, GST and TDS (194C)</li><li>Previous bills deducted automatically; one bill at a time per work order</li><li>Bill PDF for the contractor</li></ul>'],
      ['Certify, then pay', '<p>The bill goes through the certification steps you set (for example project manager, then cost control). Only a certified bill counts as cost. Finance records the payment from the bill, with the amount still due already filled in, and certified bills of one contractor can be paid together. Retention is released when it falls due.</p>'],
      ['Know what you owe', '<p>Contractor bill register, certified against invoiced against paid, retention held and released, TDS register by month and accounts payable ageing, for any period.</p>'],
    ],
    faq: [['What is an RA bill?', 'A running account bill: a part bill for work done so far, less what was billed before, retention and recoveries.'], ['Can the contractor see the bill?', 'You can download the bill as a PDF, or share a link to it on WhatsApp that opens without signing in for seven days.']],
  },
  {
    path: '/site-diary-app', file: 'site-diary-app.html',
    title: 'Construction Site Diary App (DPR) & Daily Labour Report',
    description: 'A site diary, daily labour report, material requests, measurements and photos from the phone, with reminders, approvals and a daily WhatsApp summary for management.',
    h1: 'Site diary and labour app for construction',
    lead: 'Site engineers report from the phone in a few minutes. Management sees every site by evening, without a phone call.',
    img: ['phone', 'Today page on a site engineer’s phone'],
    sections: [
      ['The day on one screen', '<p>The Today page lists what each person must do: approvals waiting, today’s site diary and labour report, measurements to verify, deliveries due. Tap a line to do it.</p>'],
      ['Site diary (DPR) in minutes', '<ul class="ticks"><li>"Same as yesterday" fills the repeating details</li><li>Weather, activities and quantities, stoppages, delays and observations</li><li>Next-day plan; photos from the camera linked to the report</li><li>Submitted to the project manager for review</li></ul>'],
      ['Labour, with profit or loss', '<p>In the morning, record which gangs work on what; in the evening, how much they finished. The app compares output with the norm for each kind of work and shows the labour profit or loss of the day. Upload the day’s Excel sheet or read a photo of the handwritten sheet instead of typing.</p>'],
      ['Nothing slips', '<p>A reminder goes out in the evening when a report is missing. Every evening the day’s documents of every project go to management as one PDF on WhatsApp. Photos taken with a weak signal upload when it returns.</p>'],
    ],
    faq: [['Do site staff need a laptop?', 'No. Everything site staff do works on a phone browser, and the app can be added to the home screen.'], ['Which languages can site staff use?', 'English, Tamil, Hindi or Arabic, chosen by each person.']],
  },
];

export function solutionPages(site: string): Page[] {
  return SOL.map((s) => ({
    path: s.path,
    file: s.file,
    lang: 'en',
    title: `${s.title}`,
    description: s.description,
    priority: 0.8,
    jsonld: [crumbsLd(site, [['Home', '/'], [s.h1, s.path]]), faqLd(s.faq)],
    body: `
<section class="hero"><div class="wrap">
  <div><p class="crumbs"><a href="/">Home</a> / ${s.h1}</p><h1>${s.h1}</h1><p class="lead">${s.lead}</p><div class="cta"><a class="btn btn-primary" href="/signup">Start ${TRIAL_DAYS}-day free trial</a><a class="btn btn-ghost" href="/pricing">Pricing</a></div></div>
  <div${s.img[0] === 'phone' ? ' style="max-width:360px;margin:0 auto"' : ''}>${img(s.img[0], s.img[1], s.img[0] === 'phone' ? 420 : 1280, s.img[0] === 'phone' ? 855 : 800, true)}</div>
</div></section>
<section><div class="wrap article">
${s.sections.map(([h, b]) => `<h2>${h}</h2>${b}`).join('\n')}
<h2>Questions</h2>
${faq(s.faq)}
<p style="margin-top:28px">Part of Cost Control: <a href="/features">see every feature</a>, or read about ${SOL.filter((x) => x.path !== s.path).map((x) => `<a href="${x.path}">${x.h1.toLowerCase()}</a>`).join(', ')}.</p>
</div></section>
${band}`,
  }));
}
