import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
vi.mock('@/auth', () => ({ auth: vi.fn((handler: unknown) => handler) }));

const { pinRedirectToPublicOrigin } = await import('@/proxy');

describe('pinRedirectToPublicOrigin', () => {
  const original = process.env.NEXT_PUBLIC_APP_URL;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com';
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = original;
  });

  it('drops a leaked container port on our own host', () => {
    const res = pinRedirectToPublicOrigin(
      NextResponse.redirect('https://app.example.com:8080/login?x=1'),
    );
    expect(res.headers.get('location')).toBe('https://app.example.com/login?x=1');
  });

  it('leaves redirects to other hosts alone', () => {
    const res = pinRedirectToPublicOrigin(
      NextResponse.redirect('https://other.example.org:8443/cb'),
    );
    expect(res.headers.get('location')).toBe('https://other.example.org:8443/cb');
  });

  it('leaves correct redirects and non-redirects alone', () => {
    const ok = pinRedirectToPublicOrigin(NextResponse.redirect('https://app.example.com/ru'));
    expect(ok.headers.get('location')).toBe('https://app.example.com/ru');
    const next = pinRedirectToPublicOrigin(NextResponse.next());
    expect(next.headers.get('location')).toBeNull();
  });

  it('does nothing without a configured public URL', () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const res = pinRedirectToPublicOrigin(
      NextResponse.redirect('https://app.example.com:8080/login'),
    );
    expect(res.headers.get('location')).toBe('https://app.example.com:8080/login');
  });
});
