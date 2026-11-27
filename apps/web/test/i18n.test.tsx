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
