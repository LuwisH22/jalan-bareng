import { Link, Navigate } from 'react-router-dom';
import { useBookings, useItems, usePacking, useTasks } from '../data/hooks';
import { setCheckin, setRsvp } from '../data/trips';
import type { Checkin, Item, Rsvp, WithId } from '../data/types';
import { mapsHref, safeHttpUrl } from '../lib/links';
import { prepStatus, type PrepStatus } from '../lib/prep';
import { nextUpcoming } from '../lib/schedule';
import {
  dayIndex,
  formatClock,
  formatDateLong,
  formatStub,
  todayInTz,
  tripPhase,
  tzShortLabel,
} from '../lib/time';
import { Countdown } from '../ui/Countdown';
import { useAction } from '../ui/feedback';
import { useNow } from '../ui/useNow';
import { ExtraCountdownList, shortRemaining } from './ExtraCountdowns';
import { useTripCtx } from './TripShell';

const KIND_KICKER = {
  meetup: 'Menuju kumpul',
  departure: 'Menuju berangkat',
  arrival_meetup: 'Menuju kumpul di tujuan',
} as const;

export const RSVP_LABEL: Record<Rsvp, string> = { ikut: 'Ikut', tentatif: 'Tentatif', tidak: 'Nggak ikut' };
export const CHECKIN_LABEL: Record<Checkin, string> = { siap: 'Siap', otw: 'OTW', sampai: 'Udah sampai' };

function personState(rsvp: Rsvp, checkin: Checkin | null): string {
  if (rsvp === 'tidak') return 'Nggak ikut';
  if (checkin) return CHECKIN_LABEL[checkin];
  return RSVP_LABEL[rsvp];
}

function MeetupStub() {
  const { trip } = useTripCtx();
  const at = trip.target.at.toDate();
  const maps = mapsHref(trip.target.place, trip.target.mapsUrl);
  return (
    <section className="stub" style={{ marginTop: 16 }} aria-label="Titik kumpul">
      <div style={{ fontWeight: 700, fontSize: 19 }}>{trip.target.label || 'Kumpul'}</div>
      {trip.target.place && <div>{trip.target.place}</div>}
      <div className="stub-perf" aria-hidden="true" />
      <div className="stub-line">{formatStub(at, trip.target.tz)}</div>
      <div className="stub-zone">Zona waktu {trip.target.tz}</div>
      {maps && (
        <div className="home-actions">
          <a className="btn btn-primary" href={maps} target="_blank" rel="noreferrer">
            Buka titik kumpul
          </a>
        </div>
      )}
    </section>
  );
}

function Cover({ kicker, children }: { kicker: string; children?: React.ReactNode }) {
  const { trip } = useTripCtx();
  const src = safeHttpUrl(trip.cover?.url);
  const credit = trip.cover?.credit;
  const creditUrl = safeHttpUrl(trip.cover?.creditUrl);
  return (
    <section className="cover" aria-labelledby="trip-title">
      {src && <img src={src} alt={`Foto ${trip.destination}`} width={1200} height={800} fetchPriority="high" decoding="async" />}
      {src && credit && (
        <p className="cover-credit">
          Foto: {creditUrl ? <a href={creditUrl} target="_blank" rel="noreferrer">{credit}</a> : credit}
        </p>
      )}
      <div className="cover-body">
        <p className="cover-kicker">{kicker}</p>
        <h1 id="trip-title">{trip.name}</h1>
        {children}
      </div>
    </section>
  );
}

function TodayPlan({ items, today, nowMs }: { items: WithId<Item>[]; today: string; nowMs: number }) {
  const { tripId } = useTripCtx();
  const todays = items.filter((i) => i.date === today);
  const next = nextUpcoming(todays, nowMs);
  if (todays.length === 0) {
    return (
      <div className="empty">
        <p className="muted">Belum ada rencana untuk hari ini.</p>
        <Link className="btn" to={`/t/${tripId}/jadwal`}>Buka jadwal</Link>
      </div>
    );
  }
  return (
    <ol className="timeline">
      {todays.map((i) => {
        const maps = mapsHref(i.location, i.mapsUrl);
        return (
          <li key={i.id} className={`tl-item is-${i.status}${next?.id === i.id ? ' is-next' : ''}`}>
            <div className="tl-time">{i.startLocal ? formatClock(i.startLocal) : 'Bebas'}</div>
            <div>
              {next?.id === i.id && <div className="small" style={{ fontWeight: 700, color: 'var(--accent-press)' }}>Berikutnya</div>}
              <div className="tl-title">{i.title}</div>
              {i.location && <div className="tl-meta">{i.location}</div>}
              {i.status === 'batal' && <div className="status-word batal">Batal</div>}
              {maps && i.status !== 'batal' && (
                <a className="small tap-link" href={maps} target="_blank" rel="noreferrer">Arah ke sana</a>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function MyStatus() {
  const { tripId, me } = useTripCtx();
  const rsvp = useAction((v: Rsvp) => setRsvp(tripId, me.uid, v));
  const checkin = useAction((v: Checkin | null) => setCheckin(tripId, me.uid, v));
  return (
    <section aria-labelledby="me-h">
      <h2 id="me-h">Status kamu</h2>
      <div className="form" style={{ marginTop: 12 }}>
        <div className="field">
          <span className="label" id="rsvp-l">Ikut trip?</span>
          <div className="seg" role="group" aria-labelledby="rsvp-l">
            {(Object.keys(RSVP_LABEL) as Rsvp[]).map((r) => (
              <button key={r} aria-pressed={me.rsvp === r} onClick={() => rsvp.run(r)} disabled={rsvp.busy}>
                {RSVP_LABEL[r]}
              </button>
            ))}
          </div>
        </div>
        {me.rsvp !== 'tidak' && (
          <div className="field">
            <span className="label" id="ci-l">Check-in</span>
            <div className="seg" role="group" aria-labelledby="ci-l">
              {(Object.keys(CHECKIN_LABEL) as Checkin[]).map((c) => (
                <button
                  key={c}
                  aria-pressed={me.checkin === c}
                  onClick={() => checkin.run(me.checkin === c ? null : c)}
                  disabled={checkin.busy}
                >
                  {CHECKIN_LABEL[c]}
                </button>
              ))}
            </div>
            <span className="hint">Hanya kamu yang mengisi. Tidak ada pelacakan lokasi.</span>
          </div>
        )}
        {(rsvp.error || checkin.error) && <p className="error-text" role="alert">{rsvp.error || checkin.error}</p>}
      </div>
    </section>
  );
}

function People() {
  const { members, tripId, isOwner } = useTripCtx();
  const sorted = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));
  return (
    <section className="section" aria-labelledby="people-h">
      <div className="section-head">
        <h2 id="people-h">Rombongan</h2>
        <Link to={`/t/${tripId}/orang`}>{isOwner ? 'Undang & atur' : 'Lihat semua'}</Link>
      </div>
      <ul className="rows">
        {sorted.map((m) => (
          <li key={m.uid}>
            <div className="row-main">
              <span className="initial" aria-hidden="true">{m.displayName.slice(0, 1)}</span>
              <span className="grow">{m.displayName}</span>
              <span className="person-state">{personState(m.rsvp, m.checkin)}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Prep() {
  const { tripId, me } = useTripCtx();
  const tasks = useTasks(tripId);
  const packing = usePacking(tripId, me.uid);
  const t = tasks.data ?? [];
  const p = packing.data ?? [];
  const tDone = t.filter((x) => x.done).length;
  const pDone = p.filter((x) => x.done).length;
  return (
    <section className="section" aria-labelledby="prep-h">
      <div className="section-head">
        <h2 id="prep-h">Tugas & bawaan</h2>
        <Link to={`/t/${tripId}/daftar`}>Buka daftar</Link>
      </div>
      <div className="form">
        <div>
          <div className="small" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Tugas bersama</span>
            <span className="nums">{t.length ? `${tDone} dari ${t.length}` : 'belum ada'}</span>
          </div>
          <div className="progress" aria-hidden="true"><span style={{ width: `${t.length ? (tDone / t.length) * 100 : 0}%` }} /></div>
        </div>
        <div>
          <div className="small" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Barang bawaanmu (cuma kamu yang lihat)</span>
            <span className="nums">{p.length ? `${pDone} dari ${p.length}` : 'belum ada'}</span>
          </div>
          <div className="progress" aria-hidden="true"><span style={{ width: `${p.length ? (pDone / p.length) * 100 : 0}%` }} /></div>
        </div>
      </div>
    </section>
  );
}

/** Compact way back to Persiapan for owners and trip admins once Home is open. */
function ManagePrep({ prep }: { prep: PrepStatus }) {
  const { tripId } = useTripCtx();
  return (
    <Link className="row-tap" to={`/t/${tripId}/persiapan`} style={{ marginTop: 16 }}>
      <span className="grow">
        <strong>Kelola persiapan</strong>
        {prep.total > 0 && <span className="small muted nums" style={{ display: 'block' }}>{prep.paid}/{prep.total} lunas</span>}
      </span>
    </Link>
  );
}

/**
 * New trips open on Persiapan until every required booking is paid; the direct URL follows the same
 * live data. While bookings load nothing of Home shows. Legacy trips (no prepRequired) are never gated.
 */
export function Home() {
  const { trip, tripId, members, isManager } = useTripCtx();
  const applies = trip.prepRequired === true;
  const bookings = useBookings(applies ? tripId : undefined);
  const prep = prepStatus(trip, bookings.data, members.map((m) => m.uid));
  if (prep.applies) {
    const failed = bookings.status === 'denied' || bookings.status === 'error';
    if (prep.loading && !failed) {
      return (
        <main className="app-main">
          <p className="loading-line">Memuat…</p>
        </main>
      );
    }
    if (!prep.complete) return <Navigate to={`/t/${tripId}/persiapan`} replace />;
  }
  return <HomeView prep={isManager && prep.applies ? prep : null} />;
}

function HomeView({ prep }: { prep: PrepStatus | null }) {
  const { trip, tripId } = useTripCtx();
  const nowMs = useNow();
  const items = useItems(tripId);
  const now = new Date(nowMs);
  const targetMs = trip.target.at.toMillis();
  const phase = tripPhase({ targetAt: trip.target.at.toDate(), startDate: trip.startDate, endDate: trip.endDate, tz: trip.tz }, now);
  const today = todayInTz(now, trip.tz);
  const allItems = items.data ?? [];
  const totalDays = dayIndex(trip.startDate, trip.endDate);
  const next = nextUpcoming(allItems.filter((i) => i.date === today), nowMs);
  const imminent = phase === 'sebelum' && targetMs - nowMs < 3600000;

  let cover: React.ReactNode;
  if (phase === 'sebelum') {
    cover = (
      <Cover kicker={imminent ? 'Kurang dari satu jam lagi' : KIND_KICKER[trip.target.kind]}>
        <Countdown targetMs={targetMs} nowMs={nowMs} />
      </Cover>
    );
  } else if (phase === 'kumpul') {
    cover = (
      <Cover kicker="Saatnya berangkat">
        <p className="countdown-done">Udah waktunya kumpul.</p>
        <p className="cover-target">Hari pertama: {formatDateLong(trip.startDate)}</p>
      </Cover>
    );
  } else if (phase === 'berlangsung') {
    cover = (
      <Cover kicker={`Hari ke-${dayIndex(trip.startDate, today)} dari ${totalDays} · ${formatDateLong(today)}`}>
        {next ? (
          <p className="cover-target" style={{ fontSize: 20 }}>
            Berikutnya {formatClock(next.startLocal ?? '')} {tzShortLabel(next.tz || trip.tz, next.startAt!.toDate())}: {next.title}
            <span style={{ display: 'block', fontWeight: 400 }}>{shortRemaining(next.startAt!.toMillis(), nowMs)}</span>
          </p>
        ) : (
          <p className="cover-target" style={{ fontSize: 20 }}>Tidak ada kegiatan berjam lagi hari ini.</p>
        )}
      </Cover>
    );
  } else {
    cover = (
      <Cover kicker="Trip selesai">
        <p className="cover-target">Terima kasih sudah jalan bareng.</p>
        <Link className="btn" style={{ marginTop: 12, color: '#fff', borderColor: '#fff' }} to={`/t/${tripId}/album`}>
          Lihat rekap
        </Link>
      </Cover>
    );
  }

  return (
    <main className="app-main" style={{ paddingTop: 0 }}>
      <div className="home-grid">
        <div>
          {cover}
          {(phase === 'sebelum' || phase === 'kumpul') && <MeetupStub />}
          {phase === 'berlangsung' && (
            <section className="section" aria-labelledby="today-h">
              <div className="section-head">
                <h2 id="today-h">Rencana hari ini</h2>
                <Link to={`/t/${tripId}/jadwal`}>Semua hari</Link>
              </div>
              <TodayPlan items={allItems} today={today} nowMs={nowMs} />
            </section>
          )}
          <ExtraCountdownList nowMs={nowMs} />
        </div>
        <aside className="home-aside" aria-label="Rombongan dan persiapan">
          {prep && <ManagePrep prep={prep} />}
          <div className="section" style={{ marginTop: 32 }}>
            <MyStatus />
          </div>
          <People />
          {phase !== 'selesai' && <Prep />}
        </aside>
      </div>
    </main>
  );
}
