import { Link, Navigate, useSearchParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useCoverPhoto } from '../data/media';
import { useMyMemberships, useOrganizer, usePendingInvites, useTrip } from '../data/hooks';
import { tripIdFromPath, type Member, type WithId } from '../data/types';
import { normalizeEmail } from '../lib/email';
import { safeHttpUrl } from '../lib/links';
import { formatDateShort } from '../lib/time';
import { StateBlock } from '../ui/feedback';
import { AccountMenu } from './TripShell';

const ROLE_LABEL = { owner: 'Pemilik', admin: 'Admin trip', editor: 'Editor', member: 'Anggota' } as const;

function TripRow({ m }: { m: WithId<Member> }) {
  const tripId = tripIdFromPath(m.path);
  const trip = useTrip(tripId);
  const t = trip.data;
  // One cover fetch per visible card; the legacy URL cover shows until a gallery photo exists.
  const photo = useCoverPhoto(tripId, t?.coverPhoto?.version);
  if (!t) return null;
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
          <span className="trip-card-open">Buka trip <span aria-hidden="true">›</span></span>
        </span>
      </Link>
    </li>
  );
}

function ArchivedFilter({ m, archived }: { m: WithId<Member>; archived: boolean }) {
  const trip = useTrip(tripIdFromPath(m.path));
  // A hidden placeholder while loading keeps the "no trips here" note from flashing.
  if (!trip.data) return trip.status === 'loading' ? <li hidden /> : null;
  if (trip.data.archived !== archived) return null;
  return <TripRow m={m} />;
}

export function TripList({ user }: { user: User }) {
  const [params] = useSearchParams();
  const memberships = useMyMemberships(user.uid);
  const invites = usePendingInvites(normalizeEmail(user.email ?? ''));
  const organizer = useOrganizer(user.uid);
  const canCreate = Boolean(organizer.data);
  const last = localStorage.getItem('jb.lastTrip');

  if (!params.get('pilih') && last && memberships.data?.some((m) => tripIdFromPath(m.path) === last)) {
    return <Navigate to={`/t/${last}`} replace />;
  }

  const pending = (invites.data ?? []).filter((i) => i.expiresAt.toMillis() > Date.now());
  const list = memberships.data ?? [];

  return (
    <>
      <header className="topbar">
        <span className="wordmark" style={{ paddingLeft: 8 }}>Jalan Bareng</span>
        <div className="spacer" />
        <AccountMenu user={user} />
      </header>
      <main className="app-main" style={{ paddingBottom: 48 }}>
        <div className="page-head">
          <h1>Trip kamu</h1>
          {canCreate && <Link className="btn btn-primary" to="/trip-baru">Buat trip</Link>}
        </div>

        {pending.length > 0 && (
          <section className="section" style={{ marginTop: 0, marginBottom: 32 }} aria-labelledby="undangan-h">
            <h2 id="undangan-h">Undangan untukmu</h2>
            <ul className="rows" style={{ marginTop: 12 }}>
              {pending.map((i) => (
                <li key={i.id}>
                  <div className="row-main">
                    <span className="grow">
                      <strong>{i.tripName}</strong>
                      <span className="small muted" style={{ display: 'block' }}>
                        Berlaku sampai {i.expiresAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })}
                      </span>
                    </span>
                    <Link className="btn btn-sm" to={`/undangan/${tripIdFromPath(i.path)}/${i.id}`}>Lihat</Link>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <StateBlock
          status={memberships.status}
          empty={list.length === 0}
          emptyText={
            canCreate
              ? 'Kamu belum ikut trip apa pun. Buat trip baru, atau minta temanmu mengundang email ini.'
              : `Kamu belum ikut trip apa pun. Minta penyelenggara trip mengundang ${user.email ?? 'email ini'}.`
          }
        >
          <ul className="trip-cards">
            {list.map((m) => (
              <ArchivedFilter key={m.id + m.path} m={m} archived={false} />
            ))}
          </ul>
          <p className="if-list-empty muted">Semua tripmu sudah diarsipkan. Buka arsip di bawah untuk melihatnya.</p>
          <details className="section">
            <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', fontWeight: 700 }}>Trip yang sudah diarsipkan</summary>
            <ul className="trip-cards">
              {list.map((m) => (
                <ArchivedFilter key={m.path} m={m} archived />
              ))}
            </ul>
            <p className="if-list-empty muted">Belum ada trip yang diarsipkan.</p>
          </details>
        </StateBlock>
      </main>
    </>
  );
}
