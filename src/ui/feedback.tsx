import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SnapStatus } from '../data/store';
import { persistentCacheOn } from '../firebase/app';
import { settleOrQueue } from '../lib/queued';
import { failedStateArt } from '../lib/stateArt';
import { CheckDraw, CloudOffArt, ReceiptArt, RouteArt, TicketArt } from './art';
import { Icon } from './Icon';
import { useFirstAppearance } from './motion';

/** 'saved': the server has it (a check draws once). 'queued': kept on this device for now (a clock). */
export type ToastKind = 'saved' | 'queued';
export type ToastApi = (message: string, opts?: { kind?: ToastKind }) => void;
const ToastContext = createContext<ToastApi>(() => undefined);

type Shown = { id: number; message: string; kind?: ToastKind };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null);
  // Each toast gets its own id, so the same text again restarts the timer and draws its check again.
  const show = useCallback<ToastApi>((message, opts) => setShown((prev) => ({ id: (prev?.id ?? 0) + 1, message, kind: opts?.kind })), []);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 3500);
    return () => clearTimeout(t);
  }, [shown]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" role="status">
        {shown && (
          <div key={shown.id} className={shown.kind ? 'toast has-icon' : 'toast'}>
            {shown.kind === 'saved' && <CheckDraw size={20} draw />}
            {shown.kind === 'queued' && (
              <span className="toast-clock">
                <Icon name="clock" size={18} />
              </span>
            )}
            {shown.message}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

/** Maps Firestore errors to something a person can act on. */
export function explainError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code.includes('permission-denied')) return 'Kamu tidak punya izin untuk perubahan ini.';
  if (code.includes('unavailable')) return 'Koneksi terputus. Coba lagi saat online.';
  if (code.includes('failed-precondition') || code.includes('aborted')) return 'Data baru diubah orang lain. Muat ulang lalu coba lagi.';
  if (code.includes('auth/invalid-credential') || code.includes('auth/wrong-password')) return 'Email atau kata sandi salah.';
  if (code.includes('auth/user-not-found')) return 'Belum ada akun dengan email itu.';
  if (code.includes('auth/email-already-in-use')) return 'Email ini sudah punya akun. Masuk saja.';
  if (code.includes('auth/weak-password')) return 'Kata sandi minimal 6 karakter.';
  if (code.includes('auth/too-many-requests')) return 'Terlalu banyak percobaan. Tunggu sebentar.';
  if (code.includes('auth/network-request-failed')) return 'Tidak ada koneksi internet.';
  return 'Gagal menyimpan. Coba lagi.';
}

/**
 * Waits briefly for a Firestore write. Offline the write never resolves, so after a few seconds
 * it is treated as kept on the device: the caller carries on, a toast says so, and a later
 * rejection still reaches the person as a toast.
 */
export function useQueuedWrite() {
  const toast = useToast();
  return useCallback(
    async (write: Promise<unknown>) => {
      const r = await settleOrQueue(write, (e) => {
        console.warn(e);
        toast(`Perubahan tadi gagal terkirim. ${explainError(e)}`);
      });
      if (r === 'queued') {
        toast(
          persistentCacheOn
            ? 'Tersimpan di perangkat ini, dikirim saat sinyal kembali'
            : 'Disimpan sementara, dikirim saat sinyal kembali. Jangan tutup aplikasi dulu.',
          { kind: 'queued' },
        );
      }
      return r;
    },
    [toast],
  );
}

/**
 * Async action with busy flag and a readable error, for buttons and forms. run() resolves 'saved' (the
 * server has it) or 'queued' (kept offline), both truthy, or false when it failed; do follow-up steps
 * (close, clear) on that result, not inside fn. Pass waitForServer for actions that need a real answer (permissions, tokens), and
 * kind: 'saved' for the saves whose toast carries the check (only once the server has the write).
 */
export function useAction<A extends unknown[]>(
  fn: (...args: A) => Promise<unknown>,
  success?: string,
  opts?: { waitForServer?: boolean; kind?: ToastKind },
) {
  const toast = useToast();
  const queued = useQueuedWrite();
  const wait = opts?.waitForServer ?? false;
  const kind = opts?.kind;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (...args: A): Promise<'saved' | 'queued' | false> => {
      setBusy(true);
      setError(null);
      try {
        const write = fn(...args);
        const r = wait ? await write.then(() => 'saved' as const) : await queued(write);
        if (r === 'saved' && success) toast(success, kind ? { kind } : undefined);
        return r;
      } catch (e) {
        console.warn(e);
        setError(explainError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [fn, success, toast, queued, wait, kind],
  );
  return { run, busy, error, setError };
}

/**
 * A save button's label: `idle`, or a spinner and `busyText` while saving. Both sit in one grid cell, so the
 * button is as wide as the wider of the two and does not change width when it turns busy. The one not shown
 * is hidden from screen readers too.
 */
export function SaveLabel({ busy, idle, busyText = 'Menyimpan…' }: { busy: boolean; idle: ReactNode; busyText?: string }) {
  return (
    <span className="save-label" data-busy={busy || undefined}>
      <span className="save-idle" aria-hidden={busy || undefined}>{idle}</span>
      <span className="save-busy" aria-hidden={!busy || undefined}>
        <span className="btn-spin" aria-hidden="true" />
        {busyText}
      </span>
    </span>
  );
}

type StateArtKind = 'ticket' | 'route' | 'receipt' | 'off';

/** The drawing for an empty or failed state; it strokes in the first time its key shows in this page load. */
function StateArt({ kind, appearKey }: { kind: StateArtKind; appearKey: string }) {
  const draw = useFirstAppearance(appearKey);
  if (kind === 'ticket') return <TicketArt draw={draw} />;
  if (kind === 'route') return <RouteArt draw={draw} />;
  if (kind === 'receipt') return <ReceiptArt draw={draw} />;
  return <CloudOffArt draw={draw} />;
}

export function StateBlock({
  status,
  empty,
  emptyText,
  emptyAction,
  illustration,
  skeleton,
  error,
  children,
}: {
  status: SnapStatus;
  empty: boolean;
  emptyText: string;
  emptyAction?: ReactNode;
  illustration?: 'ticket' | 'route' | 'receipt';
  /** Shown instead of the Memuat… line while loading: a `Skeleton` shaped like the content. */
  skeleton?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  if (status === 'loading') return skeleton ?? <p className="loading-line">Memuat…</p>;
  if (status === 'denied' || status === 'error') {
    return (
      <div className="empty is-failed">
        {failedStateArt(status) === 'off' && <StateArt kind="off" appearKey={`state:${status}`} />}
        {status === 'denied' ? (
          <p className="notice is-error">Kamu tidak punya akses ke bagian ini.</p>
        ) : (
          <p className="notice is-error">Gagal memuat{error ? `: ${error}` : ''}. Coba muat ulang halaman.</p>
        )}
      </div>
    );
  }
  if (empty) {
    return (
      <div className="empty">
        {illustration && <StateArt kind={illustration} appearKey={`empty:${illustration}:${emptyText}`} />}
        <p className="muted">{emptyText}</p>
        {emptyAction}
      </div>
    );
  }
  return <>{children}</>;
}
