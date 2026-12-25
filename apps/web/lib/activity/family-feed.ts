/**
 * The family's own activity feed is read by every member, so the copy of a
 * platform-admin action logged there leaves out email addresses. The full
 * summary, emails included, stays in the platform audit log.
 */
export function forFamilyFeed(summary: string): string {
  return summary
    .replace(/\s*\([^()]*@[^()]*\)/g, '')
    .replace(/ to [^\s()]+@[^\s()]+/g, '');
}
