// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FactQuote } from '@/components/research/factsheets/fact-quote';

describe('FactQuote', () => {
  it('renders nothing without a quote', () => {
    const { container } = render(<FactQuote quote={null} />);
    expect(container.firstChild).toBeNull();
    const blank = render(<FactQuote quote="   " />);
    expect(blank.container.firstChild).toBeNull();
  });

  it('shows a short quote as a labelled blockquote with the full text as its title', () => {
    render(<FactQuote quote="Petr, son of Ivan Testov" />);
    const bq = screen.getByRole('blockquote');
    expect(bq.textContent).toContain('Petr, son of Ivan Testov');
    expect(bq.getAttribute('title')).toBe('Petr, son of Ivan Testov');
    expect(screen.getByLabelText('Quote from the source')).toBe(bq);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('truncates a long quote, keeps the full text available and expands on demand', () => {
    const long = 'Родился Пётр Тестов, сын Ивана. '.repeat(10).trim();
    render(<FactQuote quote={long} />);
    const bq = screen.getByRole('blockquote');
    expect(bq.getAttribute('title')).toBe(long);
    expect(bq.className).toContain('line-clamp-2');
    const toggle = screen.getByRole('button', { name: /show full quote/i });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(screen.getByRole('blockquote').className).not.toContain('line-clamp-2');
    expect(screen.getByRole('button', { name: /show less/i }).getAttribute('aria-expanded')).toBe('true');
  });
});
