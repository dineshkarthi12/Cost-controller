# Test Plan

This plan states what is tested automatically, how to run it, what the latest run produced, and what is **not** tested. Results below are from the final run on 2026-10-30 in the development container (Node 22, PostgreSQL 16, Chromium 1243). Nothing here is a claim of certification or of independent security testing.

## 1. How to run

```bash
npm test                 # shared + API + web suites, in sequence
npm run test -w @toprock/shared
npm run test -w @toprock/api      # needs PostgreSQL; uses TEST_DATABASE_URL (*_test) — migrated and truncated each run
npm run test -w @toprock/web
npm run e2e              # Playwright; starts its own API (:4100) and web (:5174) on a freshly seeded *_e2e database
npm run typecheck
```

The API integration tests only accept a test database whose name ends in `_test`, and the e2e setup only accepts one ending in `_e2e`. Neither touches the development or demo database.

## 2. Test layers

| Layer | Tool | Location | Scope |
|---|---|---|---|
| Calculation unit tests | Vitest | `packages/shared/test` | Critical path (CPM), inspection checklist rules, decimal money, cost position, EAC/ETC, roll-ups, budget availability, RA bills, EVM, measurement formulae and variance, pricing, three-way match, GRN validation, weighted-average stock, labour cost, numbering tokens, resource schemas, role catalogue |
| API integration | Vitest + Supertest against real PostgreSQL | `apps/api/test` | Business flows through HTTP, with assertions on ledger totals, statuses, permissions and audit rows |
| Web components | Vitest + React Testing Library (jsdom) | `apps/web/test` | Dialog, table and badge behaviour, login flow with mocked API, pure UI logic |
| End-to-end | Playwright (Chromium) | `e2e/` | Real browser against the real API and database, desktop and mobile viewports |
| Route smoke test (manual script, not in CI) | Playwright | dev only | All 75 list, tab and admin routes plus 48 record detail and new-record pages loaded as an administrator with zero console errors and zero failed API calls |

## 3. Coverage by requirement

| Requirement | Automated evidence |
|---|---|
| Authentication | Unauthenticated → 401. Wrong password → 401 with a generic message. CSRF header required. HttpOnly + SameSite cookie. No password hash in responses. Lockout after 5 failures. Logout revokes the session server-side. Deactivation revokes live sessions. (`auth.test.ts`) |
| Role-based access (backend) | Non-members cannot read project data. A site engineer can raise MRs but not budgets, PRs or POs. The auditor is read-only. Admin endpoints are refused for non-admins. (`access.test.ts`) |
| Role-based access (frontend) | A site engineer sees permission denied on `/admin/users` and no admin actions, and the API independently returns 403 (`journey.spec.ts`) |
| Data separation | Cross-organisation project reads → 404. Referencing another project's cost code or another organisation's supplier → 422. (`access.test.ts`) |
| Workflow and separation of duties | The submitter cannot approve at any step, and their own items are hidden from their inbox. Return → correct → resubmit keeps both requests and the audit trail. A rejection posts no cost. Amount-banded steps. The approval limit is enforced at the final step, and raising the limit then allows approval. Approved records cannot be edited. (`workflow.test.ts`, `journey.spec.ts`) |
| Document numbering | 12 concurrent creations give 12 unique, consecutive numbers (`workflow.test.ts`) |
| Cost ledger, no double counting | PO → commitment (net of tax). GRN → accrual and commitment relief. Invoice → accrual reversal and actual. Invoice before goods → actual once, and the later GRN posts nothing. Stock issue posts no cost. Subcontract → commitment. Certified RA bill → actual and commitment relief. Budget position = BAC − incurred − commitments, and EAC = incurred + ETC. (`procurement.test.ts`, `billing.test.ts`) |
| Ledger immutability | Database triggers reject UPDATE/DELETE on the cost ledger, stock ledger and audit trail (`procurement.test.ts`) |
| Contract clauses | Validated interpretations survive unrelated contract edits and are cleared when the interpretation changes (`workflow.test.ts`) |
| Three-way match and duplicates | Price above tolerance → `EXCEPTION`. Over-receipt GRN refused. Duplicate supplier invoice number refused. (`procurement.test.ts`) |
| Stock | Receipt increases balance. An issue beyond the balance is refused and rolled back. Issues are valued at weighted average cost. (`procurement.test.ts`) |
| Measurement and billing | The recorder cannot verify their own measurement. Variance is recorded. Certification goes through the workflow. Progress alone is never billable. RA bill amounts are computed on the server (work value, retention, tax, net). The same quantity cannot be billed twice. (`billing.test.ts`) |
| Period close | Cannot close with pending checklist items. A waiver needs a note. Reviewer sign-off closes the period. A posting into the closed period is refused and rolled back. Only `period.reopen` holders can reopen, and only with a reason (≥ 10 characters), which is audited. (`periods.test.ts`) |
| Imports | Preview validates every row (number format, duplicates in file, unknown references) without writing. Commit is refused while errors exist unless the user skips them. A job cannot be committed twice. Error CSV neutralises formulas. Import permission required. Estimator-style BOQ workbooks (Summary sheet first, sections, item headings, a/b lines, section totals, note column) are flattened with codes like 2.01.a, headings kept as specification, and the total checked against the file's section totals; the real LOF Mega Mall BOQ imported 214 items totalling ₹1,55,94,970.30, matching the file (checked by hand). (`imports.test.ts`) |
| Reports and exports | CSV, PDF and XLSX exports download from the UI with correctly named, non-empty files (`journey.spec.ts`) |
| Responsive and mobile | Bottom navigation and capture entry are present, with no horizontal overflow on the dashboard, evidence, MR list or manpower pages at Pixel 7 size (`mobile.spec.ts`) |
| Forms | Successful save navigates without a false "unsaved changes" prompt. Required-reason dialogs block empty reasons. (`journey.spec.ts`, `components.test.tsx`) |
| Email | Real SMTP delivery to a local test server: admin test email, invitation with one-time link, approval-pending alert to the approver, password reset (unknown accounts get the same response and no email), nothing sent when the transaction rolls back, invite link shown when email is not set up (`email.test.ts`) |
| Estimator role | Estimator holds tender / BOQ manage, cost code and material view and no project, budget, expense, manpower, procurement, stock, measurement, payable, client bill or report view; as a member of a live project gets 403 on the project register and detail, dashboard, budget, forecast, expenses, manpower, POs, measurements, invoices and reports, and an empty portfolio; reaches tenders, rate library, current rates, BOQ, take-off, rate analysis, estimate, cost codes, materials and the work report; creates tenders and BOQ items; masters read-only; global search hides POs, projects and parties; budget from BOQ refused (`estimator.test.ts`) |
| Won tender → project & budget from BOQ | Only a won tender and only project managers / directors convert; preview of contract value (submitted version, negotiated discount), budget and margin; contract rates on the BOQ with cost rates kept, inactive item added after submission, PM added, estimator notified; budget per cost code with contingency, overhead on the overhead code and an unallocated code; links refused after conversion; no second conversion; budget rebuilt in one click and refused after baselining; cost from rate analysis or a tender's BOQ rate (`handover.test.ts`) |
| Estimate approval & client BOQ | Tender with a BOQ refused before approval; version refused for approval when nobody holds the first approver role; estimation head then project director, the estimator cannot approve their own, approval history, estimator notified; one version pending at a time; return needs a comment and sends the version back; tender submitted at the approved version without an extra version; rule can be switched off (and a partial settings update keeps other settings); priced Excel with letterhead, section subtotals, markups spread over the rates, grand total and amount in words; blank BOQ; PDF; current estimate marked as draft (`submission.test.ts`) |
| Estimate | Direct cost split by component (analysis scaled to the BOQ rate, cost-code category otherwise, unclassified items flagged), default markups on a tender, totals and cost per sqft; markups only by BOQ managers and within 0–99.99 %, tender type / area kept in step; non-members cannot open a tender estimate; what-if per material and per component with other profit, out-of-range change refused, nothing saved; versions saved and compared (changed qty, added item, totals) incl. against the current estimate; past-project comparison of same-type tenders and projects with average and this vs average; live project markups default to zero; tender submission defaults to the estimate total and saves a version (`estimate.test.ts`, shared `estimate.test.ts`) |
| Rate analysis & rate library | Library rate with automatic material and labour-norm lines, manual lines and wastage priced correctly; site staff cannot add; automatic line without material / norm, or a material without any rate, refused; duplicate code refused; current rates (standard, PO); applying a library rate to a tender BOQ item with the unit rate linked, linked unit rate not typed over; item edits do not change the library; stale save refused; live project cannot link or refresh and keeps its rate; a new standard rate, an approved PO and new labour day rates re-price the library and the linked tender BOQ but not the live project, and are logged; out-of-date lines flagged and refreshed; saving an item analysis to the library (`rates.test.ts`, shared `rateAnalysis.test.ts`) |
| Quantity take-off | Nos × L × B × D lines and deductions total into the BOQ item (takeoff, estimated qty); blank grid rows ignored; a line without dimensions, a negative dimension or deductions larger than the gross are refused and nothing is half-saved; editing keeps line numbers and removes left-out lines; stale saves refused; linked items take the contract qty and refuse manual contract-qty edits, unlinking frees it; single take-off records and their deletion update the total; natural item order and summary; a live project cannot link (contract qty stays, estimated qty follows); site engineers view only; Excel measurement sheet and abstract (`takeoff.test.ts`, shared `takeoff.test.ts`) |
| Tender register | Site staff cannot see it, QS can view only, a client is required; registering creates the TND number and a TENDER-status estimate workspace with standard cost codes the estimator can build a BOQ in; the workspace status cannot be changed from the project screen and it stays out of the portfolio; list ordered by due date with due-soon / overdue flags, filters and summary; document revisions R0, R1 per document number, duplicate revision refused, old revisions kept, removal restores the previous one, non-document files refused; reminders to the estimator and registrar from 3 days before (once a day), overdue alert, none once submitted; submit defaults to the BOQ value; lost / cancelled need a reason; decided tenders are read-only until reopened; win rate (`tenders.test.ts`) |
| Daily work report | Site staff are refused; a draft may be incomplete but submitting needs hours on every line and at most 24 h; submit notifies reviewers, not the author; the next day starts from the previous plan and lists the day’s app activity; reviewers see the whole team incl. who has not reported and plan completion; managers see and review their direct reports; nobody reviews their own; a reviewed report is locked; summary by person / type / project and Excel export (`workreports.test.ts`) |
| Bill of materials (BOM) | The estimator's BOM workbook layout (summary and norms sheets skipped; sections, item headings incl. codes like 10.01b, BOQ reference and Taking Qty, header, Material / Man Power groups, wastage, totals and package subtotals skipped) is previewed without saving; import links BOQ items by reference; an existing BOM is replaced only when confirmed; the same material is added up across items; a rate gives the amount on the quantity with wastage; read-only roles cannot import or price; Excel export (`bom.test.ts`). The real PUKO Vadapalani BOM imported 95 items and 760 lines (608 material, 152 man power), the same counts as the file (checked by hand) |
| Daily labour report | Productivity rules reproduce TOPROCK's workbook results (Kadara day: ₹27,100 labour, 120.55 % output, ₹2,917.50 profit; Ponram day: 34.06 %, ₹6,066.67 loss). One report per project per day, no future dates, norms checked by unit, day rates kept per report, read-only and non-member access refused, deletion needs an audited reason. The Excel export has the workbook's layout and live formulas; recalculating it in LibreOffice gave the same 260 cell values as the app (checked by hand, not in CI). Excel upload: the TOPROCK workbook layout (header row, merged date banners, quantity/unit/norm code in columns O–Q) and the upload template are read, norm codes matched, unknown codes and unusable files explained, nothing saved; the real 29 Oct workbook filled the Ponram report to the same totals (checked by hand in the browser). The real weekly workbook (26–31 Oct, 3 sites, 16 site-days incl. half days and two-measurement gangs) and the 31 Oct daily workbook were imported and every site-day's labour cost, output % and profit/loss matched the workbooks' own Summary sheets; exporting the imported week and recalculating it in LibreOffice gave the same 2,360 cell values (checked by hand, not in CI). Photo reading: clear message when no API key, draft returned without saving, known worker names sent with the photo, refusals and bad output handled, photos only (`productivity.test.ts`, `labour.test.ts`). Real handwriting reading by the Claude API was **not** tested (no API key available) |
| Client billing and receivables | The client bill is computed on the server from certified quantities (work value, 5 % retention on this bill's work value, 18 % tax, net). One open bill at a time. Client certification only after internal approval and never above the claim. AR aging buckets by days past due, with retention receivable. Receipts move the bill to partly paid and then paid; over-allocation, OUT payments against client bills and self-approval are refused. Client billing posts nothing to the cost ledger (`commercial.test.ts`) |
| Variations → budget | A submitted variation shows as exposure, not budget. Approval sets the approved value and drafts a budget revision for the cost impact; BAC changes only when that revision is approved. The approved value is billed to the client on the next bill (`commercial.test.ts`) |
| PO amendment and short-close | Amendments cannot remove lines, only one can be in progress, and nothing posts until approval. Approval changes the commitment by the change in open value (70 → 120 bags open = +₹20,000). Short-close needs procurement approval rights and a reason, releases the remaining commitment, keeps the accrual for goods received, and blocks later amendments (`commercial.test.ts`) |
| Payments | Unapproved invoices cannot be paid. Partial then full payment sets partly paid and paid. Over-allocation and allocation to another supplier's invoice are refused. Payments do not change the cost ledger (`commercial.test.ts`) |
| Schedule | CPM unit tests: FS/SS/FF/SF with lag, float, critical path, progress from the data date, loop detection. API: dependencies refuse loops, duplicates, self-links and other projects; read-only roles cannot edit; forecast dates, float and slip after a delay. Import: MS Project XML and Primavera XER fixtures parsed (summary/WBS rows skipped, link types and lags converted), preview writes nothing, commit creates and updates by code, a loop in the file is refused (`schedule.test.ts`, `schedule-import.test.ts`) |
| Quality checklists (ITP) | Templates are organisation-wide and read-only roles cannot create them. A template is applied to an inspection; inactive and other organisations' templates are refused. Later checks wait for an unreleased hold point, and a site engineer cannot release one (quality approver only). A failed check needs remarks, fails the inspection, and the result cannot be overridden to PASS. Closing with open checks is refused. One NCR per failed check, pre-filled from the check. A template in use cannot be deleted (`quality.test.ts`, `checklist.test.ts`) |
| Scheduled jobs | The cron endpoint runs only with the exact `CRON_SECRET` bearer token, and wrong or missing tokens get 404 (`auth.test.ts`) |
| Vercel packaging | Checked by hand, not in CI: the build script ran under `VERCEL=1` against a fresh database, the function bundle was traced with `@vercel/nft`, and the handler was exercised in production mode (`docs/DEPLOY_VERCEL.md`). No real Vercel deployment was made. |
| Containers | The API and web images were built and run with Docker. Migrations were applied, health was OK, admin login went through nginx, SPA deep links were served, and security headers were present. This was checked by hand, not in an automated suite. |

## 4. Latest results

| Suite | Result |
|---|---|
| `@toprock/shared` unit | **56 / 56 passed** (7 files) |
| `@toprock/api` integration | **178 / 178 passed** (22 files), run at 04:36 UTC |
| `@toprock/web` components | **11 / 11 passed** (3 files) |
| Playwright e2e | **5 / 5 passed** (4 desktop journeys, 1 mobile) |
| Typecheck (shared, api, web with `noUnusedLocals`) | **passing** |
| Production build (`vite build`, `tsup`) | **passing** |

Defects found by these tests and fixed during this phase:
1. Cost was double-counted when an invoice was approved before the goods receipt.
2. Site engineers could create purchase orders; MR rights are now a separate `requisition` permission.
3. Approval inboxes listed the user's own submissions.
4. A false "unsaved changes" dialog appeared after saving.
5. nginx dropped the security headers on SPA routes.
6. An empty `SEED_PASSWORD` produced blank demo passwords.

## 5. Not tested (known gaps)

These have **not** been verified by an automated test:

- **MFA (TOTP)** enrol, verify and disable flows, and completing a password reset or invitation acceptance (the emails themselves are tested).
- **Retention release** payments, credit/debit notes, client bill disputes, claims, RFQ comparison and award, equipment log costing and MPR own-labour costing. All of these run during the demo seed through the real API, but no assertions check their numbers.
- **Photo reading of labour sheets** with a real Claude API key, and its accuracy on handwriting.
- **Offline mode**: draft persistence and the IndexedDB photo queue are untested in automation.
- **File uploads**: magic-byte rejection, size limits and evidence geotag handling have no dedicated tests.
- **Escalation and recurring-task jobs** (time-based) are untested.
- **Load, performance and concurrency** beyond the numbering test are untested. There is no soak testing.
- **Security**: no penetration test, dependency audit sign-off or OWASP ASVS assessment has been performed. The controls listed in section 3 are functional tests of intended behaviour, not a security certification.
- **Accessibility**: labels, roles and keyboard use are applied throughout and used by the e2e locators, but there has been no axe or screen-reader audit.
- **Browsers**: only Chromium has been tested; Safari and Firefox have not.
- **Integrations**: none is implemented, so there is nothing to test end to end. The "Test" button always reports "not implemented".

## 6. Recommended next tests

1. Retention release, credit notes and RFQ award, asserting amounts.
2. File upload rejection (spoofed extension, oversize) and evidence access across projects.
3. MFA enrolment, then a login challenge.
4. Axe accessibility scan on the top 20 pages.
5. A k6 load test on dashboard, budget and ledger endpoints with a realistic data volume.
