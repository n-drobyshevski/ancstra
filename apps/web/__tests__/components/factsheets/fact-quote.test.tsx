// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { FactQuote } from '@/components/research/factsheets/fact-quote';
import factsheet from '@/messages/en/factsheet.json';

const show = (quote: string | null) => render(
  <NextIntlClientProvider locale="en" messages={{ factsheet }}><FactQuote quote={quote} /></NextIntlClientProvider>,
);

describe('FactQuote', () => {
  it('renders nothing without a quote', () => {
    expect(show(null).container.firstChild).toBeNull();
    expect(show('   ').container.firstChild).toBeNull();
  });

  it('shows a short quote as a labelled blockquote, with nothing to open', () => {
    show('Petr, son of Ivan Testov');
    expect(screen.getByLabelText('Quote from the source')).toBe(screen.getByRole('blockquote'));
    expect(screen.getByRole('blockquote').textContent).toBe('Petr, son of Ivan Testov');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('cuts a long quote to three lines until it is opened', () => {
    show('Родился Пётр Тестов, сын Ивана. '.repeat(10));
    expect(screen.getByRole('blockquote').className).toContain('line-clamp-3');
    const toggle = screen.getByRole('button', { expanded: false });
    fireEvent.click(toggle);
    expect(screen.getByRole('blockquote').className).not.toContain('line-clamp-3');
    expect(screen.getByRole('button', { expanded: true })).toBe(toggle);
  });
});
