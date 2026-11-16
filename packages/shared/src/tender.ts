/** Tender / enquiry register: statuses, document categories and revision numbering. */

export const TENDER_STATUS = ['PREPARING', 'SUBMITTED', 'WON', 'LOST', 'CANCELLED'] as const;
export type TenderStatus = (typeof TENDER_STATUS)[number];

export const TENDER_STATUS_LABEL: Record<TenderStatus, string> = {
  PREPARING: 'Preparing',
  SUBMITTED: 'Submitted',
  WON: 'Won',
  LOST: 'Lost',
  CANCELLED: 'Cancelled / not bid',
};

/** Allowed status changes. A decided tender (won / lost / cancelled) can only be reopened to Preparing or Submitted. */
export const TENDER_TRANSITIONS: Record<TenderStatus, readonly TenderStatus[]> = {
  PREPARING: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['WON', 'LOST', 'PREPARING', 'CANCELLED'],
  WON: ['SUBMITTED'],
  LOST: ['SUBMITTED'],
  CANCELLED: ['PREPARING'],
};

export const TENDER_PROJECT_TYPES = {
  RESIDENTIAL: 'Residential',
  COMMERCIAL: 'Commercial / office',
  INDUSTRIAL: 'Industrial / warehouse',
  INSTITUTIONAL: 'Institutional (school, hospital)',
  HOSPITALITY: 'Hotel / hospitality',
  INFRASTRUCTURE: 'Infrastructure',
  INTERIOR: 'Interior / fit-out',
  OTHER: 'Other',
} as const;
export type TenderProjectType = keyof typeof TENDER_PROJECT_TYPES;

export const TENDER_DOC_CATEGORIES = {
  DRAWING: 'Drawing',
  SPECIFICATION: 'Specification',
  CLIENT_BOQ: 'Client BOQ',
  TENDER_DOCUMENT: 'Tender document / NIT',
  ADDENDUM: 'Addendum / clarification',
  CORRESPONDENCE: 'Correspondence',
  OTHER: 'Other',
} as const;
export type TenderDocCategory = keyof typeof TENDER_DOC_CATEGORIES;

/** Days before the submission date when the estimator starts getting daily reminders. */
export const TENDER_REMINDER_DAYS = 3;

/**
 * Next revision label after the ones already uploaded: R0, R1, R2… Labels in another style keep
 * their prefix and trailing number (Rev A stays letters: A → B; "P3" → "P4"). With none, R0.
 */
export function nextRevision(existing: readonly string[]): string {
  if (!existing.length) return 'R0';
  const last = existing[existing.length - 1].trim();
  const num = /^(.*?)(\d+)$/.exec(last);
  if (num) return `${num[1]}${Number(num[2]) + 1}`;
  const letter = /^(.*?)([A-Y])$/i.exec(last);
  if (letter) return `${letter[1]}${String.fromCharCode(letter[2].charCodeAt(0) + 1)}`;
  return `${last}-1`;
}

/** Whole days from `from` to `to` (both dates, UTC midnight). Negative when `to` is past. */
export function daysBetween(from: Date | string, to: Date | string): number {
  const a = new Date(typeof from === 'string' ? `${from.slice(0, 10)}T00:00:00Z` : Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const b = new Date(typeof to === 'string' ? `${to.slice(0, 10)}T00:00:00Z` : Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}
