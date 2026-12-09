import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { prefersReducedMotion } from './motion';

const FIELD = 'input, select, textarea, [contenteditable="true"]';

/**
 * Longest the closing slide may keep a sheet on screen: the sheet closes then even if no animationend came.
 * The slide itself is --dur-exit (180 ms, app.css), which must stay shorter than this.
 */
export const SHEET_CLOSE_FALLBACK_MS = 260;

/** Closes the dialog and puts the focus back at once (the close event comes a task later). */
function closeNow(d: HTMLDialogElement) {
  d.close();
  restoreFocus(d);
}

type Shown = { title: string; children: ReactNode; footer?: ReactNode };

/** What had the focus when a sheet opened, and the sheet that element sat in (a chooser sheet leading to a form). */
type Opener = { el: HTMLElement; within: HTMLDialogElement | null };
const openers = new WeakMap<HTMLDialogElement, Opener | null>();

/**
 * Gives the focus back to whatever opened the sheet. When that was a button inside another sheet that has
 * since closed (Tambah pengeluaran, then Isi manual), it goes to what opened that sheet instead. Leaves the
 * focus alone when something outside the sheet already took it.
 */
function restoreFocus(d: HTMLDialogElement) {
  const now = document.activeElement;
  if (now && now !== document.body && !d.contains(now)) return;
  let o = openers.get(d) ?? null;
  const usable = (el: HTMLElement) => el.isConnected && !el.closest('[inert], dialog:not([open]), dialog.is-closing');
  while (o && !usable(o.el)) o = o.within ? (openers.get(o.within) ?? null) : null;
  o?.el.focus();
}

/**
 * Native modal dialog: focus trap, Escape to close and inert background come from the browser.
 * The body scrolls between a fixed head and an optional footer (the save button lives there).
 *
 * Closing (Tutup, Escape, a tap outside, or `open` turning false after a save) asks `confirmClose` first, then
 * slides the sheet away (`is-closing`) and closes the dialog when that ends, or after SHEET_CLOSE_FALLBACK_MS.
 * The parent hears onClose at once; nothing waits for the slide. Meanwhile the sheet shows what it showed last
 * and takes no input. Opening again during the slide cancels it. With reduced motion it closes at once.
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
  // Closing starts in the same render that sees `open` turn false, so the content never unmounts in between.
  const [closing, setClosing] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    setClosing(!open && !prefersReducedMotion());
  }
  // What the sheet showed while open, kept on screen during the closing slide (the parent may already
  // have cleared it: a detail sheet's item, a form that is only rendered while open).
  const last = useRef<Shown>({ title, children, footer });
  if (open) last.current = { title, children, footer };
  const shown = open ? { title, children, footer } : last.current;

  const requestClose = () => {
    if (!confirmClose || confirmClose()) onClose();
  };

  useLayoutEffect(() => {
    openRef.current = open;
    const d = ref.current;
    if (!d) return;
    if (open) {
      // Opening again while the sheet slides away (closing turned false above): it simply stays open.
      if (!d.open) {
        const a = document.activeElement;
        openers.set(d, a instanceof HTMLElement && a !== document.body ? { el: a, within: a.closest('dialog') } : null);
        d.showModal();
      } else if (!d.contains(document.activeElement)) {
        // Reopened mid-slide: the inert content dropped the focus; put it back in the sheet as showModal would.
        d.querySelector<HTMLElement>('[autofocus], button:not([disabled]), input:not([disabled]), select, textarea')?.focus();
      }
    } else if (d.open && prefersReducedMotion()) {
      closeNow(d);
    }
  }, [open]);

  useEffect(() => {
    const d = ref.current;
    if (!closing || !d) return;
    // Already closed by the browser (a repeated Escape): nothing to slide.
    if (!d.open) {
      setClosing(false);
      return;
    }
    const finish = () => {
      if (openRef.current) return;
      setClosing(false);
      if (d.open) closeNow(d);
    };
    const onEnd = (e: AnimationEvent) => {
      if (e.target === d && e.animationName === 'sheet-out' && !e.pseudoElement) finish();
    };
    d.addEventListener('animationend', onEnd);
    const timer = setTimeout(finish, SHEET_CLOSE_FALLBACK_MS);
    return () => {
      d.removeEventListener('animationend', onEnd);
      clearTimeout(timer);
    };
  }, [closing]);

  // Mobile keyboards cover the page without resizing it. Lift the sheet by the covered height
  // and bring the focused field back into view whenever the keyboard opens or the focus moves.
  // Kept through the closing slide, so the sheet does not drop behind the keyboard as it leaves.
  const onScreen = open || closing;
  useEffect(() => {
    const d = ref.current;
    const vv = window.visualViewport;
    if (!onScreen || !d || !vv) return;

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
  }, [onScreen]);

  const inert = Boolean(overlay) || closing;
  return (
    <dialog
      ref={ref}
      className={['sheet', shown.footer && 'has-foot', closing && 'is-closing'].filter(Boolean).join(' ')}
      aria-label={shown.title}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        setClosing(false);
        // Closed by the browser while still meant to be open: a quickly repeated Escape may close a dialog
        // without the cancel event. With work to keep, ask again and show the sheet again.
        if (openRef.current && confirmClose && !confirmClose()) {
          ref.current?.showModal();
          return;
        }
        // The content went inert during the slide, which drops the focus the browser would otherwise restore.
        restoreFocus(e.currentTarget);
        onClose();
      }}
      onCancel={(e) => {
        // A close request the browser makes itself (Android back): ask first, then slide away like Tutup.
        e.preventDefault();
        if (!closing) requestClose();
      }}
      onKeyDown={(e) => {
        // Escape is handled here, before the browser turns it into a close request: a repeated Escape
        // can otherwise close a dialog without asking (the cancel event is skipped).
        if (e.key !== 'Escape') return;
        e.preventDefault();
        if (!closing) requestClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !closing) requestClose();
      }}
    >
      {onScreen && (
        <>
          <div className="sheet-head" inert={inert}>
            <h2>{shown.title}</h2>
            <button type="button" className="icon-btn" onClick={requestClose} aria-label="Tutup">
              <Icon name="close" />
            </button>
          </div>
          <div className="sheet-body" inert={inert}>{shown.children}</div>
          {shown.footer && <div className="sheet-foot" inert={inert}>{shown.footer}</div>}
          {open && overlay}
        </>
      )}
    </dialog>
  );
}
