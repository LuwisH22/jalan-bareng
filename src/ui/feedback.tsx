import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SnapStatus } from '../data/store';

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
  if (code.includes('unavailable')) return 'Koneksi terputus. Perubahan akan dikirim saat online lagi.';
  if (code.includes('failed-precondition') || code.includes('aborted')) return 'Data baru diubah orang lain. Muat ulang lalu coba lagi.';
  if (code.includes('auth/invalid-credential') || code.includes('auth/wrong-password')) return 'Email atau kata sandi salah.';
  if (code.includes('auth/user-not-found')) return 'Belum ada akun dengan email itu.';
  if (code.includes('auth/email-already-in-use')) return 'Email ini sudah punya akun. Masuk saja.';
  if (code.includes('auth/weak-password')) return 'Kata sandi minimal 6 karakter.';
  if (code.includes('auth/too-many-requests')) return 'Terlalu banyak percobaan. Tunggu sebentar.';
  if (code.includes('auth/network-request-failed')) return 'Tidak ada koneksi internet.';
  return 'Gagal menyimpan. Coba lagi.';
}

/** Async action with busy flag and a readable error, for buttons and forms. */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>, success?: string) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (...args: A) => {
      setBusy(true);
      setError(null);
      try {
        await fn(...args);
        if (success) toast(success);
        return true;
      } catch (e) {
        console.warn(e);
        setError(explainError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [fn, success, toast],
  );
  return { run, busy, error, setError };
}

export function StateBlock({
  status,
  empty,
  emptyText,
  emptyAction,
  error,
  children,
}: {
  status: SnapStatus;
  empty: boolean;
  emptyText: string;
  emptyAction?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  if (status === 'loading') return <p className="loading-line">Memuat…</p>;
  if (status === 'denied') return <p className="notice is-error">Kamu tidak punya akses ke bagian ini.</p>;
  if (status === 'error') return <p className="notice is-error">Gagal memuat{error ? `: ${error}` : ''}. Coba muat ulang halaman.</p>;
  if (empty) {
    return (
      <div className="empty">
        <p className="muted">{emptyText}</p>
        {emptyAction}
      </div>
    );
  }
  return <>{children}</>;
}
