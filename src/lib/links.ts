/** Returns the URL only when it is a well-formed http(s) link; user-entered links are rendered as hrefs. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function isDriveUrl(raw: string): boolean {
  const u = safeHttpUrl(raw);
  if (!u) return false;
  const host = new URL(u).hostname;
  return host === 'drive.google.com' || host === 'docs.google.com';
}

export function mapsHref(place: string, mapsUrl: string): string | null {
  const saved = safeHttpUrl(mapsUrl);
  if (saved) return saved;
  const q = place.trim();
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}
