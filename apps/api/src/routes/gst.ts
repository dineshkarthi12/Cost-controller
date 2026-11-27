import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { D } from '@toprock/shared';
import { prisma } from '../lib/prisma.js';
import { validationError } from '../lib/errors.js';
import { isoDate } from '../lib/dates.js';
import { ctxOf } from '../middleware/auth.js';
import { accessibleProjectIds, can } from '../services/access.js';
import { audit } from '../services/audit.js';
import { matchGstr2b, readGstr2b, type BookInvoice } from '../services/gst.js';

export const gstRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

/**
 * GSTR-2B match: upload the GSTR-2B Excel from the GST portal; its B2B invoices are matched with approved supplier
 * invoices (supplier GSTIN + invoice number) on every project where the user sees payables.
 */
gstRouter.post('/gstr2b', upload.single('file'), async (req, res) => {
  const ctx = ctxOf(req);
  const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body ?? {});
  if (!req.file) throw validationError('Choose the GSTR-2B Excel file');
  const projectIds = (await accessibleProjectIds(prisma, ctx)).filter((id) => can(ctx, 'payable.view', id));
  if (!projectIds.length) throw validationError('You do not see payables on any project');
  let parsed;
  try {
    parsed = await readGstr2b(req.file.buffer);
  } catch {
    throw validationError('This file could not be read as an Excel workbook (.xlsx). Download GSTR-2B as Excel from the GST portal.');
  }
  if (!parsed.rows.length) throw validationError(`No B2B invoices found${parsed.sheet ? ` on sheet "${parsed.sheet}"` : ''}: the sheet needs a "GSTIN of supplier" header row`);
  const dates = parsed.rows.map((r) => r.invoiceDate).filter((d): d is string => !!d).sort();
  const from = q.from ?? dates[0];
  const to = q.to ?? dates[dates.length - 1];
  const invoices = await prisma.supplierInvoice.findMany({
    where: { projectId: { in: projectIds }, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] }, ...(from && to ? { invoiceDate: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T23:59:59Z`) } } : {}) },
    include: { supplier: { select: { name: true, taxId: true } }, project: { select: { code: true } } },
  });
  const books: BookInvoice[] = invoices.map((i) => ({ id: i.id, number: i.number, projectId: i.projectId, projectCode: i.project.code, supplierName: i.supplier.name, supplierGstin: i.supplier.taxId, invoiceNo: i.invoiceNo, invoiceDate: isoDate(i.invoiceDate), taxable: Number(D(i.subtotal).toFixed(2)), tax: Number(D(i.taxAmount).toFixed(2)), total: Number(D(i.total).toFixed(2)) }));
  const out = matchGstr2b(parsed.rows, books);
  await audit(prisma, ctx, { action: 'IMPORT', entityType: 'gstr2b', summary: `GSTR-2B ${from ?? ''}–${to ?? ''}: ${out.summary.matched} matched, ${out.summary.amountDiffers} differ, ${out.summary.notIn2b} not in 2B, ${out.summary.notInBooks} not in books` });
  res.json({ sheet: parsed.sheet, from, to, portalRows: parsed.rows.length, booksRows: books.length, withoutGstin: books.filter((b) => !b.supplierGstin).length, ...out });
});
