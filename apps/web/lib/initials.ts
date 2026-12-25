/** One or two letters to stand in for a picture of someone. */
export function getInitials(name?: string | null, email?: string | null): string {
  if (name) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length > 0) {
      const first = parts[0]?.[0] ?? '';
      const second = parts[1]?.[0] ?? '';
      const combined = `${first}${second}`.toUpperCase();
      if (combined) return combined;
    }
  }
  const local = email?.split('@')[0]?.trim();
  if (local && local[0]) return local[0].toUpperCase();
  return '?';
}
