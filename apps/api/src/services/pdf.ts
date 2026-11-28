import PDFDocument from 'pdfkit';
import { PRODUCT_NAME } from '@toprock/shared';
import { PRODUCT_BRAND, type Brand } from './brand.js';

export interface PdfColumn {
  key: string;
  label: string;
  width: number; // relative weight
  align?: 'left' | 'right' | 'center';
}

export interface PdfSpec {
  title: string;
  subtitle?: string;
  meta: Array<[string, string]>;
  columns: PdfColumn[];
  rows: Array<Record<string, string>>;
  totals?: Array<[string, string]>;
  footerNotes?: string[];
  approvals?: Array<{ step: string; by: string; action: string; at: string; comment?: string }>;
  landscape?: boolean;
  /** Footer line on every page (default: company, product name and generation time). */
  footer?: string;
  /** The company whose name and logo head the document (default: the product name, no logo). */
  brand?: Brand;
}
/** A row may be a section heading (`_style: 'section'`, text in `_text`) or a bold subtotal (`_style: 'subtotal'`). */

const NAVY = '#14306b';
const GREY = '#5b6475';

/** "TOPROCK GLOBAL · Cost Control", or just the product name when no company is known. */
const footerName = (brand: Brand) => (brand.name === PRODUCT_NAME ? PRODUCT_NAME : `${brand.name} · ${PRODUCT_NAME}`);

/** Top-left of the first page: the company logo, or its name when no logo was uploaded. */
function drawBrand(doc: PDFKit.PDFDocument, brand: Brand, titleWidth: number) {
  if (brand.logo) {
    try {
      doc.image(brand.logo, 40, 26, { fit: [110, 52] });
      return;
    } catch {
      // an image pdfkit cannot read: fall back to the name
    }
  }
  doc.fillColor(NAVY).fontSize(13).font('Helvetica-Bold').text(brand.name, 40, 36, { width: Math.max(120, titleWidth * 0.45) });
}

/** Branded PDF (logo, project details, table, totals, approval history). */
export function renderPdf(spec: PdfSpec): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const brand = spec.brand ?? PRODUCT_BRAND;
    const doc = new PDFDocument({ bufferPages: true, size: 'A4', layout: spec.landscape ? 'landscape' : 'portrait', margin: 40, info: { Title: spec.title, Author: brand.name } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width - 80;
    drawBrand(doc, brand, W); // kept above the header rule
    doc.fillColor(NAVY).fontSize(16).font('Helvetica-Bold').text(spec.title, 40, 36, { width: W, align: 'right' });
    if (spec.subtitle) doc.fontSize(9).font('Helvetica').fillColor(GREY).text(spec.subtitle, 40, 58, { width: W, align: 'right' });
    const ruleY = Math.max(82, doc.y + 6);
    doc.moveTo(40, ruleY).lineTo(40 + W, ruleY).strokeColor(NAVY).lineWidth(1).stroke();
    let y = ruleY + 10;
    doc.fontSize(8.5);
    const half = W / 2;
    spec.meta.forEach(([k, v], i) => {
      const x = 40 + (i % 2) * half;
      if (i % 2 === 0 && i > 0) y += 14;
      doc.font('Helvetica-Bold').fillColor(GREY).text(`${k}:`, x, y, { width: 110 });
      doc.font('Helvetica').fillColor('#111').text(v || '—', x + 110, y, { width: half - 115 });
    });
    y += 24;
    const totalW = spec.columns.reduce((a, c) => a + c.width, 0);
    const colW = spec.columns.map((c) => (c.width / totalW) * W);
    const drawHeader = () => {
      doc.rect(40, y, W, 18).fill(NAVY);
      let x = 40;
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#fff');
      spec.columns.forEach((c, i) => {
        doc.text(c.label, x + 3, y + 5, { width: colW[i] - 6, align: c.align ?? 'left' });
        x += colW[i];
      });
      y += 18;
    };
    drawHeader();
    doc.font('Helvetica').fontSize(8).fillColor('#111');
    spec.rows.forEach((r, ri) => {
      if (r._style === 'section') {
        if (y + 34 > doc.page.height - 70) {
          doc.addPage();
          y = 40;
          drawHeader();
        }
        doc.rect(40, y, W, 16).fill('#e6ebf5');
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(NAVY).text(r._text ?? '', 43, y + 4, { width: W - 6 });
        doc.font('Helvetica').fontSize(8).fillColor('#111');
        y += 16;
        return;
      }
      if (r._style === 'subtotal') doc.font('Helvetica-Bold');
      const h = Math.max(16, ...spec.columns.map((c, i) => doc.heightOfString(r[c.key] ?? '', { width: colW[i] - 6 }) + 6));
      if (y + h > doc.page.height - 70) {
        doc.addPage();
        y = 40;
        drawHeader();
        doc.font('Helvetica').fontSize(8).fillColor('#111');
      }
      if (ri % 2 === 1) doc.rect(40, y, W, h).fill('#f3f5f9').fillColor('#111');
      let x = 40;
      spec.columns.forEach((c, i) => {
        doc.text(r[c.key] ?? '', x + 3, y + 4, { width: colW[i] - 6, align: c.align ?? 'left' });
        x += colW[i];
      });
      if (r._style === 'subtotal') {
        doc.moveTo(40, y).lineTo(40 + W, y).strokeColor('#c5cbd8').lineWidth(0.5).stroke();
        doc.font('Helvetica');
      }
      y += h;
    });
    if (spec.rows.length === 0) {
      doc.fillColor(GREY).text('No records for the selected filters.', 40, y + 6);
      y += 20;
    }
    if (spec.totals?.length) {
      y += 8;
      for (const [k, v] of spec.totals) {
        if (y > doc.page.height - 60) {
          doc.addPage();
          y = 40;
        }
        doc.font('Helvetica-Bold').fillColor(NAVY).text(k, 40 + W - 260, y, { width: 150, align: 'right' });
        doc.text(v, 40 + W - 105, y, { width: 105, align: 'right' });
        y += 14;
      }
    }
    if (spec.approvals?.length) {
      y += 12;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text('Approval history', 40, y);
      y += 14;
      doc.font('Helvetica').fontSize(8).fillColor('#111');
      for (const a of spec.approvals) {
        doc.text(`${a.at}  ${a.action}  ${a.step} — ${a.by}${a.comment ? ` — “${a.comment}”` : ''}`, 40, y, { width: W });
        y += 12;
      }
    }
    for (const n of spec.footerNotes ?? []) {
      y += 6;
      if (y > doc.page.height - 60) {
        doc.addPage();
        y = 40;
      }
      doc.fontSize(7.5).fillColor(GREY).text(n, 40, y, { width: W });
      y = doc.y;
    }
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // The footer sits inside the bottom margin; without this pdfkit would start a new, empty page.
      doc.page.margins.bottom = 0;
      doc.fontSize(7).fillColor(GREY).text(`${spec.footer ?? `${footerName(brand)} · Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`} · Page ${i + 1} of ${range.count}`, 40, doc.page.height - 30, { width: W, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}

export type PackBlock =
  | { kind: 'h1'; text: string; pageBreak?: boolean }
  | { kind: 'h2'; text: string; note?: string }
  | { kind: 'text'; text: string }
  | { kind: 'kv'; rows: Array<[string, string]> }
  | { kind: 'table'; title?: string; columns: PdfColumn[]; rows: Array<Record<string, string>> };

/** A document of many parts (headings, text, label/value blocks and tables) — e.g. the end-of-day pack. */
export function renderPack(spec: { title: string; subtitle?: string; blocks: PackBlock[]; brand?: Brand }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const brand = spec.brand ?? PRODUCT_BRAND;
    const doc = new PDFDocument({ bufferPages: true, size: 'A4', margin: 40, info: { Title: spec.title, Author: brand.name } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width - 80;
    const bottom = () => doc.page.height - 60;
    drawBrand(doc, brand, W); // kept above the header rule
    doc.fillColor(NAVY).fontSize(16).font('Helvetica-Bold').text(spec.title, 40, 36, { width: W, align: 'right' });
    if (spec.subtitle) doc.fontSize(9).font('Helvetica').fillColor(GREY).text(spec.subtitle, 40, 58, { width: W, align: 'right' });
    doc.moveTo(40, 82).lineTo(40 + W, 82).strokeColor(NAVY).lineWidth(1).stroke();
    let y = 94;
    const need = (h: number) => {
      if (y + h > bottom()) {
        doc.addPage();
        y = 40;
      }
    };
    for (const b of spec.blocks) {
      if (b.kind === 'h1') {
        if (b.pageBreak && y > 120) {
          doc.addPage();
          y = 40;
        }
        need(30);
        doc.rect(40, y, W, 24).fill(NAVY);
        doc.font('Helvetica-Bold').fontSize(13).fillColor('#fff').text(b.text, 48, y + 6, { width: W - 16 });
        y += 32;
      } else if (b.kind === 'h2') {
        need(34);
        y += 6;
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text(b.text, 40, y, { width: W });
        y = doc.y + 1;
        if (b.note) {
          doc.font('Helvetica').fontSize(8).fillColor(GREY).text(b.note, 40, y, { width: W });
          y = doc.y;
        }
        doc.moveTo(40, y + 2).lineTo(40 + W, y + 2).strokeColor('#d5dbe6').lineWidth(0.5).stroke();
        y += 6;
      } else if (b.kind === 'text') {
        doc.font('Helvetica').fontSize(8.5).fillColor('#111');
        for (const para of b.text.split('\n')) {
          const h = doc.heightOfString(para || ' ', { width: W });
          need(h);
          doc.text(para || ' ', 40, y, { width: W });
          y += h + 1;
        }
        y += 4;
      } else if (b.kind === 'kv') {
        doc.fontSize(8.5);
        for (const [k, v] of b.rows) {
          doc.font('Helvetica-Bold');
          const hk = doc.heightOfString(`${k}:`, { width: 135 });
          doc.font('Helvetica');
          const h = Math.max(12, hk + 2, doc.heightOfString(v || '-', { width: W - 140 }) + 2);
          need(h);
          doc.font('Helvetica-Bold').fillColor(GREY).text(`${k}:`, 40, y, { width: 135 });
          doc.font('Helvetica').fillColor('#111').text(v || '-', 180, y, { width: W - 140 });
          y += h;
        }
        y += 4;
      } else {
        const totalW = b.columns.reduce((a, c) => a + c.width, 0);
        const colW = b.columns.map((c) => (c.width / totalW) * W);
        if (b.title) {
          need(36);
          doc.font('Helvetica-Bold').fontSize(8.5).fillColor(GREY).text(b.title, 40, y, { width: W });
          y = doc.y + 2;
        }
        const head = () => {
          doc.font('Helvetica-Bold').fontSize(7);
          const hh = Math.max(16, ...b.columns.map((c, i) => doc.heightOfString(c.label, { width: colW[i] - 6 }) + 7));
          doc.rect(40, y, W, hh).fill(NAVY);
          let x = 40;
          doc.fillColor('#fff');
          b.columns.forEach((c, i) => {
            doc.text(c.label, x + 3, y + 4, { width: colW[i] - 6, align: c.align ?? 'left' });
            x += colW[i];
          });
          y += hh;
        };
        need(32);
        head();
        doc.font('Helvetica').fontSize(7.5).fillColor('#111');
        b.rows.forEach((r, ri) => {
          const h = Math.max(14, ...b.columns.map((c, i) => doc.heightOfString(r[c.key] ?? '', { width: colW[i] - 6 }) + 5));
          if (y + h > bottom()) {
            doc.addPage();
            y = 40;
            head();
            doc.font('Helvetica').fontSize(7.5).fillColor('#111');
          }
          if (ri % 2 === 1) doc.rect(40, y, W, h).fill('#f3f5f9').fillColor('#111');
          let x = 40;
          b.columns.forEach((c, i) => {
            doc.text(r[c.key] ?? '', x + 3, y + 3, { width: colW[i] - 6, align: c.align ?? 'left' });
            x += colW[i];
          });
          y += h;
        });
        if (!b.rows.length) {
          doc.fillColor(GREY).text('None.', 40, y + 4);
          y += 16;
        }
        y += 8;
      }
    }
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // Writing below the bottom margin would start a new page: lift the margin for the footer.
      doc.page.margins.bottom = 0;
      doc.fontSize(7).fillColor(GREY).text(`${footerName(brand)} — ${spec.title} · ${spec.subtitle ?? ''} · Page ${i + 1} of ${range.count}`, 40, doc.page.height - 30, { width: W, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}
