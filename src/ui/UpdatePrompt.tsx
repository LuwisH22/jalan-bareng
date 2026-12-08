import { useEffect, useRef, useState } from 'react';

/**
 * Registers the service worker and asks before switching to a new version,
 * so nobody loses a half-filled form to a silent reload.
 */
export function UpdatePrompt() {
  const [ready, setReady] = useState(false);
  const update = useRef<((reload?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      update.current = registerSW({
        onNeedRefresh: () => setReady(true),
        onRegisteredSW: (_url, reg) => {
          // Check for a new version when the app comes back to the foreground.
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void reg?.update();
          });
        },
      });
    });
  }, []);

  if (!ready) return null;
  return (
    <div className="update-bar" role="status">
      <span>Versi baru sudah siap.</span>
      <button className="btn btn-sm btn-primary" onClick={() => update.current?.(true)}>Muat ulang</button>
      <button className="btn btn-sm" onClick={() => setReady(false)}>Nanti</button>
    </div>
  );
}
