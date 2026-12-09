import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { doc, getDoc, getDocFromCache, getDocFromServer } from 'firebase/firestore';
import { useProfile } from '../data/hooks';
import { setNotifyChannel } from '../data/settings';
import { getDb, isTrustedDevice, persistentCacheOn, setTrustedDevice, trustedUid } from '../firebase/app';
import {
  canPromptInstall,
  devicePlatform,
  installedThisVisit,
  onInstallPromptChange,
  openInsteadIn,
  promptInstall,
  type InstallPlatform,
} from '../lib/install';
import {
  attemptEnable,
  channelToWrite,
  isOfflineFailure,
  onboardingChecking,
  onboardingState,
  readinessFailure,
  readinessPart,
  safeNext,
  type OnboardingState,
  type OnboardingStep,
  type ReadinessPart,
} from '../onboarding/state';
import type { PushSupport } from '../push/support';
import { useAction, useToast } from '../ui/feedback';
import { CheckDraw } from '../ui/art';
import { Icon } from '../ui/Icon';
import { useFirstAppearance } from '../ui/motion';
import { Progress } from '../ui/Progress';
import { TravelLoader } from '../ui/TravelLoader';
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
  /** True until the profile has come from the server (or holds a channel) and, when needed, this device's registration has been read. */
  checking: boolean;
  /** Re-reads permission, storage and the device document. Pass true right after a successful registration. */
  refresh: (registeredNow?: boolean) => void;
  /** Why the check could not finish (the profile read errored or was denied), or null. Blocks every step. */
  failed: string | null;
  /** Which part of the check is still pending, for the loader's status line. */
  part: ReadinessPart;
  /** Coba lagi: re-subscribes the profile and re-reads the rest. */
  retry: () => void;
};

/** The loader's line for the pending part of the onboarding check. */
export function readinessStatus(part: ReadinessPart): string {
  return part === 'device' ? 'Mengecek perangkat…' : 'Mengecek akun…';
}

/**
 * What is set up for this account on this browser, derived from the profile, localStorage,
 * the notification permission and the device document. Nothing is remembered as "done".
 */
export function useOnboarding(user: User, opts: { withSupport?: boolean } = {}): Onboarding {
  const withSupport = opts.withSupport ?? false;
  const uid = user.uid;
  const [attempt, setAttempt] = useState(0);
  const profile = useProfile(uid, attempt);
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

  const retry = useCallback(() => {
    setAttempt((a) => a + 1);
    refresh();
  }, [refresh]);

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
  const readiness = { profileStatus: profile.status, channel: profile.data?.notifyChannel, deviceRegistered };
  const checking = onboardingChecking(readiness);
  const failed = readinessFailure(profile.status, profile.code);
  return { state, support, platform, standalone, checking, refresh, failed, part: readinessPart(readiness), retry };
}

type StepProps = {
  n: number;
  title: string;
  done: boolean;
  line?: string;
  /** Off in the one-step phone layout, where the card shown is always the open step. */
  showState?: boolean;
  /** Lets the phone layout move focus to this step's heading when it appears. */
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
};

function Step({ n, title, done, line, showState = true, headingRef, children }: StepProps) {
  return (
    <li className="onb-step" data-done={done || undefined}>
      <div className="onb-head">
        <span className="onb-num" aria-hidden="true">{n}</span>
        <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h2>
        {showState && <span className="onb-state">{done ? 'Selesai' : 'Belum'}</span>}
      </div>
      {line && <p className="small muted">{line}</p>}
      {!done && children}
    </li>
  );
}

/**
 * The small check beside "Langkah selesai N/M". The count the page opened at shows its check finished; when N
 * rises during this visit (a step done here) the new check draws once. Keyed by N, so re-renders and snapshots
 * never replay it; the key also keeps a later remount from drawing a count that was already seen.
 */
function CountMark({ uid, n, ready }: { uid: string; n: number; ready: boolean }) {
  // The arrival count is the first reading once the check is done, never the 0 shown while the profile is still loading.
  const [arrival, setArrival] = useState<number | null>(null);
  if (ready && arrival === null) setArrival(n);
  if (arrival === null || n === 0) return null;
  return <CountCheck key={n} uid={uid} n={n} rose={n > arrival} />;
}

function CountCheck({ uid, n, rose }: { uid: string; n: number; rose: boolean }) {
  const first = useFirstAppearance(`count:${uid}:${n}`);
  return <CheckDraw size={16} draw={first && rose} className="onb-count-check" />;
}

/** The larger check on the ready screen; mounted only there, so it draws the first time that screen shows. */
function ReadyCheck({ uid }: { uid: string }) {
  const draw = useFirstAppearance(`ready:${uid}`);
  return <CheckDraw size={56} draw={draw} className="onb-ready-check" />;
}

const PHONE_ORDER: OnboardingStep[] = ['install', 'channel', 'push', 'offline', 'done'];
const OPEN_FROM_ICON = 'Buka Jalan Bareng dari ikonnya di layar utama.';

/** How to add the app to this phone's Home Screen. Completing it is judged by standalone mode only. */
function InstallGuide({ platform, onCopyLink }: { platform: InstallPlatform; onCopyLink: () => void }) {
  const canPrompt = useSyncExternalStore(onInstallPromptChange, canPromptInstall);
  const installed = useSyncExternalStore(onInstallPromptChange, installedThisVisit);

  if (installed) {
    return <p className="notice">Sudah terpasang. {OPEN_FROM_ICON}</p>;
  }
  const elsewhere = openInsteadIn(navigator.userAgent, platform);
  if (elsewhere) {
    return (
      <>
        <p className="small">
          Browser ini tidak bisa memasang Jalan Bareng. Salin tautannya, lalu buka di {elsewhere === 'safari' ? 'Safari' : 'Chrome'}.
        </p>
        <button className="btn btn-primary btn-wide" onClick={onCopyLink}>Salin tautan</button>
        <p className="small muted">Di sana, mungkin kamu perlu masuk lagi.</p>
      </>
    );
  }
  if (platform === 'ios') {
    // Each step shows the Safari control to look for, drawn as Safari draws it, so the tile matches the screen.
    return (
      <ol className="ios-steps">
        <li>
          <span className="ios-control" aria-hidden="true"><Icon name="share" size={22} /></span>
          <span className="ios-step-text">
            <strong>Ketuk Bagikan</strong>
            <span className="small muted">
              Di bilah Safari. Tidak terlihat? Ketuk <span className="ios-dots" aria-hidden="true">•••</span><span className="visually-hidden">tombol tiga titik</span> dulu.
            </span>
          </span>
        </li>
        <li>
          <span className="ios-control" aria-hidden="true"><Icon name="addSquare" size={22} /></span>
          <span className="ios-step-text">
            <strong>Tambah ke Layar Utama</strong>
            <span className="small muted">Kalau ada Buka sebagai App Web, biarkan aktif. Lalu ketuk Tambah.</span>
          </span>
        </li>
        <li>
          <img className="ios-app-icon" src="/icon-192.png" alt="" width={44} height={44} />
          <span className="ios-step-text">
            <strong>Buka dari ikon Jalan Bareng</strong>
            <span className="small muted">Di aplikasinya, mungkin kamu perlu masuk lagi.</span>
          </span>
        </li>
      </ol>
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
      <li>Buka menu browser (⋮ atau ≡).</li>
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

  // Keduanya already counts, so only Email, Nonaktif or nothing yet is switched to Push. The saved channel
  // is read from the server first: a stale or local-only profile never narrows Keduanya. Offline the read
  // fails, nothing is written and the error says so.
  const saveChannel = useAction(async () => {
    if (state.channel) return;
    const saved = await getDocFromServer(doc(getDb(), 'users', uid));
    const channel = channelToWrite(saved.get('notifyChannel'), 'push');
    if (!channel) return;
    await setNotifyChannel(uid, channel);
    toast('Pengingat diatur ke Push');
  }, undefined, { waitForServer: true });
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
      <button className={cls('channel')} onClick={() => saveChannel.run()} disabled={saveChannel.busy || ob.checking}>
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
          <p className="small">
            {phone
              ? 'Izin notifikasi ditolak. Di Pengaturan HP, buka Notifikasi dan izinkan Jalan Bareng. Setelah itu ketuk Coba lagi.'
              : 'Izin notifikasi ditolak. Buka pengaturan situs di browser, izinkan Notifikasi, lalu ketuk Coba lagi.'}
          </p>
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
  const pushLine = phone ? 'HP akan minta izin. Pilih Izinkan.' : 'Browser akan minta izin. Pilih Izinkan.';
  const offlineLine = 'Nyalakan hanya di HP milikmu. Data dihapus saat kamu keluar.';
  const lanjut = () => navigate(safeNext(params.get('lanjut')), { replace: true });

  // A phone shows one step at a time, starting with the install; it waits for the profile so no step flashes by.
  // A failed check shows no step at all: an unread profile must not look like one without a channel.
  const waiting = ob.checking || ob.failed !== null;
  const current = phone && state.install && waiting ? null : state.step;
  // Steps run in order, so the phone counts the ones before the open step (a tab on Pasang reads 0/4).
  const phoneDone = current === null ? 0 : PHONE_ORDER.indexOf(current);
  const deskDone = [state.channel, state.push, state.offline].filter(Boolean).length;

  // When a step completes and the next one mounts, take keyboard and screen-reader focus to its heading.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef<OnboardingStep | null>(null);
  useEffect(() => {
    if (!phone || current === null) return;
    const before = shownStep.current;
    shownStep.current = current;
    if (before !== null && before !== current) headingRef.current?.focus();
  }, [phone, current]);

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
        data-step={waiting ? undefined : state.step}
      >
        <div className="page-head">
          <h1>Siapkan HP ini</h1>
        </div>
        {phone ? (
          current !== null && <Progress
            value={phoneDone}
            max={4}
            label="Langkah selesai"
            mark={<CountMark uid={uid} n={phoneDone} ready={!waiting} />}
          />
        ) : (
          !ob.failed && (
            <Progress
              value={deskDone}
              max={3}
              label="Langkah selesai"
              mark={<CountMark uid={uid} n={deskDone} ready={!ob.checking} />}
            />
          )
        )}
        {phone ? (
          <>
            {current === null && <TravelLoader status={readinessStatus(ob.part)} active={ob.checking} failed={ob.failed} onRetry={ob.retry} />}
            {current !== null && current !== 'done' && (
              <ol className="onb-steps onb-stage" key={current}>
                {current === 'install' && (
                  <Step n={1} title="Pasang Jalan Bareng" done={false} showState={false} headingRef={headingRef} line="Pasang dulu, lalu lanjutkan dari aplikasinya.">
                    <InstallGuide platform={ob.platform} onCopyLink={() => void copyLink()} />
                  </Step>
                )}
                {current === 'channel' && (
                  <Step n={2} title="Pengingat lewat Push" done={false} showState={false} headingRef={headingRef} line={channelLine}>
                    {channelBody}
                  </Step>
                )}
                {current === 'push' && (
                  <Step n={3} title="Notifikasi di HP ini" done={false} showState={false} headingRef={headingRef} line={pushLine}>
                    {pushBody}
                  </Step>
                )}
                {current === 'offline' && (
                  <Step n={4} title="Bisa dibuka tanpa sinyal" done={false} showState={false} headingRef={headingRef} line={offlineLine}>
                    {offlineBody}
                  </Step>
                )}
              </ol>
            )}
            {current === 'done' && (
              <div className="onb-stage onb-done" key="done">
                <ReadyCheck uid={uid} />
                <h2 className="onb-ready" ref={headingRef} tabIndex={-1}>
                  HP ini sudah siap.
                </h2>
                <button className="btn btn-primary btn-wide" onClick={lanjut}>
                  Lanjut
                </button>
              </div>
            )}
          </>
        ) : ob.failed ? (
          <TravelLoader status={readinessStatus(ob.part)} active={false} failed={ob.failed} onRetry={ob.retry} />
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
