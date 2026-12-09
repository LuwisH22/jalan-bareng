import { useState } from 'react';
import { copyText, shareStatusText, shareText, type ShareStatus } from '../lib/share';

/**
 * Share and copy with one honest status: nothing claims a message was sent, only that it was copied
 * or that the share menu did not open.
 */
export function useShareCopy() {
  const [status, setStatus] = useState<ShareStatus>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return {
    status,
    canShare,
    reset: () => setStatus(null),
    share: async (text: string) => {
      setStatus(null);
      if ((await shareText(text)) === 'unsupported') setStatus('no-share');
    },
    // Cleared first, so an earlier success never stands while this copy waits for the clipboard or after it fails.
    copy: async (text: string) => {
      setStatus(null);
      setStatus((await copyText(text)) ? 'copied' : 'copy-failed');
    },
  };
}

export function ShareStatusLine({ status, noun }: { status: ShareStatus; noun: 'pesan' | 'nomor' }) {
  return (
    <p className={status === 'copied' || status === null ? 'small' : 'error-text'} role="status">
      {shareStatusText(status, noun)}
    </p>
  );
}
