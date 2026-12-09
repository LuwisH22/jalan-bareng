import { Link, Navigate, useSearchParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useCoverPhoto } from '../data/media';
import { useIsAppAdmin, useMyMemberships, useOrganizer, usePendingInvites, useTrip } from '../data/hooks';
import { tripIdFromPath, type Member, type WithId } from '../data/types';
import { normalizeEmail } from '../lib/email';
import { safeHttpUrl } from '../lib/links';
import { formatDateShort } from '../lib/time';
import { StateBlock } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { ROLE_LABEL } from './Orang';
import { AccountMenu } from './TripShell';

/** Who may finish a deletion: the trip's owner and app admins. Others never see a trip being deleted. */
type Viewer = { uid: string; appAdmin: boolean };

function TripRow({ m, viewer }: { m: WithId<Member>; viewer: Viewer }) {
  const tripId = tripIdFromPath(m.path);
  const trip = useTrip(tripId);
  const t = trip.data;
  // One cover fetch per visible card; the legacy URL cover shows until a gallery photo exists.
  const photo = useCoverPhoto(tripId, t?.coverPhoto?.version);
  if (!t) return null;
  if (t.deleting) {
    if (t.ownerUid !== viewer.uid && !viewer.appAdmin) return null;
    return (
      <li>
        <Link to={`/t/${tripId}`} className="trip-card">
          <span className="trip-card-body">
            <span className="trip-card-name">{t.name}</span>
            <span className="trip-card-meta">Sedang dihapus</span>
            <span className="trip-card-open">Lanjutkan hapus <Icon name="chevronRight" size={18} /></span>
          </span>
        </Link>
      </li>
    );
  }
  const src = photo.url ?? (t.coverPhoto ? null : safeHttpUrl(t.cover?.url));
  return (
    <li>
      <Link to={`/t/${tripId}`} className="trip-card">
        {src && <img src={src} alt="" loading="lazy" decoding="async" />}
        <span className="trip-card-body">
          <span className="trip-card-name">{t.name}</span>
          <span className="trip-card-meta">
            {t.destination} · {formatDateShort(t.startDate)} sampai {formatDateShort(t.endDate)} · {ROLE_LABEL[m.role]}
          </span>
          <span className="trip-card-open">Buka trip <Icon name="chevronRight" size={18} /></span>
        </span>
      </Link>
    </li>
  );
}

function ArchivedFilter({ m, archived, viewer }: { m: WithId<Member>; archived: boolean; viewer: Viewer }) {
  const trip = useTrip(tripIdFromPath(m.path));
  // A hidden placeholder while loading keeps the "no trips here" note from flashing.
  if (!trip.data) return trip.status === 'loading' ? <li hidden /> : null;
  // A trip being deleted shows once, in the main list, and only to those who can finish it.
  if ((trip.data.deleting ? false : trip.data.archived) !== archived) return null;
  return <TripRow m={m} viewer={viewer} />;
}

export function TripList({ user }: { user: User }) {
  const [params] = useSearchParams();
  const memberships = useMyMemberships(user.uid);
  const invites = usePendingInvites(normalizeEmail(user.email ?? ''));
  const organizer = useOrganizer(user.uid);
  const canCreate = Boolean(organizer.data);
  const viewer: Viewer = { uid: user.uid, appAdmin: useIsAppAdmin(user.uid) === true };
  const last = localStorage.getItem('jb.lastTrip');

  if (!params.get('pilih') && last && memberships.data?.some((m) => tripIdFromPath(m.path) === last)) {
    return <Navigate to={`/t/${last}`} replace />;
  }

  const pending = (invites.data ?? []).filter((i) => i.expiresAt.toMillis() > Date.now());
  const list = memberships.data ?? [];

  return (
    <>
      <header className="topbar">
        <span className="wordmark topbar-mark">Jalan Bareng</span>
        <div className="spacer" />
        <AccountMenu user={user} />
      </header>
      <main className="app-main no-nav">
        <div className="page-head">
          <h1>Trip kamu</h1>
        </div>

        {pending.length > 0 && (
          <section className="trip-invites" aria-labelledby="undangan-h">
            <h2 id="undangan-h">Undangan untukmu</h2>
            <ul className="rows" style={{ marginTop: 12 }}>
              {pending.map((i) => (
                <li key={i.id}>
                  <Link className="row-tap" to={`/undangan/${tripIdFromPath(i.path)}/${i.id}`}>
                    <span className="grow">
                      <strong>{i.tripName}</strong>
                      <span className="small muted" style={{ display: 'block' }}>
                        Berlaku sampai {i.expiresAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <StateBlock
          status={memberships.status}
          empty={list.length === 0}
          illustration="ticket"
          emptyText={
            pending.length > 0
              ? 'Terima undangan di atas untuk mulai.'
              : canCreate
                ? 'Belum ada trip.'
                : 'Belum ada trip untukmu, minta penyelenggara mengundang emailmu.'
          }
        >
          <ul className="trip-cards">
            {list.map((m) => (
              <ArchivedFilter key={m.id + m.path} m={m} archived={false} viewer={viewer} />
            ))}
          </ul>
          <p className="if-list-empty muted">Semua tripmu ada di Arsip.</p>
        </StateBlock>

        {canCreate && (
          <div className="fab-bar">
            <Link className="btn btn-primary" to="/trip-baru">
              <Icon name="plus" size={20} /> Buat trip
            </Link>
          </div>
        )}

        {list.length > 0 && (
          <details className="archive">
            <summary>
              <Icon name="archive" size={22} />
              <span className="grow">Arsip</span>
            </summary>
            <ul className="trip-cards">
              {list.map((m) => (
                <ArchivedFilter key={m.path} m={m} archived viewer={viewer} />
              ))}
            </ul>
            <p className="if-list-empty muted">Arsip masih kosong.</p>
          </details>
        )}
      </main>
    </>
  );
}
