import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { doc, getDoc, getDocFromCache } from 'firebase/firestore';
import { useProfile } from '../data/hooks';
import { setNotifyChannel } from '../data/settings';
import { getDb, isTrustedDevice, persistentCacheOn, setTrustedDevice, trustedUid } from '../firebase/app';
import {
  canPromptInstall,
  devicePlatform,
  installedThisVisit,
  isIosOtherBrowser,
  onInstallPromptChange,
  promptInstall,
  type InstallPlatform,
} from '../lib/install';
import { attemptEnable, isOfflineFailure, onboardingState, safeNext, type OnboardingState } from '../onboarding/state';
import type { PushSupport } from '../push/support';
import { useAction, useToast } from '../ui/feedback';
import { Progress } from '../ui/Progress';
import { useStandalone } from '../ui/useStandalone';
import { AccountMenu } from './TripShell';

const PUSH_UID_KEY = 'jb.pushUid';
const DEVICE_KEY = 'jb.deviceId';

function readPermission(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export type Onboarding = {
  state: OnboardingState;
  support: PushSupport | null;
  platform: InstallPlatform;
  standalone: boolean;
  /** True until the profile and, when needed, this device's registration have been read. */
  checking: boolean;
  /** Re-reads permission, storage and the device document. Pass true right after a successful registration. */
  refresh: (registeredNow?: boolean) => void;
};

/**
 * What is set up for this account on this browser, derived from the profile, localStorage,
 * the notification permission and the device document. Nothing is remembered as "done".
 */
export function useOnboarding(user: User, opts: { withSupport?: boolean } = {}): Onboarding {
  const withSupport = opts.withSupport ?? false;
  const uid = user.uid;
  const profile = useProfile(uid);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [tick, setTick] = useState(0);
  const [read, setRead] = useState<boolean | null>(null);
  const standalone = useStandalone();
  const platform = devicePlatform(navigator.userAgent, navigator.maxTouchPoints);

  const permission = readPermission();
  const pushUid = localStorage.getItem(PUSH_UID_KEY);
  const needsRead = permission === 'granted' && pushUid === uid;

  useEffect(() => {
    if (!withSupport) return;
    let live = true;
    void import('../push/push').then((m) => m.pushSupport()).then((s) => live && setSupport(s));
    return () => {
      live = false;
    };
  }, [withSupport, tick]);

  useEffect(() => {
    if (!needsRead) return;
    let live = true;
    const id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      void Promise.resolve().then(() => live && setRead(false));
      return () => {
        live = false;
      };
    }
    const ref = doc(getDb(), 'users', uid, 'devices', id);
    const cached = isTrustedDevice(uid) && persistentCacheOn;
    const fromServer = () =>
      getDoc(ref)
        .then((s) => live && setRead(s.exists()))
        // Only a connectivity failure keeps an already set-up phone open; a denial or other error does not.
        .catch((e) => live && setRead(cached && isOfflineFailure(e, navigator.onLine)));
    if (cached) {
      // A set-up phone decides from its own cache at once, then the server confirms in the background.
      getDocFromCache(ref).then(
        (s) => {
          if (live && s.exists()) setRead(true);
          void fromServer();
        },
        () => void fromServer(),
      );
    } else {
      void fromServer();
    }
    return () => {
      live = false;
    };
  }, [uid, needsRead, tick]);

  useEffect(() => {
    if (!withSupport || !('permissions' in navigator)) return;
    let status: PermissionStatus | null = null;
    const onChange = () => setTick((t) => t + 1);
    navigator.permissions
      .query({ name: 'notifications' })
      .then((s) => {
        status = s;
        s.addEventListener('change', onChange);
      })
      .catch(() => undefined);
    return () => status?.removeEventListener('change', onChange);
  }, [withSupport]);

  const refresh = useCallback((registeredNow?: boolean) => {
    if (registeredNow !== undefined) setRead(registeredNow);
    setTick((t) => t + 1);
  }, []);

  const deviceRegistered = needsRead ? read : false;
  const state = onboardingState({
    uid,
    channel: profile.data?.notifyChannel,
    support: withSupport ? support : 'ok',
    permission,
    pushUid,
    deviceRegistered,
    trustedUid: trustedUid(),
    persistentCacheOn,
    platform,
    standalone,
  });
  const checking = profile.status === 'loading' || deviceRegistered === null;
  return { state, support, platform, standalone, checking, refresh };
}

function Step({ n, title, done, line, children }: { n: number; title: string; done: boolean; line?: string; children?: ReactNode }) {
  return (
    <li className="onb-step" data-done={done || undefined}>
      <div className="onb-head">
        <span className="onb-num" aria-hidden="true">{n}</span>
        <h2>{title}</h2>
        <span className="onb-state">{done ? 'Selesai' : 'Belum'}</span>
      </div>
      {line && <p className="small muted">{line}</p>}
      {!done && children}
    </li>
  );
}

const OPEN_FROM_ICON = 'Buka Jalan Bareng dari ikonnya di layar utama.';

/** How to add the app to this phone's Home Screen. Completing it is judged by standalone mode only. */
function InstallGuide({ platform, onCopyLink }: { platform: InstallPlatform; onCopyLink: () => void }) {
  const canPrompt = useSyncExternalStore(onInstallPromptChange, canPromptInstall);
  const installed = useSyncExternalStore(onInstallPromptChange, installedThisVisit);

  if (installed) {
    return <p className="notice">Sudah terpasang. {OPEN_FROM_ICON}</p>;
  }
  if (platform === 'ios') {
    const steps = (
      <ol className="onb-list">
        <li>Di Safari, ketuk Bagikan.</li>
        <li>Pilih Tambah ke Layar Utama, lalu Tambah.</li>
        <li>{OPEN_FROM_ICON}</li>
      </ol>
    );
    return (
      <>
        {isIosOtherBrowser(navigator.userAgent) ? (
          <>
            <p className="small">Di iPhone, pasang lewat Safari. Salin tautan ini, lalu buka di Safari.</p>
            <button className="btn btn-primary btn-wide" onClick={onCopyLink}>Salin tautan</button>
            {steps}
          </>
        ) : (
          steps
        )}
        <p className="small muted">Di aplikasinya, mungkin kamu perlu masuk lagi.</p>
      </>
    );
  }
  if (canPrompt) {
    return (
      <>
        {/* The prompt can be used once; the button goes away with it, and a dismissal brings the menu steps. */}
        <button className="btn btn-primary btn-wide" onClick={() => void promptInstall().catch(() => undefined)}>
          Pasang
        </button>
        <p className="small muted">Setelah terpasang, buka Jalan Bareng dari ikonnya di layar utama.</p>
      </>
    );
  }
  return (
    <ol className="onb-list">
      <li>Ketuk menu ⋮ di pojok kanan atas browser.</li>
      <li>Pilih Instal aplikasi atau Tambahkan ke layar utama.</li>
      <li>{OPEN_FROM_ICON}</li>
    </ol>
  );
}

export function Mulai({ user }: { user: User }) {
  const uid = user.uid;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const toast = useToast();
  const ob = useOnboarding(user, { withSupport: true });
  const { state } = ob;
  const [asked, setAsked] = useState(false);

  // Keduanya already counts, so only Email, Nonaktif or nothing yet is switched to Push.
  const saveChannel = useAction(async () => {
    if (!state.channel) await setNotifyChannel(uid, 'push');
  }, 'Pengingat diatur ke Push');
  const enable = useAction(async () => {
    const { enablePush, PushDenied } = await import('../push/push');
    const result = await attemptEnable(() => enablePush(uid), (e) => e instanceof PushDenied);
    if (result === 'registered') {
      setAsked(false);
      ob.refresh(true);
      toast('Notifikasi aktif di perangkat ini');
    } else {
      setAsked(true);
      ob.refresh();
    }
  }, undefined, { waitForServer: true });

  function saveOffline() {
    // The offline cache is chosen when the app starts, so apply by reloading.
    setTrustedDevice(uid, true);
    location.reload();
  }

  async function copyLink() {
    try {
      // Keep the target (an invite link, say) so the other browser finishes on the same page.
      const target = safeNext(params.get('lanjut'));
      await navigator.clipboard.writeText(target === '/' ? location.href : location.origin + target);
      toast('Tautan disalin');
    } catch {
      toast('Tautan tidak bisa disalin. Salin dari bilah alamat.');
    }
  }

  const phone = ob.platform !== 'desktop';
  const next = !state.channel ? 'channel' : !state.push ? 'push' : !state.offline ? 'offline' : null;
  const cls = (which: string) => (phone || next === which ? 'btn btn-primary btn-wide' : 'btn btn-wide');

  const channelBody = (
    <>
      <button className={cls('channel')} onClick={() => saveChannel.run()} disabled={saveChannel.busy}>
        Push
      </button>
      {saveChannel.error && <p className="error-text" role="alert">{saveChannel.error}</p>}
    </>
  );
  const pushBody = (
    <>
      {state.blocker === 'checking' && <p className="small muted">Memeriksa browser ini…</p>}
      {state.blocker === 'ios-install' && <InstallGuide platform="ios" onCopyLink={() => void copyLink()} />}
      {state.blocker === 'not-configured' && <p className="small">Notifikasi belum disiapkan di aplikasi ini.</p>}
      {state.blocker === 'unsupported' && (
        <>
          <p className="small">Browser ini tidak bisa menerima notifikasi. Buka tautan ini di Chrome atau Safari.</p>
          <button className="btn btn-wide" onClick={() => void copyLink()}>Salin tautan</button>
        </>
      )}
      {state.blocker === 'denied' && (
        <>
          <p className="small">Izin notifikasi ditolak. Buka pengaturan situs di browser, izinkan Notifikasi, lalu ketuk Coba lagi.</p>
          <button className="btn btn-wide" onClick={() => ob.refresh()}>Coba lagi</button>
        </>
      )}
      {state.blocker === null && (
        <>
          {asked && <p className="small">Izin belum diberikan. Ketuk lagi, lalu pilih Izinkan.</p>}
          <button className={cls('push')} onClick={() => enable.run()} disabled={enable.busy}>
            {enable.busy ? 'Meminta izin…' : 'Aktifkan di perangkat ini'}
          </button>
          {enable.error && <p className="error-text" role="alert">{enable.error}</p>}
        </>
      )}
    </>
  );
  const offlineBody = (
    <button className={cls('offline')} onClick={saveOffline}>
      Simpan data trip di perangkat
    </button>
  );
  const channelLine = 'Pengingat trip dikirim ke HP ini.';
  const pushLine = 'Browser akan minta izin. Pilih Izinkan.';
  const offlineLine = 'Nyalakan hanya di HP milikmu. Data dihapus saat kamu keluar.';
  const lanjut = () => navigate(safeNext(params.get('lanjut')), { replace: true });

  // A phone shows one step at a time, starting with the install; it waits for the profile so no step flashes by.
  const current = phone && state.install && ob.checking ? null : state.step;
  const counted = phone ? [state.install, state.channel, state.push, state.offline] : [state.channel, state.push, state.offline];

  return (
    <>
      <header className="topbar">
        <div className="spacer" />
        <AccountMenu user={user} />
      </header>
      <main
        className="app-main onb"
        data-platform={ob.platform}
        data-standalone={ob.standalone}
        data-step={ob.checking ? undefined : state.step}
      >
        <div className="page-head">
          <h1>Siapkan HP ini</h1>
        </div>
        <Progress value={counted.filter(Boolean).length} max={counted.length} label="Langkah selesai" />
        {phone ? (
          <>
            {current === null && <p className="loading-line">Memuat…</p>}
            {current !== null && current !== 'done' && (
              <ol className="onb-steps">
                {current === 'install' && (
                  <Step n={1} title="Pasang Jalan Bareng" done={false} line="Pasang dulu, lalu lanjutkan dari aplikasinya.">
                    <InstallGuide platform={ob.platform} onCopyLink={() => void copyLink()} />
                  </Step>
                )}
                {current === 'channel' && (
                  <Step n={2} title="Pengingat lewat Push" done={false} line={channelLine}>
                    {channelBody}
                  </Step>
                )}
                {current === 'push' && (
                  <Step n={3} title="Notifikasi di HP ini" done={false} line={pushLine}>
                    {pushBody}
                  </Step>
                )}
                {current === 'offline' && (
                  <Step n={4} title="Bisa dibuka tanpa sinyal" done={false} line={offlineLine}>
                    {offlineBody}
                  </Step>
                )}
              </ol>
            )}
            {current === 'done' && (
              <>
                <p>HP ini sudah siap.</p>
                <button className="btn btn-primary btn-wide" onClick={lanjut}>
                  Lanjut
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <ol className="onb-steps">
              <Step n={1} title="Pengingat lewat Push" done={state.channel} line={channelLine}>
                {channelBody}
              </Step>
              <Step n={2} title="Notifikasi di HP ini" done={state.push} line={pushLine}>
                {pushBody}
              </Step>
              <Step n={3} title="Bisa dibuka tanpa sinyal" done={state.offline} line={offlineLine}>
                {offlineBody}
              </Step>
            </ol>
            <button className={state.done ? 'btn btn-primary btn-wide' : 'btn btn-wide'} disabled={!state.done} onClick={lanjut}>
              Lanjut
            </button>
          </>
        )}
      </main>
    </>
  );
}
