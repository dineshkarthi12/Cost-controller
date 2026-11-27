import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button, Field, Input, StatusBadge } from '../src/components/ui';
import { getLang, setLang, tr } from '../src/lib/i18n';

afterEach(() => setLang('en'));

describe('Tamil screen language', () => {
  it('keeps English by default and translates known texts in Tamil', () => {
    expect(getLang()).toBe('en');
    expect(tr('Submit for approval')).toBe('Submit for approval');
    setLang('ta');
    expect(localStorage.getItem('tr.lang')).toBe('ta');
    expect(document.documentElement.lang).toBe('ta');
    expect(tr('Submit for approval')).toBe('ஒப்புதலுக்குச் சமர்ப்பி');
    expect(tr('weather')).toBe('வானிலை'); // letter case is ignored
    expect(tr('Some text not in the dictionary')).toBe('Some text not in the dictionary');
  });

  it('builds texts from patterns', () => {
    setLang('ta');
    expect(tr('New site diary / DPR')).toBe('புதிய தள டைரி / DPR');
    expect(tr('Add materials line')).toBe('பொருட்கள் வரி சேர்');
    expect(tr("Today's site diary (DPR)")).toBe('இன்றைய தள டைரி (DPR)');
    expect(tr('3 late')).toBe('3 தாமதம்');
  });

  it('translates buttons, field labels and statuses', () => {
    setLang('ta');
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
