import type { PermissionArea } from '../permissions.js';

export type FieldType =
  | 'text'
  | 'textarea'
  | 'int'
  | 'decimal' // quantities / rates (4 dp)
  | 'money' // 2 dp
  | 'percent' // stored as fraction, entered as %
  | 'date'
  | 'datetime'
  | 'select'
  | 'boolean'
  | 'ref'
  | 'tags'
  | 'lines';

/** Lookup sources served by GET /api/lookups/:source */
export type RefSource =
  | 'costCodes'
  | 'wbsNodes'
  | 'parties'
  | 'suppliers'
  | 'subcontractors'
  | 'clients'
  | 'materials'
  | 'users'
  | 'boqItems'
  | 'activities'
  | 'stores'
  | 'equipment'
  | 'subcontracts'
  | 'purchaseOrders'
  | 'poLines'
  | 'grns'
  | 'mrs'
  | 'prs'
  | 'contracts'
  | 'uoms'
  | 'documents'
  | 'clientBills'
  | 'ncrs'
  | 'inspections'
  | 'checklistTemplates'
  | 'labourNorms'
  | 'milestones'
  | 'measurements';

export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: readonly string[];
  ref?: RefSource;
  /** Server-computed — displayed but never accepted from the client. */
  readOnly?: boolean;
  /** Show as a table column. */
  list?: boolean;
  filter?: boolean;
  sortable?: boolean;
  section?: string;
  help?: string;
  placeholder?: string;
  lines?: FieldDef[];
  min?: number;
  max?: number;
  maxLength?: number;
  default?: string | number | boolean;
  span?: 1 | 2 | 3;
  /** Only editable on create. */
  createOnly?: boolean;
  hideInForm?: boolean;
  /** Text fields: values offered in a drop-down while typing; any other value can still be typed. */
  suggestions?: readonly string[];
}

export interface ResourceDef {
  key: string;
  model: string; // prisma delegate name
  label: string;
  plural: string;
  area: PermissionArea;
  projectScoped: boolean;
  orgScoped?: boolean;
  docType?: string;
  titleField: string;
  fields: FieldDef[];
  /** Name of the nested lines relation, when a field of type 'lines' is present. */
  linesRelation?: string;
  workflow?: boolean;
  statusField?: string;
  statusOptions?: readonly string[];
  /** Statuses in which the record may be edited. Default: DRAFT, RETURNED (workflow) or any. */
  editableStatuses?: readonly string[];
  /** Status a non-workflow record may be set to through PATCH. */
  manualStatuses?: readonly string[];
  defaultSort?: { field: string; dir: 'asc' | 'desc' };
  /** Rows per page in the list (default 25); long lists such as the BOQ show everything on one page. */
  pageSize?: number;
  searchFields?: string[];
  /** Hard delete allowed (only in editable statuses). Financial docs are cancelled instead. */
  deletable?: boolean;
  /** Field holding the user who created the record. */
  creatorField?: string;
  description?: string;
  /**
   * Ready-made records: when the `from` field is set to an item's value (e.g. a material name picked
   * from the suggestions), the form fills the item's other fields that are still empty.
   */
  autofill?: { from: string; items: readonly object[] };
  /**
   * "Same as last time" on the New form: the form can start from the latest record (only the user's own
   * when `mine`). `fields` are copied as they were, lines included; `from` fills a field from another field of
   * that record (the first one with a value, e.g. today's activities from yesterday's next-day plan); date fields in
   * `today` start at today and those in `shift` move forward by the days since that record. Nothing is saved until
   * the user saves the form.
   */
  copyLatest?: { fields: string[]; from?: Record<string, string[]>; today?: string[]; shift?: string[]; mine?: boolean; sortField?: string };
}

export const DEFAULT_EDITABLE = ['DRAFT', 'RETURNED'] as const;
