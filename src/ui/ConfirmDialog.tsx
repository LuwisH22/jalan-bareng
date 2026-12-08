import { useEffect, useRef } from 'react';

/**
 * A small yes/no question over an open sheet, in place of window.confirm. Pass it as the Sheet's
 * `overlay`: it lives inside the sheet's own dialog, so there is one modal and one Escape handler, and
 * the sheet behind it is inert. The safe answer (Batal) has the focus; Escape and a tap outside cancel.
 * Focus goes back where it was when it closes.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    cancel.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <div
      className="confirm-layer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-t" aria-describedby="confirm-dialog-m">
        <h2 id="confirm-dialog-t">{title}</h2>
        <p id="confirm-dialog-m">{message}</p>
        <div className="confirm-actions">
          <button ref={cancel} type="button" className="btn" onClick={onCancel}>Batal</button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
