import { describe, it, expect } from 'vitest';
import { forFamilyFeed } from '@/lib/activity/family-feed';

describe('forFamilyFeed', () => {
  it('drops email addresses from the family-visible summary', () => {
    expect(forFamilyFeed('Platform admin added Ann (ann@x.io) as viewer to Dev')).toBe('Platform admin added Ann as viewer to Dev');
    expect(forFamilyFeed('Platform admin revoked invitation to bob@x.io (editor) for Dev')).toBe('Platform admin revoked invitation (editor) for Dev');
  });
  it('leaves summaries without emails alone', () => {
    expect(forFamilyFeed('Platform admin removed Ann (editor) from Dev')).toBe('Platform admin removed Ann (editor) from Dev');
  });
});
