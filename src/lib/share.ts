/**
 * Manual delivery only: the phone's share sheet, or the clipboard. Neither tells us whether a
 * message reached a chat, so callers never claim it was sent.
 */

/** 'shared' once the share sheet resolves, 'cancelled' when closed, 'unsupported' otherwise. */
export async function shareText(text: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  const nav = globalThis.navigator as Navigator | undefined;
  if (typeof nav?.share !== 'function') return 'unsupported';
  try {
    await nav.share({ text });
    return 'shared';
  } catch (e) {
    return (e as { name?: string })?.name === 'AbortError' ? 'cancelled' : 'unsupported';
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
