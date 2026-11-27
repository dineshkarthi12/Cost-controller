/**
 * Tally export: approved documents as Tally Prime / ERP 9 XML vouchers ("Import Data → Vouchers").
 *
 *  - Supplier invoice  → Purchase voucher:   Dr purchases (net), Dr input GST;   Cr supplier (total)
 *  - Subcontractor RA bill (certified) → Journal: Dr sub-contract charges (work value), Dr input GST;
 *                                         Cr contractor (net payable), retention payable, advance, TDS payable, other deductions
 *  - Expense           → Journal:            Dr expense head (before tax), Dr input GST; Cr payee (or cash)
 *  - Payment (out)     → Payment voucher:    Dr party; Cr bank
 *  - Receipt (in)      → Receipt voucher:    Dr bank;  Cr party
 *  - Client bill (certified by the client) → Sales voucher: Dr client (net), Dr retention receivable, Dr advance adjusted,
 *                                         Dr other deductions; Cr contract revenue (work value), Cr output GST
 *
 * Every voucher balances. In Tally XML a debit line is ISDEEMEDPOSITIVE=Yes with a negative amount, a credit line
 * ISDEEMEDPOSITIVE=No with a positive amount. REMOTEID makes a second import of the same document update it instead
 * of creating a duplicate. Party ledgers must exist in Tally, or be imported first with the masters file.
 */
import { D } from '@toprock/shared';

export interface TallyLedgers {
  company: string;
  purchases: string;
  inputGst: string;
  subcontract: string;
  retentionPayable: string;
  contractorAdvance: string;
  tdsPayable: string;
  otherDeductions: string;
  expensesPrefix: string;
  cash: string;
  bank: string;
  sales: string;
  outputGst: string;
  retentionReceivable: string;
  clientAdvance: string;
  clientDeductions: string;
}

export const DEFAULT_TALLY_LEDGERS: TallyLedgers = {
  company: '',
  purchases: 'Purchase - Construction Materials',
  inputGst: 'Input GST',
  subcontract: 'Sub-contract Charges',
  retentionPayable: 'Retention Payable',
  contractorAdvance: 'Advance to Sub-contractors',
  tdsPayable: 'TDS Payable - 194C',
  otherDeductions: 'Recoveries from Sub-contractors',
  expensesPrefix: 'Site Expenses',
  cash: 'Cash',
  bank: 'Bank Account',
  sales: 'Contract Revenue',
  outputGst: 'Output GST',
  retentionReceivable: 'Retention Receivable',
  clientAdvance: 'Mobilisation Advance from Client',
  clientDeductions: 'Client Deductions',
};

export interface TallyLine {
  ledger: string;
  /** Positive = debit, negative = credit (as written in the books). */
  amount: string;
}
export interface TallyVoucher {
  remoteId: string;
  type: 'Purchase' | 'Journal' | 'Payment' | 'Receipt' | 'Sales';
  date: string; // yyyy-mm-dd
  number: string;
  reference?: string | null;
  partyLedger?: string | null;
  narration: string;
  lines: TallyLine[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tallyDate = (iso: string) => iso.slice(0, 10).replace(/-/g, '');

/** Drops zero lines and merges lines of the same ledger; throws if the voucher does not balance. */
export function balanced(v: TallyVoucher): TallyVoucher {
  const byLedger = new Map<string, ReturnType<typeof D>>();
  for (const l of v.lines) byLedger.set(l.ledger, (byLedger.get(l.ledger) ?? D(0)).plus(D(l.amount)));
  const lines = [...byLedger].filter(([, a]) => !a.isZero()).map(([ledger, a]) => ({ ledger, amount: a.toFixed(2) }));
  const total = lines.reduce((s, l) => s.plus(D(l.amount)), D(0));
  if (!total.isZero()) throw new Error(`Voucher ${v.number} does not balance (difference ${total.toFixed(2)})`);
  return { ...v, lines };
}

function voucherXml(v: TallyVoucher): string {
  const lines = v.lines
    .map((l) => {
      const debit = D(l.amount).gt(0);
      // Tally: debit = deemed positive with a negative amount; credit = positive amount.
      const amount = D(l.amount).negated().toFixed(2);
      return `      <ALLLEDGERENTRIES.LIST>\n        <LEDGERNAME>${esc(l.ledger)}</LEDGERNAME>\n        <ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>\n        <ISPARTYLEDGER>${l.ledger === v.partyLedger ? 'Yes' : 'No'}</ISPARTYLEDGER>\n        <AMOUNT>${amount}</AMOUNT>\n      </ALLLEDGERENTRIES.LIST>`;
    })
    .join('\n');
  return `   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <VOUCHER REMOTEID="${esc(v.remoteId)}" VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">
      <DATE>${tallyDate(v.date)}</DATE>
      <EFFECTIVEDATE>${tallyDate(v.date)}</EFFECTIVEDATE>
      <VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME>
      <VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>
${v.reference ? `      <REFERENCE>${esc(v.reference)}</REFERENCE>\n` : ''}${v.partyLedger ? `      <PARTYLEDGERNAME>${esc(v.partyLedger)}</PARTYLEDGERNAME>\n` : ''}      <NARRATION>${esc(v.narration)}</NARRATION>
      <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
${lines}
    </VOUCHER>
   </TALLYMESSAGE>`;
}

function envelope(report: 'Vouchers' | 'All Masters', company: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER>
  <TALLYREQUEST>Import Data</TALLYREQUEST>
 </HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>${report}</REPORTNAME>
${company ? `    <STATICVARIABLES>\n     <SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>\n    </STATICVARIABLES>\n` : ''}   </REQUESTDESC>
   <REQUESTDATA>
${body}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;
}

export function vouchersXml(vouchers: TallyVoucher[], company: string): string {
  return envelope('Vouchers', company, vouchers.map((v) => voucherXml(balanced(v))).join('\n'));
}

export interface TallyParty {
  name: string;
  group: 'Sundry Creditors' | 'Sundry Debtors';
  gstin?: string | null;
  pan?: string | null;
  address?: string | null;
  email?: string | null;
}

/** Party ledgers (suppliers and contractors under Sundry Creditors, clients under Sundry Debtors) to import before the vouchers. */
export function mastersXml(parties: TallyParty[], company: string): string {
  const body = parties
    .map(
      (p) => `   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <LEDGER NAME="${esc(p.name)}" ACTION="Create">
      <NAME.LIST><NAME>${esc(p.name)}</NAME></NAME.LIST>
      <PARENT>${p.group}</PARENT>
      <ISBILLWISEON>Yes</ISBILLWISEON>
${p.gstin ? `      <PARTYGSTIN>${esc(p.gstin)}</PARTYGSTIN>\n      <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>\n` : ''}${p.pan ? `      <INCOMETAXNUMBER>${esc(p.pan)}</INCOMETAXNUMBER>\n` : ''}${p.address ? `      <ADDRESS.LIST><ADDRESS>${esc(p.address)}</ADDRESS></ADDRESS.LIST>\n` : ''}${p.email ? `      <EMAIL>${esc(p.email)}</EMAIL>\n` : ''}    </LEDGER>
   </TALLYMESSAGE>`,
    )
    .join('\n');
  return envelope('All Masters', company, body);
}
