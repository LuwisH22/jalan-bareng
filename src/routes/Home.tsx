import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBookings, useItems, usePolls, useTasks } from '../data/hooks';
import { useCoverPhoto } from '../data/media';
import { saveStatus } from '../data/trips';
import type { Checkin, Item, Member, Rsvp, WithId } from '../data/types';
import { mapsHref, safeHttpUrl } from '../lib/links';
import { requiredBookings } from '../lib/prep';
import { nextUpcoming } from '../lib/schedule';
import { CHECKIN_LABEL, RSVP_LABEL, checkinChoices, normalizeStatus, statusSummary } from '../lib/status';
import { normalizeWhatsappGroupUrl } from '../lib/waMessage';
import {
  dayIndex,
  formatClock,
  formatDateLong,
  formatStub,
  todayInTz,
  tripPhase,
  tzShortLabel,
} from '../lib/time';
import { Avatar } from '../ui/Avatar';
import { Countdown } from '../ui/Countdown';
import { SaveLabel, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { homeEntrance, useFirstAppearance, usePanelSwap } from '../ui/motion';
import { Progress } from '../ui/Progress';
import { Segmented } from '../ui/Segmented';
import { useNow } from '../ui/useNow';
import { ExtraCountdownList, shortRemaining } from './ExtraCountdowns';
import { BookingPayments, MyDues } from './Payments';
import { useTripCtx } from './TripShell';

/**
 * The first cards of Home rise in once per trip in a page load: slot 0 to 2 staggers them by 40 ms (--i).
 * null leaves the card as it is (a later visit, a later phase, or past the first screenful).
 */
type Rise = number | null;
function rise(base: string, slot: Rise): { className: string; style?: React.CSSProperties } {
  if (slot === null) return { className: base };
  return { className: `${base} reveal`, style: { '--i': slot } as React.CSSProperties };
}

const KIND_KICKER = {
  meetup: 'Menuju kumpul',
  departure: 'Menuju berangkat',
  arrival_meetup: 'Menuju kumpul di tujuan',
} as const;

/**
 * Hero: the destination photo (gallery photo, else the older URL cover, else none) above a deep green
 * panel. Text sits on solid green, never on the photo, so a wrapped name stays legible: on-green on
 * green is 8.91:1. The name is clamped to three lines visually; the full name stays in the DOM.
 */
function Cover({
  kicker,
  phase,
  slot,
  children,
}: {
  kicker: string;
  /** The trip's state: the time block is keyed on it, so it fades in (phaseIn) when the state changes, never per tick. */
  phase: { key: string; phaseIn: boolean };
  slot: Rise;
  children?: React.ReactNode;
}) {
  const { trip, tripId } = useTripCtx();
  const photo = useCoverPhoto(tripId, trip.coverPhoto?.version);
  const legacy = trip.coverPhoto ? null : safeHttpUrl(trip.cover?.url);
  const src = photo.url ?? legacy;
  const hasPhoto = !!src || (!!trip.coverPhoto && photo.status === 'loading');
  const credit = legacy && !photo.url ? trip.cover?.credit : undefined;
  const creditUrl = safeHttpUrl(trip.cover?.creditUrl);
  return (
    <section {...rise('cover', slot)} aria-labelledby="trip-title">
      {hasPhoto && (
        <div className="cover-photo">
          {src && <img src={src} alt={`Foto ${trip.destination}`} width={1200} height={800} fetchPriority="high" decoding="async" />}
          {src && credit && (
            <p className="cover-credit">
              Foto: {creditUrl ? <a href={creditUrl} target="_blank" rel="noreferrer">{credit}</a> : credit}
            </p>
          )}
        </div>
      )}
      <div className="cover-body">
        <h1 id="trip-title">{trip.name}</h1>
        <div key={phase.key} className={phase.phaseIn ? 'cover-time phase-in' : 'cover-time'}>
          <p className="cover-kicker">{kicker}</p>
          {children}
        </div>
      </div>
    </section>
  );
}

function MeetupRow({ slot }: { slot: Rise }) {
  const { trip } = useTripCtx();
  const at = trip.target.at.toDate();
  const maps = mapsHref(trip.target.place, trip.target.mapsUrl, trip.destination);
  return (
    <section {...rise('card meet-row', slot)} aria-label="Titik kumpul">
      <span className="meet-icon" aria-hidden="true"><Icon name="pin" size={22} /></span>
      <div className="meet-text">
        <strong>{trip.target.place || trip.target.label || 'Kumpul'}</strong>
        <span className="small muted nums">{formatStub(at, trip.target.tz)}</span>
      </div>
      {maps && (
        <a className="btn" href={maps} target="_blank" rel="noreferrer">Buka peta</a>
      )}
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

/**
 * One tap opens the editor, one Simpan writes rsvp and check-in together. Selections stay in local
 * state (arrow keys on a Segmented fire onChange per keypress), and the write only happens on Simpan.
 * Offline the write is queued by the app's usual useAction path (toast says it is kept on the device).
 * Once the server has the write, the summary line comes back with a brief tint (just-saved) and no toast.
 */
function MyStatus({ slot }: { slot: Rise }) {
  const { tripId, me } = useTripCtx();
  const [open, setOpen] = useState(false);
  const [rsvp, setRsvp] = useState<Rsvp>(me.rsvp);
  const [checkin, setCheckin] = useState<Checkin | null>(me.checkin);
  const edit = useRef<HTMLDivElement>(null);
  const openBtn = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const [justSaved, setJustSaved] = useState(false);
  const save = useAction((r: Rsvp, c: Checkin | null) => saveStatus(tripId, me.uid, r, c, me.checkin));

  useEffect(() => {
    if (open) edit.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      openBtn.current?.focus();
    }
  }, [open]);

  function start() {
    const s = normalizeStatus(me.rsvp, me.checkin);
    setRsvp(s.rsvp);
    setCheckin(s.checkin);
    save.setError(null);
    setJustSaved(false);
    setOpen(true);
  }
  function close() {
    returnFocus.current = true;
    setOpen(false);
  }
  function pickRsvp(r: Rsvp) {
    const s = normalizeStatus(r, checkin);
    setRsvp(s.rsvp);
    setCheckin(s.checkin);
  }
  async function submit() {
    const s = normalizeStatus(rsvp, checkin);
    const r = await save.run(s.rsvp, s.checkin);
    if (!r) return;
    // Queued offline is not saved yet: its toast says so, and the line comes back plain.
    setJustSaved(r === 'saved');
    close();
  }

  const choices = checkinChoices(rsvp);
  return (
    <section {...rise('card status-card', slot)} aria-labelledby="me-h">
      <h2 id="me-h">Status kamu</h2>
      {!open ? (
        <div className={justSaved ? 'status-line just-saved' : 'status-line'}>
          <strong>{statusSummary(me.rsvp, me.checkin)}</strong>
          <button ref={openBtn} type="button" className="btn btn-sm" aria-label="Ubah status kehadiran" onClick={start}>
            Ubah status
          </button>
        </div>
      ) : (
        <div className="form" ref={edit}>
          <div className="field">
            <span className="label">Ikut trip?</span>
            <Segmented
              label="Ikut trip?"
              value={rsvp}
              options={(Object.keys(RSVP_LABEL) as Rsvp[]).map((r) => ({ value: r, label: RSVP_LABEL[r] }))}
              onChange={pickRsvp}
              disabled={save.busy}
            />
          </div>
          {choices.length > 0 && (
            <div className="field">
              <span className="label">Check-in</span>
              <Segmented
                label="Check-in"
                value={checkin}
                options={choices.map((c) => ({ value: c, label: CHECKIN_LABEL[c] }))}
                onChange={setCheckin}
                disabled={save.busy}
              />
              {checkin && (
                <button type="button" className="link-btn status-clear" onClick={() => setCheckin(null)} disabled={save.busy}>
                  Hapus check-in
                </button>
              )}
            </div>
          )}
          {save.error && <p className="error-text" role="alert">{save.error}</p>}
          <div className="status-actions">
            <button type="button" className="btn btn-primary" onClick={submit} disabled={save.busy}>
              <SaveLabel busy={save.busy} idle="Simpan" />
            </button>
            <button type="button" className="btn btn-quiet" onClick={close} disabled={save.busy}>Batal</button>
          </div>
        </div>
      )}
    </section>
  );
}

const AVATARS_SHOWN = 5;

function groupCounts(members: WithId<Member>[]): string {
  const n = (f: (m: WithId<Member>) => boolean) => members.filter(f).length;
  const parts: [number, string][] = [
    [n((m) => m.rsvp === 'ikut'), 'ikut'],
    [n((m) => m.rsvp === 'tentatif'), 'tentatif'],
    [n((m) => m.rsvp === 'tidak'), 'nggak ikut'],
    [n((m) => m.rsvp !== 'tidak' && m.checkin === 'sampai'), 'udah sampai'],
  ];
  return parts.filter(([c]) => c > 0).map(([c, label]) => `${c} ${label}`).join(' · ');
}

function People() {
  const { members, tripId } = useTripCtx();
  const sorted = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));
  const extra = sorted.length - AVATARS_SHOWN;
  return (
    <Link className="card people-row" to={`/t/${tripId}/orang`}>
      <span className="grow">
        <strong>Rombongan</strong>
        <span className="small muted nums" style={{ display: 'block' }}>{groupCounts(members)}</span>
      </span>
      <span className="avatars" aria-hidden="true">
        {sorted.slice(0, AVATARS_SHOWN).map((m) => <Avatar key={m.uid} name={m.displayName} size={32} />)}
        {extra > 0 && <span className="avatar avatar-more">+{extra}</span>}
      </span>
    </Link>
  );
}

/** Buka grup beside Rombongan, only when a manager saved the trip's WhatsApp group link. */
function GroupRow() {
  const { trip } = useTripCtx();
  const url = trip.whatsappUrl ? normalizeWhatsappGroupUrl(trip.whatsappUrl) : null;
  if (!url) return null;
  return (
    <a className="card tap-card" href={url} target="_blank" rel="noreferrer">
      <span className="grow"><strong>Buka grup</strong></span>
      <span className="small muted">WhatsApp</span>
    </a>
  );
}

/** Shared tasks only. Hidden when there are none; Voting only while a poll is open. */
function Prep() {
  const { tripId } = useTripCtx();
  const tasks = useTasks(tripId);
  const polls = usePolls(tripId);
  const t = tasks.data ?? [];
  const open = (polls.data ?? []).filter((p) => p.status === 'open').length;
  if (t.length === 0 && open === 0) return null;
  return (
    <>
      {t.length > 0 && (
        <Link className="card tap-card" to={`/t/${tripId}/daftar`}>
          <Progress label="Tugas" value={t.filter((x) => x.done).length} max={t.length} />
        </Link>
      )}
      {open > 0 && (
        <Link className="card tap-card" to={`/t/${tripId}/daftar`}>
          <span className="grow"><strong>Voting</strong></span>
          <span className="small muted nums">{open} terbuka</span>
        </Link>
      )}
    </>
  );
}

/** Home is open for everyone at any time; bookings still to be paid are settled right here. */
export function Home() {
  return <HomeView />;
}

function HomeView() {
  const { trip, tripId } = useTripCtx();
  const nowMs = useNow();
  const items = useItems(tripId);
  const bookings = useBookings(tripId);
  const owing = requiredBookings(bookings.data ?? []).length > 0;
  const now = new Date(nowMs);
  const targetMs = trip.target.at.toMillis();
  const phase = tripPhase({ targetAt: trip.target.at.toDate(), startDate: trip.startDate, endDate: trip.endDate, tz: trip.tz }, now);
  const today = todayInTz(now, trip.tz);
  const allItems = items.data ?? [];
  const totalDays = dayIndex(trip.startDate, trip.endDate);
  const next = nextUpcoming(allItems.filter((i) => i.date === today), nowMs);
  const imminent = phase === 'sebelum' && targetMs - nowMs < 3600000;
  const swap = usePanelSwap(phase);
  const phaseKey = { key: swap.key, phaseIn: swap.className !== undefined };
  // Only the cards of the screen Home opened on rise, and only on the first visit to this trip in this page
  // load; a card a later phase brings in just appears. Realtime snapshots re-render the same cards: no replay.
  // A Home-shaped skeleton that showed first (TripShell's or the Persiapan gate's) counts as that visit.
  const first = useFirstAppearance(homeEntrance(tripId));
  const [openedPhase] = useState(phase);
  const slot = (i: number): Rise => (first && phase === openedPhase ? i : null);
  const statusSlot = slot(phase === 'selesai' ? 1 : 2);

  let cover: React.ReactNode;
  if (phase === 'sebelum') {
    cover = (
      <Cover kicker={imminent ? 'Kurang dari satu jam lagi' : KIND_KICKER[trip.target.kind]} phase={phaseKey} slot={slot(0)}>
        <Countdown targetMs={targetMs} nowMs={nowMs} />
      </Cover>
    );
  } else if (phase === 'kumpul') {
    cover = (
      <Cover kicker="Saatnya berangkat" phase={phaseKey} slot={slot(0)}>
        <p className="countdown-done">Udah waktunya kumpul.</p>
        <p className="cover-target">Hari pertama: {formatDateLong(trip.startDate)}</p>
      </Cover>
    );
  } else if (phase === 'berlangsung') {
    cover = (
      <Cover kicker={`Hari ke-${dayIndex(trip.startDate, today)} dari ${totalDays} · ${formatDateLong(today)}`} phase={phaseKey} slot={slot(0)}>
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
      <Cover kicker="Trip selesai" phase={phaseKey} slot={slot(0)}>
        <p className="cover-target">Terima kasih sudah jalan bareng.</p>
        <Link className="btn cover-btn" to={`/t/${tripId}/album`}>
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
          {(phase === 'sebelum' || phase === 'kumpul') && <MeetupRow slot={slot(1)} />}
          {phase === 'berlangsung' && (
            <section {...rise('section', slot(1))} aria-labelledby="today-h">
              <div className="section-head">
                <h2 id="today-h">Rencana hari ini</h2>
                <Link to={`/t/${tripId}/jadwal`}>Semua hari</Link>
              </div>
              <TodayPlan items={allItems} today={today} nowMs={nowMs} />
            </section>
          )}
          <MyDues bookings={bookings.data ?? []} />
          {owing && <BookingPayments bookings={bookings.data} status={bookings.status} manageLink />}
        </div>
        <aside className="home-aside" aria-label="Status dan rombongan">
          <div className="home-stack">
            <MyStatus slot={statusSlot} />
            <People />
            <GroupRow />
            {phase !== 'selesai' && <Prep />}
          </div>
          <ExtraCountdownList nowMs={nowMs} />
        </aside>
      </div>
    </main>
  );
}
