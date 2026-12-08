import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { doc, getDoc, getDocFromCache } from 'firebase/firestore';
import { useProfile } from '../data/hooks';
import { setNotifyChannel } from '../data/settings';
import { getDb, isTrustedDevice, persistentCacheOn, setTrustedDevice, trustedUid } from '../firebase/app';
import { attemptEnable, isOfflineFailure, onboardingState, safeNext, type OnboardingState } from '../onboarding/state';
import type { PushSupport } from '../push/support';
import { useAction, useToast } from '../ui/feedback';
import { Progress } from '../ui/Progress';
import { AccountMenu } from './TripShell';

const PUSH_UID_KEY = 'jb.pushUid';
const DEVICE_KEY = 'jb.deviceId';

function readPermission(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export type Onboarding = {
  state: OnboardingState;
  support: PushSupport | null;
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
  });
  const checking = profile.status === 'loading' || deviceRegistered === null;
  return { state, support, checking, refresh };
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

function IosSteps() {
  return (
    <div className="notice">
      <p><strong>Di iPhone, notifikasi jalan dari Layar Utama.</strong></p>
      <ol style={{ margin: '8px 0 0', paddingLeft: 20 }}>
        <li>Di Safari, ketuk Bagikan.</li>
        <li>Pilih Tambah ke Layar Utama.</li>
        <li>Buka Jalan Bareng dari ikon barunya, lalu lanjutkan di sini.</li>
      </ol>
    </div>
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

  const next = !state.channel ? 'channel' : !state.push ? 'push' : !state.offline ? 'offline' : null;
  const count = [state.channel, state.push, state.offline].filter(Boolean).length;
  const cls = (which: string) => (next === which ? 'btn btn-primary btn-wide' : 'btn btn-wide');

  return (
    <>
      <header className="topbar">
        <div className="spacer" />
        <AccountMenu user={user} />
      </header>
      <main className="app-main onb">
        <div className="page-head">
          <h1>Siapkan HP ini</h1>
        </div>
        <Progress value={count} max={3} label="Langkah selesai" />
        <ol className="onb-steps">
          <Step n={1} title="Pengingat lewat Push" done={state.channel} line="Pengingat trip dikirim ke HP ini.">
            <button className={cls('channel')} onClick={() => saveChannel.run()} disabled={saveChannel.busy}>
              Push
            </button>
            {saveChannel.error && <p className="error-text" role="alert">{saveChannel.error}</p>}
          </Step>

          <Step n={2} title="Notifikasi di HP ini" done={state.push} line="Browser akan minta izin. Pilih Izinkan.">
            {state.blocker === 'checking' && <p className="small muted">Memeriksa browser ini…</p>}
            {state.blocker === 'ios-install' && <IosSteps />}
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
          </Step>

          <Step n={3} title="Bisa dibuka tanpa sinyal" done={state.offline} line="Nyalakan hanya di HP milikmu. Data dihapus saat kamu keluar.">
            <button className={cls('offline')} onClick={saveOffline}>
              Simpan data trip di perangkat
            </button>
          </Step>
        </ol>
        <button
          className={state.done ? 'btn btn-primary btn-wide' : 'btn btn-wide'}
          disabled={!state.done}
          onClick={() => navigate(safeNext(params.get('lanjut')), { replace: true })}
        >
          Lanjut
        </button>
      </main>
    </>
  );
}
