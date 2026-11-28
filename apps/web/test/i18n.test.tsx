import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button, Field, Input, StatusBadge } from '../src/components/ui';
import { formatDate } from '../src/lib/format';
import { getLang, setLang, tr } from '../src/lib/i18n';

afterEach(async () => {
  await setLang('en');
  document.body.innerHTML = '';
});

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Tamil screen language', () => {
  it('keeps English by default and translates known texts in Tamil', async () => {
    expect(getLang()).toBe('en');
    expect(tr('Submit for approval')).toBe('Submit for approval');
    await setLang('ta');
    expect(localStorage.getItem('tr.lang')).toBe('ta');
    expect(document.documentElement.lang).toBe('ta');
    expect(document.documentElement.dir).toBe('ltr');
    expect(tr('Submit for approval')).toBe('ஒப்புதலுக்குச் சமர்ப்பி');
    expect(tr('weather')).toBe('வானிலை'); // letter case is ignored
    expect(tr('Some text not in the dictionary')).toBe('Some text not in the dictionary');
  });

  it('builds texts from patterns', async () => {
    await setLang('ta');
    expect(tr('New site diary / DPR')).toBe('புதிய தள டைரி / DPR');
    expect(tr('Add materials line')).toBe('பொருட்கள் வரி சேர்');
    expect(tr("Today's site diary (DPR)")).toBe('இன்றைய தள டைரி (DPR)');
    expect(tr('3 late')).toBe('3 தாமதம்');
  });

  it('covers every screen, not only the menus', async () => {
    await setLang('ta');
    expect(tr('Approved budget')).toBe('ஒப்புதல் பெற்ற பட்ஜெட்');
    expect(tr('Bank reconciliation')).toBe('வங்கிச் சமரசம்');
    expect(tr('Page 2 of 5')).toBe('பக்கம் 2 / 5');
    expect(tr('Mason')).toBe('கொத்தனார்');
  });

  it('translates buttons, field labels and statuses', async () => {
    await setLang('ta');
    render(
      <>
        <Button>Save changes</Button>
        <Field label="Weather" htmlFor="w"><Input id="w" /></Field>
        <StatusBadge status="APPROVED" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'மாற்றங்களைச் சேமி' })).toBeTruthy();
    expect(screen.getByLabelText('வானிலை')).toBeTruthy();
    expect(screen.getByText('ஒப்புதல் பெற்றது')).toBeTruthy();
  });
});

describe('Arabic screen language', () => {
  it('switches the page to right-to-left and translates texts', async () => {
    await setLang('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(tr('Submit for approval')).toBe('إرسال للموافقة');
    expect(tr('  Cost codes ')).toBe('  رموز التكلفة '); // spaces around a text piece are kept
    expect(tr('Notes:')).toBe('ملاحظات:');
    expect(tr('New measurement')).toBe('إضافة القياس');
    expect(tr('Purchase order PO-0001')).toBe('Purchase order PO-0001'); // not in the dictionary: unchanged
  });

  it('translates fixed texts of any screen, including tooltips and placeholders', async () => {
    await setLang('ar');
    const p = document.createElement('p');
    p.innerHTML = '<span title="Remaining budget">Budget control</span><input placeholder="Search…" /><textarea>Budget control</textarea>';
    document.body.append(p);
    await tick();
    expect(p.querySelector('span')!.textContent).toBe('ضبط الميزانية');
    expect(p.querySelector('span')!.getAttribute('title')).toBe('الميزانية المتبقية');
    expect(p.querySelector('input')!.getAttribute('placeholder')).toBe('بحث…');
    expect(p.querySelector('textarea')!.value).toBe('Budget control'); // what people type stays as typed
    p.querySelector('span')!.firstChild!.nodeValue = 'Cash flow'; // a text that changes later
    await tick();
    expect(p.querySelector('span')!.textContent).toBe('التدفق النقدي');
  });

  it('writes dates with Arabic month names and the usual digits', async () => {
    await setLang('ar');
    expect(formatDate('2026-11-27')).toMatch(/27.*نوفمبر.*2026/);
    await setLang('en');
    expect(formatDate('2026-11-27')).toBe('27 Nov 2026');
  });
});

describe('Hindi screen language', () => {
  it('translates texts left-to-right and keeps document short forms', async () => {
    await setLang('hi');
    expect(localStorage.getItem('tr.lang')).toBe('hi');
    expect(document.documentElement.lang).toBe('hi');
    expect(document.documentElement.dir).toBe('ltr');
    expect(tr('Submit for approval')).toBe('मंज़ूरी के लिए जमा करें');
    expect(tr('weather')).toBe('मौसम'); // letter case is ignored
    expect(tr('Approved MR')).toBe('मंज़ूर MR');
    expect(tr('Notes.')).toBe('नोट।'); // a full stop becomes the Hindi danda
    expect(tr('Purchase order PO-0001')).toBe('Purchase order PO-0001'); // not in the dictionary: unchanged
  });

  it('builds texts from patterns', async () => {
    await setLang('hi');
    expect(tr('Add materials line')).toBe('मटीरियल लाइन जोड़ें');
    expect(tr('3 late')).toBe('3 देर से');
    expect(tr('Page 2 of 5')).toBe('पेज 2 / 5');
    expect(tr('2 of 7 lines have a rate')).toBe('7 में से 2 लाइनों का रेट है');
    expect(tr('Good morning, Rajesh')).toBe('सुप्रभात, Rajesh');
    expect(tr('Actual ₹ 1.20 Cr · accrued ₹ 0.00')).toBe('वास्तविक ₹ 1.20 Cr · एक्रूअल हुआ ₹ 0.00');
    expect(tr('Purchase requisitions approved')).toBe('परचेज़ रिक्विज़िशन मंज़ूर');
    expect(tr('PO Register')).toBe('PO रजिस्टर');
    expect(tr('Nobody here approved')).toBe('Nobody here approved'); // a pattern that cannot translate leaves the text as it is
  });

  it('translates buttons, field labels and statuses', async () => {
    await setLang('hi');
    render(
      <>
        <Button>Save changes</Button>
        <Field label="Weather" htmlFor="w"><Input id="w" /></Field>
        <StatusBadge status="APPROVED" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'बदलाव सेव करें' })).toBeTruthy();
    expect(screen.getByLabelText('मौसम')).toBeTruthy();
    expect(screen.getByText('मंज़ूर')).toBeTruthy();
  });

  it('writes dates with Hindi month names and the usual digits', async () => {
    await setLang('hi');
    expect(formatDate('2026-11-27')).toMatch(/27.*नव.*2026/);
  });
});
