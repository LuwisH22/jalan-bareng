import { useState } from 'react';
import { copyText, shareText } from '../lib/share';
import { normalizeWhatsappGroupUrl } from '../lib/waMessage';
import { Sheet } from './Sheet';

type Status = 'copied' | 'copy-failed' | 'no-share' | null;

const STATUS_TEXT: Record<Exclude<Status, null>, string> = {
  copied: 'Tersalin',
  'copy-failed': 'Tidak bisa menyalin otomatis. Tekan lama pesannya untuk menyalin.',
  'no-share': 'Menu bagikan tidak terbuka. Salin pesannya, lalu tempel di grup.',
};

/**
 * Manual WhatsApp delivery: the phone's share sheet first, then Salin pesan and Buka grup.
 * The person presses Send in WhatsApp, so nothing here ever says the message was sent.
 */
export function ShareSheet({
  open,
  onClose,
  title,
  text,
  groupUrl,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  text: string;
  groupUrl?: string | null;
}) {
  const [status, setStatus] = useState<Status>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const group = groupUrl ? normalizeWhatsappGroupUrl(groupUrl) : null;

  const close = () => {
    setStatus(null);
    onClose();
  };

  async function share() {
    setStatus(null);
    if ((await shareText(text)) === 'unsupported') setStatus('no-share');
  }

  async function copy() {
    setStatus((await copyText(text)) ? 'copied' : 'copy-failed');
  }

  return (
    <Sheet
      open={open}
      title={title}
      onClose={close}
      footer={
        <div className="share-actions">
          {canShare && (
            <button type="button" className="btn btn-primary btn-wide" onClick={() => void share()}>
              Bagikan
            </button>
          )}
          <div className="share-fallbacks">
            <button type="button" className={canShare ? 'btn' : 'btn btn-primary'} onClick={() => void copy()}>
              Salin pesan
            </button>
            {group && (
              <a className="btn" href={group} target="_blank" rel="noreferrer">
                Buka grup
              </a>
            )}
          </div>
          <p className={status === 'copied' || status === null ? 'small' : 'error-text'} role="status">
            {status ? STATUS_TEXT[status] : ''}
          </p>
        </div>
      }
    >
      <p className="wa-preview">{text}</p>
    </Sheet>
  );
}
