import { useEffect, useState } from 'react';
import type { SnapStatus } from '../data/store';
import { persistentCacheOn } from '../firebase/app';

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * One line under the header that says whether what you see is live.
 * Silent when everything is live; speaks up for offline, cached, pending and reconnecting.
 */
export function NetworkLine({ status }: { status: SnapStatus }) {
  const online = useOnline();
  const [wasOffline, setWasOffline] = useState(false);

  useEffect(() => {
    if (!online) setWasOffline(true);
  }, [online]);
  useEffect(() => {
    if (online && wasOffline && status === 'live') {
      const t = setTimeout(() => setWasOffline(false), 2500);
      return () => clearTimeout(t);
    }
  }, [online, wasOffline, status]);

  let text: string | null = null;
  if (!online) {
    text = persistentCacheOn
      ? 'Offline. Kamu melihat data terakhir yang tersimpan di perangkat ini. Perubahan dikirim saat online.'
      : 'Offline. Perubahan dikirim saat sinyal kembali. Perangkat ini tidak menyimpan data trip, jadi perubahan yang belum terkirim hilang kalau aplikasi ditutup.';
  } else if (status === 'pending') {
    text = 'Menyimpan perubahan…';
  } else if (status === 'cache') {
    text = 'Menyambung ulang. Data mungkin belum terbaru.';
  } else if (wasOffline) {
    text = 'Tersambung lagi.';
  }
  if (!text) return null;
  return (
    <div className="statusline" role="status" aria-live="polite">
      {text}
    </div>
  );
}
