import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

const FIELD = 'input, select, textarea, [contenteditable="true"]';

/**
 * Native modal dialog: focus trap, Escape to close and inert background come from the browser.
 * The body scrolls between a fixed head and an optional footer (the save button lives there).
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
  footer,
  confirmClose,
  overlay,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Asked before Tutup, Escape or a tap outside closes the sheet; false keeps it open. */
  confirmClose?: () => boolean;
  /** Shown over the sheet's content (a ConfirmDialog); the content is inert meanwhile. */
  overlay?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const requestClose = () => {
    if (!confirmClose || confirmClose()) onClose();
  };

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Mobile keyboards cover the page without resizing it. Lift the sheet by the covered height
  // and bring the focused field back into view whenever the keyboard opens or the focus moves.
  useEffect(() => {
    const d = ref.current;
    const vv = window.visualViewport;
    if (!open || !d || !vv) return;

    const reveal = () => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && d.contains(el) && el.matches(FIELD)) {
        el.scrollIntoView({ block: 'nearest' });
      }
    };

    let last = 0;
    const update = () => {
      // Pinch zoom also shrinks the visual viewport; only a keyboard does so at scale 1.
      const covered = vv.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const kb = covered > 80 ? covered : 0;
      d.style.setProperty('--kb', `${kb}px`);
      d.toggleAttribute('data-kb-open', kb > 0);
      // Keyboards slide in over several resize events: follow the field while the covered area grows.
      if (kb > last) requestAnimationFrame(reveal);
      last = kb;
    };

    const onFocusIn = () => {
      if (d.hasAttribute('data-kb-open')) requestAnimationFrame(reveal);
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    d.addEventListener('focusin', onFocusIn);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      d.removeEventListener('focusin', onFocusIn);
      d.style.removeProperty('--kb');
      d.removeAttribute('data-kb-open');
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={footer ? 'sheet has-foot' : 'sheet'}
      aria-label={title}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        // Closed by the browser while still meant to be open: a quickly repeated Escape may close a dialog
        // without the cancel event. With work to keep, ask again and show the sheet again.
        if (openRef.current && confirmClose && !confirmClose()) {
          ref.current?.showModal();
          return;
        }
        onClose();
      }}
      onCancel={(e) => {
        if (confirmClose && !confirmClose()) e.preventDefault();
      }}
      onKeyDown={(e) => {
        // Escape is handled here, before the browser turns it into a close request: a repeated Escape
        // can otherwise close a dialog without asking (the cancel event is skipped).
        if (e.key !== 'Escape' || !confirmClose) return;
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) requestClose();
      }}
    >
      {open && (
        <>
          <div className="sheet-head" inert={Boolean(overlay)}>
            <h2>{title}</h2>
            <button type="button" className="icon-btn" onClick={requestClose} aria-label="Tutup">
              <Icon name="close" />
            </button>
          </div>
          <div className="sheet-body" inert={Boolean(overlay)}>{children}</div>
          {footer && <div className="sheet-foot" inert={Boolean(overlay)}>{footer}</div>}
          {overlay}
        </>
      )}
    </dialog>
  );
}
