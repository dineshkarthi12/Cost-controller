# Implementation Status

As of 2026-10-30. Status words have fixed meanings:

| Status | Meaning |
|---|---|
| **Working** | Backend rules, UI, permissions and audit in place, and exercised end to end (demo seed through the real API, or browser) |
| **Working · tested** | As above, plus automated tests that assert its behaviour (see `TEST_PLAN.md`) |
| **Partial** | Usable, but a listed part of the specification is missing |
| **Interface only** | Configuration screens and adapters exist, but nothing connects to an external system |
| **Not started** | Not implemented |

All 51 modules open a real page backed by the API. No screen is a static mock-up.

Many registers use the shared **resource framework**: field metadata in `packages/shared/src/resources` drives server-side Zod validation, scoping, numbering, workflow and audit, as well as the web list, form and detail pages. The framework gives each register filters, search, sorting, pagination, CSV export, comments, attachments, evidence links, approval timeline and history. Modules with specialised behaviour add their own pages or detail-page extensions.

## Modules

| # | Module | Status | What exists | Gaps |
|---|---|---|---|---|
| 1 | Dashboard | Working | Cost KPIs from the ledger (BAC, incurred, committed, remaining, EAC, CV, CPI/SPI), progress by WBS, cost trend, distribution, alerts, operations widgets, approvals, date filter | Portfolio view is basic |
| 2 | Projects | Working | Create/edit with optional standard template (WBS, cost codes, main store), members, project roles, project-level approval limits, status, demo flag | — |
| 3 | Approvals & Workflow | Working · tested | Inbox, history, approve/return/reject/withdraw, delegation, SLA/overdue, escalation job, SoD, final-step approval limit | Escalation job not covered by tests |
| 4 | Tasks & Issues | Working | My tasks, Kanban (drag and drop), list, calendar, contributors, dependencies, handover, recurring tasks, overdue alerts | No automated tests |
| 4a | Daily Work Report (office QS / estimation team) | Working · tested | Each QS / estimator / cost controller / billing engineer writes the day’s work (type of work, project, output, status, hours) and the next day’s plan; yesterday’s plan comes back to be ticked off; app activity of the day (BOQ items, measurements, BOM, bills…) is offered as lines; submit notifies reviewers (Project Director, Company Admin, Cost Control Lead, read-only management) and the reporting manager; team view with who has not reported and plan completion; comment / mark reviewed (locks the report); summary of hours by person, type of work and project; Excel export. New Estimator role | Site staff use manpower, MR and PO instead (by design). No reminders for missing reports yet |
| 4b | Tender Register (estimation) | Working · tested | Enquiry / tender register: number (TND-0001…), client (from the clients list or typed), location, type of project, built-up area, received and due date (with time), estimator, status Preparing → Submitted → Won / Lost, or Cancelled / not bid (lost and cancelled need a reason; decided tenders are read-only until reopened), quoted value (defaults to the estimate BOQ total), win rate and won value. Each tender gets an **estimate workspace** (a project in TENDER status with the standard cost codes) where the BOQ, BOM and take-off are prepared with the existing screens; the estimator is added to it. Tender documents (drawings, specifications, client BOQ, addenda…) are uploaded with revisions R0, R1… per document number; older revisions stay downloadable; the estimator is told when a document is revised. Daily reminder to the estimator and the person who registered it from 3 days before the due date (in-app, email by default), then an overdue alert. History of every change | Converting a won tender into a live project, estimate approval and pricing (overheads, profit, summary) are the next steps. DWG accepted; old .xls / .doc are not (save as .xlsx / .docx or PDF) |
| 5 | Team Management | Working | Workload chart, RACI matrix, profiles (skills, backup, manager), responsibility templates | — |
| 6 | Notifications | Working · tested | In-app notifications with links, read state and preferences. Email alerts (approvals, returns, rejections, task assignments by default; others opt-in), sent only after the change commits | Email needs SMTP settings in the hosting environment |
| 7 | Manpower | Working · tested | MPR with workflow (verified own labour posts ACTUAL), attendance register with audited corrections, MPR from attendance, workers. **Daily labour report**: morning allocation (gangs, workers, masons/helpers) and evening measurement against per-day labour norms, with output %, mason/helper needed, labour cost and profit/loss per gang and per day (same rules as TOPROCK's productivity workbook, checked against its results); management summary across projects; Excel export in the workbook's layout with live formulas; **Excel upload** to fill the report (TOPROCK daily and weekly workbook layouts, the app's own export, or a downloadable template; free, no API key), saving every day of a weekly file at once and adding norms found in the file; half-day masons/helpers and a second measurement per gang; optional reading of handwritten sheet photos with the Claude API | Payroll export not implemented. Photo reading needs `ANTHROPIC_API_KEY` and has been tested only with a simulated reader (no key was available); handwriting reading accuracy is unverified. The daily labour report does not post to the cost ledger (MPR does) |
| 8 | Daily Site Diary | Working | DPR with workflow, weather, stoppages, links to same-day registers | — |
| 9 | Work Progress | Working | Weighted physical progress, planned vs actual, progress entries (never billable) | — |
| 10 | Planning & Schedule | Working · tested | Activities, baselines, dependencies (FS/SS/FF/SF with lag, loops refused), critical path (CPM) forecast from the data date with total and free float, forecast vs planned finish, Gantt with critical activities highlighted, 3-week look-ahead, milestones, delays. Import from Microsoft Project XML and Primavera P6 XER with preview (activities matched by code, links replaced) | Calendar days only (no working-day or holiday calendars); no resource levelling |
| 11 | Site Evidence & Photos | Working | Camera capture on mobile, multi-upload, offline upload queue (IndexedDB), magic-byte validation, geotag and capture time, review, links to records | Offline queue not covered by tests |
| 12 | Equipment & Machinery | Working | Register, daily logs with workflow (owned equipment posts ACTUAL), maintenance, utilisation analysis | Rental invoicing is via supplier invoices |
| 13 | WBS & Cost Codes | Working · tested | WBS, cost codes, import with preview | — |
| 14 | BOQ & Estimation | Working · tested | BOQ items, quantities (contract, executed, verified, certified), import (flat files with column mapping, and estimator-style workbooks with sections, item headings and a/b/c lines, total checked against the file). **Bill of materials (BOM)**: import of the estimator's BOM workbook (package sheets, BOQ references, taking quantity, material and man-power lines with wastage), material and labour summary for procurement, rates entered per line, BOQ links, Excel export. **Rate analysis editor** per BOQ item: material / labour / equipment / subcontract / other lines with quantity per unit, wastage % and rate; a line is **automatic** (material’s current rate, or labour norm = crew day cost ÷ output per day) or manual; split by component and rate per unit; take it from the rate library, save it to the library; items marked “BOQ rate follows analysis” get their unit rate from it (tender / planning stage only; then not typed over); out-of-date automatic rates flagged per item | Rate analysis is direct cost; overheads, profit and contingency come with the estimate (next stage). On a live project the BOQ rate stays the contract rate |
| 14a | Rate Library & current rates | Working · tested | Organisation-wide standard rate analyses (e.g. PCC 1:4:8 per cum) with code, unit, category, specification and lines, used in any project’s BOQ; list with material / labour / other split and where used. **Current material rate** = latest approved PO (net of discount), or the lowest accepted quote of a newer RFQ, else the standard rate; current labour rate from the productivity norms. **Rates update themselves**: approving a PO, recording a quotation, changing a material’s standard rate, a labour norm or the mason / helper day rates re-prices the automatic lines of the library and of BOQ items in tender / planning projects, their totals and linked BOQ unit rates; a daily check and a manual “Refresh” do the same; every re-pricing is listed under Rate changes (also in the audit trail) | Live projects keep their awarded rates (by design). BOQ items priced from a library rate are copies: later library edits are not pushed to them (apply again) |
| 15 | Quantity Takeoff | Working · tested | **Measurement sheet** per BOQ item: location, description, drawing, Nos × L × B × D lines with live quantities, deduction lines (openings), gross − deductions = net; paste rows from Excel; lines keep their QTO numbers when edited. The net total is stored on the BOQ item (Takeoff qty) and becomes its estimated qty; items marked “BOQ qty follows take-off” (one by one or all measured items at once) also get their contract qty from it — at tender / planning stage only, and the contract qty is then not edited by hand. Take-off vs BOQ difference per item and in a summary; Excel export (measurement sheet + abstract). Single take-off records in the old form update the total too | On a live project the contract qty changes only by variation (by design). Existing take-off records got their total on upgrade; their estimated qty updates on the next take-off change |
| 16 | Measurement Book | Working · tested | MB/JMR, dimension formulae, duplicate detection with reason, certification workflow | — |
| 17 | Measurement Verification | Working · tested | Queue, verify (SoD), variance, return for correction | — |
| 18 | Material Management | Working | Materials, units, stores, suppliers and parties, imports | — |
| 19 | Material Requisition | Working · tested | MR with workflow and its own `requisition` permission | — |
| 20 | Purchase Requisition | Working | PR from MR, budget check (warn/block setting), workflow | — |
| 21 | RFQ & Quotations | Working | RFQ from PR, quotations, comparison, award to PO | No automated tests |
| 22 | Purchase Orders | Working · tested | PO from PR or award, workflow, PDF, amendments (workflow), short-close, reconciliation | — |
| 23 | Goods Receipt | Working · tested | GRN against PO lines, over-receipt control, accrual posting, stock receipt | — |
| 24 | Material Inspection | Working | MIR with workflow updating GRN inspection status | — |
| 25 | Material Issue & Consumption | Working · tested | Issue, return, transfer, wastage and damage with workflow, WAC valuation, insufficient-stock guard | — |
| 26 | Inventory & Reconciliation | Working · tested | Balances, stock ledger, opening stock (form and import), physical counts, theoretical vs actual consumption | — |
| 27 | Cost & Expenses | Working · tested | Expenses with banded workflow, ACTUAL posting | — |
| 28 | Budget Control | Working · tested | Original budget, baseline lock, revisions and transfers (workflow), cost-code positions, cost ledger drill-down | — |
| 29 | Cost Forecasting | Working | Manual or remaining-budget ETC per cost code and period, history | No statistical forecasting |
| 30 | Cash Flow | Working | Planned vs actual in/out, cumulative, plan register | — |
| 31 | Accounts Payable & Payments | Working · tested | Supplier invoices with three-way match, duplicate guard, aging, payments with allocations (invoices, bills, expenses, retention release) | Retention-release payments not covered by tests |
| 32 | Month-End Closing | Working · tested | Checklist with live counts, waive with note, sign-off workflow, posting lock, audited reopen | — |
| 33 | Subcontractor Management | Working · tested (commitment) | Subcontracts with items, compliance and insurance expiry, reconciliation | — |
| 34 | Subcontractor Billing | Working · tested | RA bills from certified quantities, retention, advance recovery, tax, certification workflow, PDF, payments | — |
| 35 | Client Billing & Receivables | Working · tested | IPC from certified quantities, client certification, disputes, receipts, AR aging, milestones, credit/debit notes | Credit/debit notes and disputes not covered by tests |
| 36 | Contract Administration | Working · tested (clauses) | Contracts, key terms, source clauses with unofficial interpretation and validation (kept across unrelated edits), guarantees and insurance | No automatic obligation extraction (deliberately) |
| 37 | Change Orders & Variations | Working · tested | Variations with workflow; approved cost impact creates a budget revision (setting) | — |
| 38 | Risks & Claims | Working | Risk register (score, exposure), claims and EOT | — |
| 39 | Quality & Rework | Working · tested | Inspections, ITP / checklist templates (hold, witness and review points with acceptance criteria and references), template applied to an inspection, per-item pass / fail / N/A with remarks, hold points released only by quality approvers before later checks, overall result driven by the checklist, NCR raised from a failed check (pre-filled), NCR with root cause, corrective action and estimated rework cost | Actual rework cost is entered as an expense. Checklist photos are attached to the inspection, not to individual checks |
| 40 | Safety & Inspections | Working | Incidents and observations, toolbox talks | No permit-to-work |
| 41 | Drawing & Document Control | Working | Register, revisions with approval workflow, confidentiality | No file viewer or markup |
| 42 | Transmittals & RFIs | Working | Transmittals (send, acknowledge), RFIs | — |
| 43 | Reports & Analytics | Working · tested (export) | 55 server-computed reports (the catalogue is filtered by each user's permissions); CSV, XLSX and branded PDF export (audited, demo-flagged) | No scheduled or emailed reports |
| 44 | Project Closeout | Working | Checklist, live open-item indicators, final cost, lessons learned, approval, archive | — |
| 45 | Users, Roles & Permissions | Working · tested | Invite by email (one-time link shown to the admin if email is not set up), edit, deactivate (revokes sessions), role/permission matrix, reset to defaults | — |
| 46 | Audit Trail | Working · tested | Append-only (database-enforced), filters, before/after diff | — |
| 47 | Integrations | Working (email) · Interface only (others) | Email (SMTP) status and "send test email". Accounting/ERP catalogue (Tally, SAP, Zoho Books, payroll, S3, Primavera, MS Project) with non-secret configuration; import history. Primavera and MS Project schedules are imported as files on the Schedule page, not through a live connection | **No accounting/ERP connector is active, and TOPROCK confirmed none is needed now.** |
| 48 | Settings | Working | Business rules, visible modules, document numbering, workflow designer | — |

## Cross-cutting capabilities

| Capability | Status | Notes |
|---|---|---|
| Authentication | Working · tested | Cookie sessions (hashed tokens, TTL plus idle timeout), scrypt hashing, lockout, password reset, invitations, TOTP MFA. MFA and reset are not covered by automated tests. |
| RBAC | Working · tested | 35 areas × view/manage/approve plus 11 special permissions (116 in total), 22 default roles, project-scoped roles. Enforced by the API; the UI only hides what you cannot do. |
| Data separation | Working · tested | Organisation and project scoping, with every referenced id validated |
| Cost ledger | Working · tested | Commitment / accrual / actual, append-only, period-locked |
| Numbering | Working · tested | Database sequences, configurable formats and reset policies |
| Imports | Working · tested | BOQ, cost codes, materials, suppliers, opening stock: preview, mapping, error report, commit |
| Exports | Working · tested | CSV, XLSX, PDF |
| Mobile and responsive | Working · tested (layout) | Bottom navigation, camera capture, drawer, card lists, no horizontal overflow on tested pages |
| Offline | Partial | Form drafts (localStorage) and a photo upload queue (IndexedDB) with sync status. **Other data entry is not available offline.** |
| File storage | Working (local); Vercel Blob implemented | Local disk adapter. Vercel Blob adapter (private access) is used automatically when `BLOB_READ_WRITE_TOKEN` is set; it has not been tested against a real Blob store. The S3 adapter is an interface only and not active. |
| Email | Working · tested | SMTP via nodemailer (Gmail, Microsoft 365 or any SMTP). Tested with real SMTP delivery to a local test server; delivery through Gmail has not been tested here (needs your app password). |
| Containers | Working | API and web images built and run (`docker-compose.yml`). See `docs/OPERATIONS.md`. |
| Vercel hosting | Configured, not yet deployed | `vercel.json`, a serverless function and a build script that migrates and seeds. Daily cron for jobs. Browser photo shrinking for the 4.5 MB request limit. The build, function bundle and handler were verified locally (`docs/DEPLOY_VERCEL.md`); a real Vercel deployment has not been done. |

## Known limitations and decisions to confirm

1. When no project has been chosen yet, the current project defaults to the user's first project in alphabetical order, and the choice is remembered once the user switches.
2. A new RA bill does not include quantities from an earlier bill that is still in approval; prepare bills one at a time.
3. Retention release, credit notes, claims and MFA run correctly in the seeded demo but lack automated assertions (`TEST_PLAN.md` §5).
4. No security penetration test, accessibility audit or load test has been performed. No compliance certification is claimed.
5. TOPROCK confirmed A1 (GST excluded from cost), A6 (retention on each bill's work value), A12 (Gmail first, company mail later) and that no accounting integration is needed now. The other assumptions in `PROJECT_PLAN.md` §4 keep their defaults.
