import { useMemo, useState, type FormEvent } from 'react';
import { addAlbum, addHighlight, deleteAlbum, deleteHighlight } from '../data/contrib';
import { useAlbums, useExpenses, useHighlights, useItems } from '../data/hooks';
import { isDriveUrl, safeHttpUrl } from '../lib/links';
import { formatAmount } from '../lib/money';
import { dateRange, dayIndex, formatDateLong, formatDateShort, todayInTz, tripPhase } from '../lib/time';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { useNow } from '../ui/useNow';
import { useTripCtx } from './TripShell';

function useDays() {
  const { trip } = useTripCtx();
  return useMemo(() => dateRange(trip.startDate, trip.endDate), [trip.startDate, trip.endDate]);
}

function defaultDay(days: string[], today: string) {
  return days.includes(today) ? today : days[0];
}

function AlbumSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tripId, trip, actor } = useTripCtx();
  const days = useDays();
  const nowMs = useNow();
  const [date, setDate] = useState(() => defaultDay(days, todayInTz(new Date(nowMs), trip.tz)));
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const add = useAction(
    () => addAlbum(tripId, { date, title: title.trim() || `Foto hari ke-${dayIndex(trip.startDate, date)}`, driveUrl: url.trim() }, actor),
    'Album disimpan',
  );
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!safeHttpUrl(url)) return add.setError('Tempel tautan album yang diawali https://');
    if (await add.run()) {
      setTitle('');
      setUrl('');
      onClose();
    }
  }
  return (
    <Sheet
      open={open}
      title="Tambah album"
      onClose={onClose}
      footer={<button className="btn btn-primary btn-wide" form="album-form" disabled={add.busy}>Simpan album</button>}
    >
      <form id="album-form" className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="alb-url">Tautan album</label>
          <input id="alb-url" type="url" inputMode="url" aria-describedby="alb-url-hint" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/..." />
          <span id="alb-url-hint" className="hint">Drive atau Google Photos. Siapa yang boleh melihat diatur di sana.</span>
        </div>
        <div className="field">
          <label htmlFor="alb-day">Hari</label>
          <select id="alb-day" value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => <option key={d} value={d}>Hari ke-{dayIndex(trip.startDate, d)}, {formatDateShort(d)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="alb-title">Judul (opsional)</label>
          <input id="alb-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </div>
        {add.error && <p className="error-text" role="alert">{add.error}</p>}
      </form>
    </Sheet>
  );
}

function AlbumLinks() {
  const { tripId, trip, canEdit, me, nameOf } = useTripCtx();
  const albums = useAlbums(tripId);
  const days = useDays();
  const [adding, setAdding] = useState(false);
  const drop = useAction((id: string) => deleteAlbum(tripId, id), 'Album dihapus');
  const list = albums.data ?? [];
  return (
    <section aria-labelledby="alb-h">
      <div className="section-head">
        <h2 id="alb-h">Album per hari</h2>
        <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>+ Album</button>
      </div>
      <StateBlock status={albums.status} empty={list.length === 0} emptyText="Belum ada album.">
        <ol className="rows album-days">
          {days.map((d) => {
            const forDay = list.filter((a) => a.date === d);
            if (!forDay.length) return null;
            return (
              <li key={d}>
                <p className="small muted">Hari ke-{dayIndex(trip.startDate, d)} · {formatDateShort(d)}</p>
                <ul className="album-links">
                  {forDay.map((a) => {
                    const href = safeHttpUrl(a.driveUrl);
                    const meta = `dari ${nameOf(a.createdBy)}${isDriveUrl(a.driveUrl) ? ' · Drive' : ''}`;
                    return (
                      <li className="row-main" key={a.id}>
                        {href ? (
                          <a className="row-tap grow" href={href} target="_blank" rel="noreferrer">
                            <Icon name="photo" size={22} />
                            <span className="grow">
                              <span className="album-title">{a.title}</span>
                              <span className="small muted" style={{ display: 'block' }}>{meta}</span>
                            </span>
                          </a>
                        ) : (
                          <span className="grow">
                            <span className="album-title">{a.title}</span>
                            <span className="small muted" style={{ display: 'block' }}>{meta}</span>
                          </span>
                        )}
                        {(canEdit || a.createdBy === me.uid) && (
                          <button
                            className="icon-btn"
                            aria-label={`Hapus album ${a.title}`}
                            disabled={drop.busy}
                            onClick={() => {
                              if (confirm(`Hapus album ${a.title}? Foto di Drive tidak ikut terhapus.`)) void drop.run(a.id);
                            }}
                          >
                            <Icon name="close" size={20} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ol>
      </StateBlock>
      {drop.error && <p className="error-text" role="alert">{drop.error}</p>}
      <AlbumSheet open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}

function MomentSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tripId, trip, actor } = useTripCtx();
  const days = useDays();
  const nowMs = useNow();
  const [date, setDate] = useState(() => defaultDay(days, todayInTz(new Date(nowMs), trip.tz)));
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const add = useAction(() => addHighlight(tripId, { date, text: text.trim(), driveUrl: safeHttpUrl(url) ?? '' }, actor), 'Momen disimpan');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    if (await add.run()) {
      setText('');
      setUrl('');
      onClose();
    }
  }
  return (
    <Sheet
      open={open}
      title="Tulis momen"
      onClose={onClose}
      footer={<button className="btn btn-primary btn-wide" form="moment-form" disabled={!text.trim() || add.busy}>Simpan momen</button>}
    >
      <form id="moment-form" className="form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="hl-text">Momenmu</label>
          <textarea id="hl-text" value={text} maxLength={280} aria-describedby="hl-text-hint" onChange={(e) => setText(e.target.value)} />
          <span id="hl-text-hint" className="hint">Satu-dua kalimat. Nanti muncul di rekap.</span>
        </div>
        <div className="field">
          <label htmlFor="hl-day">Hari</label>
          <select id="hl-day" value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => <option key={d} value={d}>Hari ke-{dayIndex(trip.startDate, d)}, {formatDateShort(d)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="hl-url">Tautan foto (opsional)</label>
          <input id="hl-url" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        {add.error && <p className="error-text" role="alert">{add.error}</p>}
      </form>
    </Sheet>
  );
}

function Highlights() {
  const { tripId, trip, me, members } = useTripCtx();
  const highlights = useHighlights(tripId);
  const [adding, setAdding] = useState(false);
  const drop = useAction((id: string) => deleteHighlight(tripId, id), 'Momen dihapus');
  const list = highlights.data ?? [];
  return (
    <section className="section" aria-labelledby="hl-h">
      <div className="section-head">
        <h2 id="hl-h">Momen favorit</h2>
        <button className="btn btn-sm" onClick={() => setAdding(true)}>+ Momen</button>
      </div>
      <StateBlock status={highlights.status} empty={list.length === 0} emptyText="Belum ada momen yang ditulis.">
        <ul className="rows">
          {members.map((m) => {
            const mine = list.filter((h) => h.uid === m.uid).sort((a, b) => a.date.localeCompare(b.date));
            if (!mine.length) return null;
            return (
              <li key={m.uid}>
                <strong>{m.displayName}</strong>
                {mine.map((h) => {
                  const href = safeHttpUrl(h.driveUrl);
                  return (
                    <div className="row-main moment" key={h.id}>
                      <span className="grow">
                        {h.text}
                        <span className="small muted" style={{ display: 'block' }}>Hari ke-{dayIndex(trip.startDate, h.date)}</span>
                      </span>
                      {href && <a className="btn btn-sm" href={href} target="_blank" rel="noreferrer">Foto</a>}
                      {h.uid === me.uid && (
                        <button
                          className="icon-btn"
                          aria-label="Hapus momen ini"
                          disabled={drop.busy}
                          onClick={() => {
                            if (confirm('Hapus momen ini?')) void drop.run(h.id);
                          }}
                        >
                          <Icon name="close" size={20} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </li>
            );
          })}
        </ul>
      </StateBlock>
      {drop.error && <p className="error-text" role="alert">{drop.error}</p>}
      <MomentSheet open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}

function Recap() {
  const { tripId, trip, members } = useTripCtx();
  const items = useItems(tripId);
  const expenses = useExpenses(tripId);
  const highlights = useHighlights(tripId);
  const days = useDays();
  const fixed = (items.data ?? []).filter((i) => i.status === 'fix');
  const totals = new Map<string, number>();
  for (const e of expenses.data ?? []) totals.set(e.currency, (totals.get(e.currency) ?? 0) + e.amountMinor);
  const going = members.filter((m) => m.rsvp === 'ikut');
  const quotes = highlights.data ?? [];

  return (
    <section className="stub recap" aria-labelledby="recap-h" style={{ marginBottom: 32 }}>
      <p className="small muted">Rekap trip</p>
      <h2 id="recap-h" style={{ marginTop: 4 }}>{trip.name}</h2>
      <p className="small">{formatDateLong(trip.startDate)} sampai {formatDateLong(trip.endDate)} · {trip.destination}</p>
      <dl className="recap-facts">
        <div><dt>Hari</dt><dd className="nums">{days.length}</dd></div>
        <div><dt>Ikut</dt><dd className="nums">{going.length}</dd></div>
        <div><dt>Kegiatan jadi</dt><dd className="nums">{fixed.length}</dd></div>
      </dl>
      <p className="small muted" style={{ marginTop: 12 }}>
        {going.map((m) => m.displayName).join(', ') || 'Belum ada yang konfirmasi ikut'}
      </p>
      {totals.size > 0 && (
        <p style={{ marginTop: 12 }}>
          Total pengeluaran: {[...totals.entries()].sort().map(([c, v]) => formatAmount(v, c)).join(' + ')}
        </p>
      )}
      {quotes.length > 0 && (
        <ul style={{ marginTop: 16, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 12 }}>
          {quotes.slice(0, 6).map((h) => (
            <li key={h.id}>
              <blockquote style={{ margin: 0 }}>“{h.text}”</blockquote>
              <span className="small muted">{h.name}, hari ke-{dayIndex(trip.startDate, h.date)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Album() {
  const { trip } = useTripCtx();
  const nowMs = useNow();
  const phase = tripPhase({ targetAt: trip.target.at.toDate(), startDate: trip.startDate, endDate: trip.endDate, tz: trip.tz }, new Date(nowMs));
  const showRecap = trip.archived || phase === 'selesai';
  return (
    <main className="app-main">
      <div className="page-head">
        <h1>{showRecap ? 'Album & rekap' : 'Album'}</h1>
      </div>
      {showRecap && <Recap />}
      <div className="split-2">
        <div><AlbumLinks /></div>
        <div><Highlights /></div>
      </div>
    </main>
  );
}
