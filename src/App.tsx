import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useAuthUser } from './firebase/session';
import { ToastProvider } from './ui/feedback';
import { UpdatePrompt } from './ui/UpdatePrompt';
import { Daftar, LupaSandi, Masuk, Verifikasi } from './routes/Auth';
import { TripList } from './routes/TripList';
import { TripShell } from './routes/TripShell';
import { Home } from './routes/Home';
import { Jadwal } from './routes/Jadwal';
import { Orang } from './routes/Orang';
import { Undangan } from './routes/Undangan';
import { TripNew, TripSettings } from './routes/TripForm';

const Booking = lazy(() => import('./routes/Booking').then((m) => ({ default: m.Booking })));
const Patungan = lazy(() => import('./routes/Patungan').then((m) => ({ default: m.Patungan })));
const Lists = lazy(() => import('./routes/Lists').then((m) => ({ default: m.Lists })));
const Album = lazy(() => import('./routes/Album').then((m) => ({ default: m.Album })));
const Pengaturan = lazy(() => import('./routes/Pengaturan').then((m) => ({ default: m.Pengaturan })));

function Splash() {
  return (
    <main className="auth-page">
      <p className="loading-line">Memuat…</p>
    </main>
  );
}

/** Private pages need a signed-in, verified account; anything else goes to Masuk with a way back. */
function Private({ children }: { children: (user: User) => ReactNode }) {
  const { user, loading } = useAuthUser();
  const location = useLocation();
  const back = encodeURIComponent(location.pathname + location.search);
  if (loading) return <Splash />;
  if (!user) return <Navigate to={`/masuk?lanjut=${back}`} replace />;
  if (!user.emailVerified) return <Navigate to={`/verifikasi?lanjut=${back}`} replace />;
  return <>{children(user)}</>;
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <UpdatePrompt />
        <Suspense fallback={<Splash />}>
          <Routes>
            <Route path="/masuk" element={<Masuk />} />
            <Route path="/daftar" element={<Daftar />} />
            <Route path="/verifikasi" element={<Verifikasi />} />
            <Route path="/lupa-sandi" element={<LupaSandi />} />
            <Route path="/" element={<Private>{(u) => <TripList user={u} />}</Private>} />
            <Route path="/trip-baru" element={<Private>{(u) => <TripNew user={u} />}</Private>} />
            <Route path="/pengaturan" element={<Private>{(u) => <Pengaturan user={u} />}</Private>} />
            <Route path="/undangan/:tripId/:inviteId" element={<Private>{(u) => <Undangan user={u} />}</Private>} />
            <Route path="/t/:tripId" element={<Private>{(u) => <TripShell user={u} />}</Private>}>
              <Route index element={<Home />} />
              <Route path="jadwal" element={<Jadwal />} />
              <Route path="booking" element={<Booking />} />
              <Route path="patungan" element={<Patungan />} />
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
