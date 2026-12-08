import type { ReactNode } from 'react';
import { normalizeWhatsappGroupUrl } from '../lib/waMessage';
import { ShareStatusLine, useShareCopy } from './shareStatus';
import { Sheet } from './Sheet';

/**
 * Manual WhatsApp delivery: the phone's share sheet first, then Salin pesan and Buka grup.
 * The person presses Send in WhatsApp, so nothing here ever says the message was sent.
 * `children` sits under the preview (a second message with its own actions); `pending` holds the
 * actions while the text may still change.
 */
export function ShareSheet({
  open,
  onClose,
  title,
  text,
  groupUrl,
  previewLabel,
  shareLabel = 'Bagikan',
  copyLabel = 'Salin pesan',
  pending = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  text: string;
  groupUrl?: string | null;
  previewLabel?: string;
  shareLabel?: string;
  copyLabel?: string;
  pending?: boolean;
  children?: ReactNode;
}) {
  const { status, canShare, reset, share, copy } = useShareCopy();
  const group = groupUrl ? normalizeWhatsappGroupUrl(groupUrl) : null;

  const close = () => {
    reset();
    onClose();
  };

  return (
    <Sheet
      open={open}
      title={title}
      onClose={close}
      footer={
        <div className="share-actions">
          {canShare && (
            <button type="button" className="btn btn-primary btn-wide" disabled={pending} onClick={() => void share(text)}>
              {shareLabel}
            </button>
          )}
          <div className="share-fallbacks">
            <button type="button" className={canShare ? 'btn' : 'btn btn-primary'} disabled={pending} onClick={() => void copy(text)}>
              {copyLabel}
            </button>
            {group && (
              <a className="btn" href={group} target="_blank" rel="noreferrer">
                Buka grup
              </a>
            )}
          </div>
          <ShareStatusLine status={status} noun="pesan" />
        </div>
      }
    >
      {previewLabel ? (
        <section className="wa-message" aria-label={previewLabel}>
          <h3 className="detail-sub">{previewLabel}</h3>
          <p className="wa-preview">{text}</p>
        </section>
      ) : (
        <p className="wa-preview">{text}</p>
      )}
      {children}
    </Sheet>
  );
}
