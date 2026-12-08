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

/**
 * Buka peta: an explicit saved link wins (older trips); otherwise a Maps search for the place name,
 * narrowed by the trip destination when given.
 */
export function mapsHref(place: string, mapsUrl: string, destination?: string): string | null {
  const saved = safeHttpUrl(mapsUrl);
  if (saved) return saved;
  const p = place.trim();
  if (!p) return null;
  const d = destination?.trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d ? `${p}, ${d}` : p)}`;
}
