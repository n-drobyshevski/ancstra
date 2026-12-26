// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import persons from '@/messages/en/persons.json';
import { LivingControl } from '@/components/persons/living-control';

afterEach(cleanup);

function show(props: Partial<Parameters<typeof LivingControl>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={{ persons }}>
      <LivingControl value={null} onChange={onChange} hint="Not known yet." {...props} />
    </NextIntlClientProvider>,
  );
  return onChange;
}
const chosen = () => screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')?.textContent;

describe('LivingControl', () => {
  it('leaves it to the dates by default and says what they lead to', () => {
    const onChange = show();
    expect(chosen()).toBe('By dates');
    expect(screen.getByRole('radiogroup', { name: 'Living or deceased', description: 'Not known yet.' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Deceased' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Living' }));
    expect(onChange.mock.calls).toEqual([[false], [true]]);
  });

  it('can go back to the dates', () => {
    const onChange = show({ value: true });
    expect(chosen()).toBe('Living');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Living' }), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('has nothing to choose once a death date is there', () => {
    show({ value: true, deathRecorded: true });
    expect(chosen()).toBe('Deceased');
    expect(screen.getAllByRole('radio').every((r) => (r as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getByText('Deceased: a death date is recorded.')).toBeTruthy();
  });
});
