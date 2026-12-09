import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SnapStatus } from '../data/store';
import { persistentCacheOn } from '../firebase/app';
import { settleOrQueue } from '../lib/queued';
import { CloudOffArt, ReceiptArt, RouteArt, TicketArt } from './art';
import { useFirstAppearance } from './motion';

type ToastApi = (message: string) => void;
const ToastContext = createContext<ToastApi>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const show = useCallback((m: string) => setMessage(m), []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 3500);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" role="status">
        {message && <div className="toast">{message}</div>}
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
        toast(persistentCacheOn
          ? 'Tersimpan di perangkat ini, dikirim saat sinyal kembali'
          : 'Disimpan sementara, dikirim saat sinyal kembali. Jangan tutup aplikasi dulu.');
      }
      return r;
    },
    [toast],
  );
}

/**
 * Async action with busy flag and a readable error, for buttons and forms. run() resolves true
 * once the write is saved or queued offline, so do follow-up steps (close, clear) on that result,
 * not inside fn. Pass waitForServer for actions that need a real answer (permissions, tokens).
 */
export function useAction<A extends unknown[]>(
  fn: (...args: A) => Promise<unknown>,
  success?: string,
  opts?: { waitForServer?: boolean },
) {
  const toast = useToast();
  const queued = useQueuedWrite();
  const wait = opts?.waitForServer ?? false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (...args: A) => {
      setBusy(true);
      setError(null);
      try {
        const write = fn(...args);
        const r = wait ? await write.then(() => 'saved' as const) : await queued(write);
        if (r === 'saved' && success) toast(success);
        return true;
      } catch (e) {
        console.warn(e);
        setError(explainError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [fn, success, toast, queued, wait],
  );
  return { run, busy, error, setError };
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
  error,
  children,
}: {
  status: SnapStatus;
  empty: boolean;
  emptyText: string;
  emptyAction?: ReactNode;
  illustration?: 'ticket' | 'route' | 'receipt';
  error?: string;
  children: ReactNode;
}) {
  if (status === 'loading') return <p className="loading-line">Memuat…</p>;
  if (status === 'denied' || status === 'error') {
    return (
      <div className="empty is-failed">
        <StateArt kind="off" appearKey={`state:${status}`} />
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
