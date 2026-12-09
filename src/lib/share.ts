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

export type ShareStatus = 'copied' | 'copy-failed' | 'no-share' | null;

/**
 * The status line under share and copy buttons; `noun` names what is shared (pesan, or nomor: always an
 * account number). 'copied' is set only once the clipboard said yes.
 */
export function shareStatusText(status: ShareStatus, noun: 'pesan' | 'nomor'): string {
  if (status === 'copied') return noun === 'nomor' ? 'Nomor rekening disalin' : 'Tersalin';
  if (status === 'copy-failed') {
    return noun === 'nomor' ? 'Tidak bisa menyalin. Tekan lama nomornya untuk menyalin.' : 'Tidak bisa menyalin otomatis. Tekan lama pesannya untuk menyalin.';
  }
  if (status === 'no-share') return `Menu bagikan tidak terbuka. Salin ${noun}nya, lalu tempel di grup.`;
  return '';
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
