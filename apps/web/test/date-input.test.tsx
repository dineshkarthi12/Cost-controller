import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input, isoToDmy, parseDateInput } from '../src/components/ui';

describe('date parsing', () => {
  it('reads Indian and ISO formats and rejects impossible dates', () => {
    expect(parseDateInput('26/11/2026')).toBe('2026-11-26');
    expect(parseDateInput('6-1-26')).toBe('2026-01-06');
    expect(parseDateInput('06.01.2026')).toBe('2026-01-06');
    expect(parseDateInput('2026-11-26')).toBe('2026-11-26');
    expect(parseDateInput('')).toBe('');
    expect(parseDateInput('31/02/2026')).toBeNull();
    expect(parseDateInput('11/26/2026')).toBeNull(); // US order is not accepted as a valid day/month
    expect(isoToDmy('2026-11-26')).toBe('26/11/2026');
    expect(isoToDmy('2026-11-26T10:00:00Z')).toBe('26/11/2026');
  });
});

function Harness() {
  const [v, setV] = useState('2026-11-26');
  return (
    <>
      <label htmlFor="d">Required by</label>
      <Input id="d" type="date" value={v} onChange={(e) => setV(e.target.value)} />
      <output data-testid="iso">{v}</output>
    </>
  );
}

describe('date input', () => {
  it('shows dd/mm/yyyy and gives the form an ISO date', async () => {
    render(<Harness />);
    const box = screen.getByLabelText('Required by') as HTMLInputElement;
    expect(box.value).toBe('26/11/2026');
    await userEvent.clear(box);
    await userEvent.type(box, '05/12/2026');
    expect(screen.getByTestId('iso').textContent).toBe('2026-12-05');
    await userEvent.clear(box);
    await userEvent.type(box, '31/02/2026');
    await userEvent.tab();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('iso').textContent).toBe('');
  });
});
