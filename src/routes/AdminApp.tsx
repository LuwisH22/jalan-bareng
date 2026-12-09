import { useCallback, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { setCanCreateTrips, useTripDeletion } from '../data/admin';
import { useAllTrips, useIsAppAdmin, useOrganizerList, useUsersDirectory } from '../data/hooks';
import type { Trip, UserProfile, WithId } from '../data/types';
import { formatDateShort } from '../lib/time';
import { Avatar } from '../ui/Avatar';
import { StateBlock, useAction, useToast } from '../ui/feedback';
import { Skeleton } from '../ui/Skeleton';
import { DeleteTripSheet } from './DeleteTrip';
import { AccountMenu } from './TripShell';

type Account = { uid: string; name: string; email: string; canCreate: boolean; sameName: boolean };

function accountsFrom(users: WithId<UserProfile>[], organizerIds: Set<string>, me: string): Account[] {
  const byUid = new Map(users.map((u) => [u.id, u]));
  // An organizer who has not signed in since profiles were kept still needs a row, or nobody could switch them.
  const uids = new Set([...byUid.keys(), ...organizerIds]);
  const rows = [...uids].map((uid) => {
    const u = byUid.get(uid);
    return {
      uid,
      name: u?.displayName?.trim() || 'Tanpa profil',
      // Only emailLower is checked against the sign-in by the Rules, so it is the one shown.
      email: u?.emailLower || `${uid} (belum masuk lagi)`,
      canCreate: organizerIds.has(uid),
      sameName: false,
    };
  });
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.name, (count.get(r.name) ?? 0) + 1);
  for (const r of rows) r.sameName = (count.get(r.name) ?? 0) > 1;
  return rows.sort((a, b) => (a.uid === me ? -1 : b.uid === me ? 1 : a.name.localeCompare(b.name, 'id')));
}

function AccountRow({ a, me }: { a: Account; me: string }) {
  const set = useAction((on: boolean) => setCanCreateTrips(a.uid, on));
  const mine = a.uid === me;
  return (
    <li>
      <div className="row-main prep-person">
        <Avatar name={a.name} />
        <span className="grow">
          {/* Two accounts with one name: the email, which the Rules tie to the sign-in, leads. */}
          <strong>{a.sameName ? a.email : a.name}{mine ? ' (kamu)' : ''}</strong>
          <span className="small muted" style={{ display: 'block' }}>{a.sameName ? a.name : a.email}</span>
        </span>
        {mine ? (
          <span className="person-state">{a.canCreate ? 'Admin' : 'Member'}</span>
        ) : (
          // Two plain buttons, not a radiogroup: arrow keys must never save a change per keypress.
          <div className="seg" role="group" aria-label={`Hak ${a.sameName ? a.email : a.name}`} aria-busy={set.busy || undefined}>
            {([true, false] as const).map((on) => (
              <button
                key={String(on)}
                type="button"
                aria-pressed={a.canCreate === on}
                disabled={set.busy}
                onClick={() => a.canCreate !== on && void set.run(on)}
              >
                {on ? 'Admin' : 'Member'}
              </button>
            ))}
          </div>
        )}
      </div>
      {mine && <p className="hint">Akunmu sendiri tidak bisa diubah di sini.</p>}
      {set.busy && (
        <p className="small muted busy-line" role="status">
          <span className="btn-spin" aria-hidden="true" />
          Menyimpan…
        </p>
      )}
      {set.error && <p className="error-text" role="alert">{set.error}</p>}
    </li>
  );
}

function TripRow({ t, onDelete }: { t: WithId<Trip>; onDelete: () => void }) {
  const job = useTripDeletion(t.id);
  return (
    <li>
      <div className="row-main prep-due">
        <span className="grow">
          <strong>{t.name}</strong>
          <span className="small muted" style={{ display: 'block' }}>
            {[t.destination, t.startDate && `${formatDateShort(t.startDate)} sampai ${formatDateShort(t.endDate)}`, t.archived && 'Arsip']
              .filter(Boolean)
              .join(' · ')}
          </span>
          {job?.status === 'error' ? (
            <span className="error-text small" style={{ display: 'block' }}>Belum terhapus semua</span>
          ) : (job?.status === 'running' || t.deleting) && (
            <span className="small muted" style={{ display: 'block' }}>Sedang dihapus</span>
          )}
        </span>
        <button type="button" className="btn btn-sm btn-danger" onClick={onDelete} aria-label={`${t.deleting ? 'Lanjutkan hapus' : 'Hapus'} trip ${t.name}`}>
          {t.deleting ? 'Lanjutkan' : 'Hapus'}
        </button>
      </div>
    </li>
  );
}

function AdminPage({ user }: { user: User }) {
  const toast = useToast();
  const users = useUsersDirectory(true);
  const organizers = useOrganizerList(true);
  const trips = useAllTrips(true);
  const [deleting, setDeleting] = useState<WithId<Trip> | null>(null);
  const onDone = useCallback(() => {
    setDeleting(null);
    toast('Trip dihapus');
  }, [toast]);

  const organizerIds = new Set((organizers.data ?? []).map((o) => o.id));
  const accounts = accountsFrom(users.data ?? [], organizerIds, user.uid);
  const accountsStatus = users.status === 'loading' || organizers.status === 'loading' ? 'loading' : users.status === 'denied' || organizers.status === 'denied' ? 'denied' : users.status;
  const tripList = [...(trips.data ?? [])].sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));

  return (
    <>
      <header className="topbar">
        <span className="wordmark topbar-mark">Jalan Bareng</span>
        <div className="spacer" />
        <AccountMenu user={user} />
      </header>
      <main className="app-main no-nav">
        <div className="page-head">
          <h1>Admin aplikasi</h1>
          <Link to="/?pilih=1">Kembali</Link>
        </div>

        <section className="section" aria-labelledby="adm-acc-h">
          <h2 id="adm-acc-h">Akun</h2>
          <p className="hint prep-admin-hint">Admin bisa membuat trip. Member hanya ikut trip yang mengundangnya.</p>
          <StateBlock status={accountsStatus} empty={accounts.length === 0} emptyText="Belum ada akun." skeleton={<Skeleton variant="list" rows={4} />}>
            <ul className="rows">
              {accounts.map((a) => <AccountRow key={a.uid} a={a} me={user.uid} />)}
            </ul>
          </StateBlock>
        </section>

        <section className="section" aria-labelledby="adm-trip-h">
          <h2 id="adm-trip-h">Trip</h2>
          <StateBlock status={trips.status} empty={tripList.length === 0} emptyText="Belum ada trip." skeleton={<Skeleton variant="list" rows={3} />}>
            <ul className="rows">
              {tripList.map((t) => <TripRow key={t.id} t={t} onDelete={() => setDeleting(t)} />)}
            </ul>
          </StateBlock>
        </section>
      </main>
      {deleting && (
        <DeleteTripSheet
          open
          onClose={() => setDeleting(null)}
          tripId={deleting.id}
          tripName={deleting.name}
          resume={deleting.deleting === true}
          onDone={onDone}
        />
      )}
    </>
  );
}

/** App admins only (admins/{uid}); everyone else goes back to their trips. */
export function AdminApp({ user }: { user: User }) {
  const isAdmin = useIsAppAdmin(user.uid);
  if (isAdmin === null) {
    return (
      <main className="auth-page">
        <p className="loading-line">Memuat…</p>
      </main>
    );
  }
  if (!isAdmin) return <Navigate to="/" replace />;
  return <AdminPage user={user} />;
}
