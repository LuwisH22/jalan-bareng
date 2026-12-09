import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useIsAppAdmin, useMembers, useTrip } from '../data/hooks';
import { useTripDeletion } from '../data/admin';
import type { SnapStatus } from '../data/store';
import { isManager, type Member, type Trip, type WithId } from '../data/types';
import type { Actor } from '../data/items';
import { switchAccount, signOutClean } from '../firebase/session';
import { CloudOffArt } from '../ui/art';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { useFirstAppearance, useSlidingMark } from '../ui/motion';
import { NetworkLine } from '../ui/NetworkLine';
import { HomeSkeleton, Skeleton } from '../ui/Skeleton';
import { TripDeleting, TripGone } from './DeleteTrip';

export type TripCtx = {
  tripId: string;
  trip: WithId<Trip>;
  members: WithId<Member>[];
  membersStatus: string;
  me: WithId<Member>;
  user: User;
  actor: Actor;
  isOwner: boolean;
  /** Owner, admin or editor: edits the plan. */
  canEdit: boolean;
  /** Owner or admin: runs bookings, payments and Persiapan. */
  isManager: boolean;
  nameOf: (uid: string | null | undefined) => string;
};

const Ctx = createContext<TripCtx | null>(null);

export function useTripCtx(): TripCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTripCtx outside TripShell');
  return c;
}

export function AccountMenu({ user, extra }: { user: User; extra?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const appAdmin = useIsAppAdmin(user.uid);

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [open]);

  const name = user.displayName || user.email || '';
  return (
    <div ref={ref} style={{ position: 'static' }}>
      <button
        className="account-btn"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        aria-label="Akun dan pengaturan"
      >
        <Avatar name={name} size={36} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head">
            <div style={{ fontWeight: 700 }}>{user.displayName || 'Tanpa nama'}</div>
            <div className="small muted">Masuk sebagai {user.email}</div>
          </div>
          {extra}
          {appAdmin && <Link role="menuitem" to="/admin">Admin aplikasi</Link>}
          <Link role="menuitem" to="/pengaturan">Pengaturan & notifikasi</Link>
          <Link role="menuitem" to="/?pilih=1">Semua trip</Link>
          <button role="menuitem" onClick={() => switchAccount()}>Ganti akun</button>
          <button role="menuitem" onClick={() => signOutClean()}>Keluar</button>
        </div>
      )}
    </div>
  );
}

const NAV = [
  { to: '', label: 'Home', icon: 'home' as const, end: true },
  { to: 'jadwal', label: 'Jadwal', icon: 'jadwal' as const },
  { to: 'booking', label: 'Booking', icon: 'booking' as const },
  { to: 'patungan', label: 'Patungan', icon: 'patungan' as const },
];

/**
 * The trip's main menu. The lime behind the active item is one indicator (.nav-ind, decoration only) that slides
 * to the new item; the route itself changes at once, with no page transition.
 */
function BottomNav({ tripId }: { tripId: string }) {
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const ind = useRef<HTMLSpanElement>(null);
  useSlidingMark(navRef, ind, 'a[aria-current="page"]', pathname);
  return (
    <nav ref={navRef} className="bottom-nav" aria-label="Menu utama">
      <span ref={ind} className="nav-ind" aria-hidden="true" />
      {NAV.map((n) => (
        <NavLink key={n.label} to={n.to ? `/t/${tripId}/${n.to}` : `/t/${tripId}`} end={n.end}>
          <Icon name={n.icon} />
          <span>{n.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function TripShell({ user }: { user: User }) {
  const { tripId = '' } = useParams();
  const trip = useTrip(tripId);
  const members = useMembers(tripId);
  const deletion = useTripDeletion(tripId);
  const appAdmin = useIsAppAdmin(user.uid);
  const markedDeleting = trip.data?.deleting === true;

  useEffect(() => {
    if (trip.data && !deletion && !trip.data.deleting) localStorage.setItem('jb.lastTrip', tripId);
  }, [trip.data, tripId, deletion]);

  // While a trip is being deleted its docs vanish one batch at a time: show the progress (or a way to
  // finish a stopped deletion) to the owner and app admins, and a short line to everyone else.
  if (deletion || (markedDeleting && (trip.data!.ownerUid === user.uid || appAdmin))) {
    return <TripDeleting tripId={tripId} name={deletion?.name || trip.data?.name || ''} />;
  }
  if (markedDeleting) return <TripGone />;

  // An empty answer from the local cache only means "not saved on this device", never "no access".
  const offlineEmpty =
    (trip.status === 'cache' && trip.data === null) ||
    (members.status === 'cache' && Boolean(members.data) && !members.data!.some((m) => m.uid === user.uid));
  if (offlineEmpty) return <OfflineEmpty />;

  if (trip.status === 'denied' || members.status === 'denied' || (trip.status !== 'loading' && trip.data === null)) {
    if (localStorage.getItem('jb.lastTrip') === tripId) localStorage.removeItem('jb.lastTrip');
    return <NoAccess user={user} />;
  }
  if ((!trip.data && trip.status === 'error') || (!members.data && members.status === 'error')) return <LoadError />;
  // Until the trip and its members arrive, the shell (topbar, bottom nav) is already there, around a skeleton
  // shaped like the page being opened. Same tree as below, so the shell stays put when the data comes in.
  if (!trip.data || !members.data) {
    return (
      <Ctx.Provider value={null}>
        <TripFrame tripId={tripId} user={user} status={trip.status}>
          <TripSkeleton tripId={tripId} />
        </TripFrame>
      </Ctx.Provider>
    );
  }
  const me = members.data.find((m) => m.uid === user.uid);
  if (!me) return <NoAccess user={user} />;

  const byUid = new Map(members.data.map((m) => [m.uid, m]));
  const ctx: TripCtx = {
    tripId,
    trip: trip.data,
    members: members.data,
    membersStatus: members.status,
    me,
    user,
    actor: { uid: user.uid, name: me.displayName },
    isOwner: me.role === 'owner',
    canEdit: me.role === 'owner' || me.role === 'admin' || me.role === 'editor',
    isManager: isManager(me.role),
    nameOf: (uid) => (uid ? byUid.get(uid)?.displayName ?? 'Mantan anggota' : 'Belum ada'),
  };

  return (
    <Ctx.Provider value={ctx}>
      <TripFrame
        tripId={tripId}
        user={user}
        status={trip.status}
        name={trip.data.name}
        extra={
          <>
            <Link role="menuitem" to={`/t/${tripId}/persiapan`}>{ctx.isManager ? 'Kelola persiapan' : 'Persiapan'}</Link>
            <Link role="menuitem" to={`/t/${tripId}/orang`}>Orang & undangan</Link>
            <Link role="menuitem" to={`/t/${tripId}/daftar`}>Tugas & voting</Link>
            <Link role="menuitem" to={`/t/${tripId}/album`}>Album & rekap</Link>
            {ctx.canEdit && <Link role="menuitem" to={`/t/${tripId}/atur`}>Atur trip</Link>}
          </>
        }
      >
        <Outlet />
      </TripFrame>
    </Ctx.Provider>
  );
}

/** The trip's topbar (trip switch once the name is known, account menu) and bottom nav around the page. */
function TripFrame({
  tripId,
  user,
  status,
  name,
  extra,
  children,
}: {
  tripId: string;
  user: User;
  status: SnapStatus;
  name?: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="with-rail">
      <header className="topbar">
        {name !== undefined && (
          <Link className="trip-switch" to="/?pilih=1" aria-label={`Trip aktif: ${name}. Ganti trip`}>
            <span>{name}</span>
            <Icon name="chevronDown" size={20} />
          </Link>
        )}
        <div className="spacer" />
        <AccountMenu user={user} extra={extra} />
      </header>
      <NetworkLine status={status} />
      {children}
      <BottomNav tripId={tripId} />
    </div>
  );
}

/** What the trip waits on: Home's cover and cards on Home, a list on the other pages. */
function TripSkeleton({ tripId }: { tripId: string }) {
  const home = useMatch('/t/:tripId') !== null;
  return home ? (
    <main className="app-main" style={{ paddingTop: 0 }} data-trip-loading="">
      <HomeSkeleton tripId={tripId} />
    </main>
  ) : (
    <main className="app-main" data-trip-loading="">
      <Skeleton variant="list" rows={4} />
    </main>
  );
}

function NoAccess({ user }: { user: User }) {
  return (
    <main className="auth-page">
      <div className="auth-inner">
        <h1>Kamu sudah tidak punya akses ke trip ini</h1>
        <p className="muted">
          Kamu masuk sebagai <strong>{user.email}</strong>. Mungkin pemilik trip mengeluarkan akun ini, atau trip ini memang
          untuk akun lain.
        </p>
        <div className="form">
          <Link className="btn btn-primary" to="/?pilih=1">Lihat trip saya</Link>
          <button className="btn" onClick={() => switchAccount()}>Ganti akun</button>
        </div>
      </div>
    </main>
  );
}

function LoadError() {
  const draw = useFirstAppearance('trip:load-error');
  return (
    <main className="auth-page">
      <div className="auth-inner">
        <CloudOffArt draw={draw} />
        <h1>Trip ini gagal dimuat</h1>
        <p className="muted">Ada gangguan saat mengambil data trip. Muat ulang halaman, biasanya langsung beres.</p>
        <div className="form">
          <button className="btn btn-primary" onClick={() => location.reload()}>Muat ulang</button>
          <Link className="btn" to="/?pilih=1">Lihat trip saya</Link>
        </div>
      </div>
    </main>
  );
}

function OfflineEmpty() {
  const draw = useFirstAppearance('trip:offline-empty');
  return (
    <main className="auth-page">
      <div className="auth-inner">
        <CloudOffArt draw={draw} />
        <h1>Trip ini belum tersimpan di perangkat ini</h1>
        <p className="muted">
          Kamu sedang offline. Sambungkan internet untuk membukanya. Supaya lain kali bisa dibuka tanpa sinyal, nyalakan
          “Simpan data trip di perangkat ini” di Pengaturan, di HP milikmu sendiri.
        </p>
        <div className="form">
          <button className="btn btn-primary" onClick={() => location.reload()}>Coba lagi</button>
          <Link className="btn" to="/pengaturan">Pengaturan</Link>
        </div>
      </div>
    </main>
  );
}
