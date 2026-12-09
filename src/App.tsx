import { lazy, Suspense, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useAuthUser } from './firebase/session';
import { ToastProvider } from './ui/feedback';
import { TravelLoader } from './ui/TravelLoader';
import { UpdatePrompt } from './ui/UpdatePrompt';
import { Daftar, LupaSandi, Masuk, Verifikasi } from './routes/Auth';
import { TripList } from './routes/TripList';
import { AccountMenu, TripShell } from './routes/TripShell';
import { Home } from './routes/Home';
import { Jadwal } from './routes/Jadwal';
import { Orang } from './routes/Orang';
import { Undangan } from './routes/Undangan';
import { TripNew, TripSettings } from './routes/TripForm';
import { Mulai, readinessStatus, useOnboarding } from './routes/Mulai';
import { readinessPassed } from './onboarding/state';

const Booking = lazy(() => import('./routes/Booking').then((m) => ({ default: m.Booking })));
const Patungan = lazy(() => import('./routes/Patungan').then((m) => ({ default: m.Patungan })));
const Lists = lazy(() => import('./routes/Lists').then((m) => ({ default: m.Lists })));
const Album = lazy(() => import('./routes/Album').then((m) => ({ default: m.Album })));
const Persiapan = lazy(() => import('./routes/Persiapan').then((m) => ({ default: m.Persiapan })));
const Pengaturan = lazy(() => import('./routes/Pengaturan').then((m) => ({ default: m.Pengaturan })));
const AdminApp = lazy(() => import('./routes/AdminApp').then((m) => ({ default: m.AdminApp })));

/**
 * A full-page wait. Only the onboarding check passes onRetry, which brings the slow line and Coba lagi.
 * `account`: a topbar with the account menu over it (Ganti akun, Keluar), a way out of a failed check.
 */
function Splash({ status, failed, onRetry, account }: { status: string; failed?: string | null; onRetry?: () => void; account?: User }) {
  return (
    <>
      {account && (
        <header className="topbar is-over">
          <div className="spacer" />
          <AccountMenu user={account} />
        </header>
      )}
      <main className="splash">
        <TravelLoader status={status} active={!failed} failed={failed} onRetry={onRetry} />
      </main>
    </>
  );
}

/** Private pages need a signed-in, verified account; anything else goes to Masuk with a way back. */
function Onboarded({ user, children }: { user: User; children: ReactNode }) {
  const location = useLocation();
  const ob = useOnboarding(user);
  // Once the check has passed here, a later profile error keeps the open page instead of the failed splash.
  const [passed, setPassed] = useState(false);
  const nowPassed = readinessPassed(passed, { checking: ob.checking, failed: ob.failed !== null });
  if (nowPassed !== passed) setPassed(nowPassed);
  const failed = nowPassed ? null : ob.failed;
  // Once the check has failed here, the account menu stays over the splash, through Coba lagi too.
  const [hadFailure, setHadFailure] = useState(false);
  if (failed && !hadFailure) setHadFailure(true);
  // One Splash for both, so a failed check and its retry keep the same loader on screen.
  if (ob.checking || failed) {
    return <Splash status={readinessStatus(ob.part)} failed={failed} onRetry={ob.retry} account={hadFailure ? user : undefined} />;
  }
  if (!ob.state.done) {
    // Keyed by the location so a late navigate elsewhere (the verify screen) cannot leave this redirect spent.
    return <Navigate key={location.key} to={`/mulai?lanjut=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  return <>{children}</>;
}

/** Every private page except /mulai also needs this account to have finished onboarding on this device. */
function Private({ children, onboarding = true }: { children: (user: User) => ReactNode; onboarding?: boolean }) {
  const { user, loading } = useAuthUser();
  const location = useLocation();
  const back = encodeURIComponent(location.pathname + location.search);
  if (loading) return <Splash status="Mengecek akun…" />;
  if (!user) return <Navigate to={`/masuk?lanjut=${back}`} replace />;
  if (!user.emailVerified) return <Navigate to={`/verifikasi?lanjut=${back}`} replace />;
  if (!onboarding) return <>{children(user)}</>;
  return <Onboarded user={user}>{children(user)}</Onboarded>;
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <UpdatePrompt />
        <Suspense fallback={<Splash status="Membuka halaman…" />}>
          <Routes>
            <Route path="/masuk" element={<Masuk />} />
            <Route path="/daftar" element={<Daftar />} />
            <Route path="/verifikasi" element={<Verifikasi />} />
            <Route path="/lupa-sandi" element={<LupaSandi />} />
            <Route path="/mulai" element={<Private onboarding={false}>{(u) => <Mulai user={u} />}</Private>} />
            <Route path="/" element={<Private>{(u) => <TripList user={u} />}</Private>} />
            <Route path="/trip-baru" element={<Private>{(u) => <TripNew user={u} />}</Private>} />
            <Route path="/pengaturan" element={<Private>{(u) => <Pengaturan user={u} />}</Private>} />
            <Route path="/admin" element={<Private>{(u) => <AdminApp user={u} />}</Private>} />
            <Route path="/undangan/:tripId/:inviteId" element={<Private>{(u) => <Undangan user={u} />}</Private>} />
            <Route path="/t/:tripId" element={<Private>{(u) => <TripShell user={u} />}</Private>}>
              <Route index element={<Home />} />
              <Route path="jadwal" element={<Jadwal />} />
              <Route path="booking" element={<Booking />} />
              <Route path="patungan" element={<Patungan />} />
              <Route path="persiapan" element={<Persiapan />} />
              <Route path="orang" element={<Orang />} />
              <Route path="daftar" element={<Lists />} />
              <Route path="album" element={<Album />} />
              <Route path="atur" element={<TripSettings />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ToastProvider>
    </BrowserRouter>
  );
}
