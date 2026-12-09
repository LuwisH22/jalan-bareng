import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { usePolls, useTasks, useVotes } from '../data/hooks';
import { addTask, closePoll, createPoll, deletePoll, deleteTask, setTaskDone, setVote } from '../data/contrib';
import type { Poll, WithId } from '../data/types';
import { formatDateShort } from '../lib/time';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { Progress } from '../ui/Progress';
import { Sheet } from '../ui/Sheet';
import { useTripCtx } from './TripShell';

function Tasks() {
  const { tripId, members, actor, canEdit, me, nameOf } = useTripCtx();
  const tasks = useTasks(tripId);
  const [title, setTitle] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const add = useAction(() => addTask(tripId, { title, assigneeUid: assignee || null, dueDate: due || null }, actor));
  const toggle = useAction((id: string, done: boolean) => setTaskDone(tripId, id, done, actor));
  const list = [...(tasks.data ?? [])].sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  const done = list.filter((t) => t.done).length;

  return (
    <section aria-labelledby="task-h">
      <div className="section-head">
        <h2 id="task-h">Tugas</h2>
      </div>
      {list.length > 0 && <Progress value={done} max={list.length} suffix="beres" />}
      <StateBlock status={tasks.status} empty={list.length === 0} emptyText="Belum ada tugas.">
        <ul className="rows" style={{ marginTop: 12 }}>
          {list.map((t) => {
            const mayToggle = canEdit || t.createdBy === me.uid || t.assigneeUid === me.uid;
            const meta = [
              t.assigneeUid ? nameOf(t.assigneeUid) : 'Siapa saja',
              t.dueDate ? `paling lambat ${formatDateShort(t.dueDate)}` : null,
              t.done && t.doneBy ? `dicentang ${nameOf(t.doneBy)}` : null,
            ].filter(Boolean).join(' · ');
            return (
              <li key={t.id}>
                <div className="row-main">
                  <div className="grow">
                  <label className="task-row">
                    <input
                      className="task-check"
                      type="checkbox"
                      checked={t.done}
                      disabled={!mayToggle}
                      aria-describedby={`tk-m-${t.id}`}
                      onChange={(e) => toggle.run(t.id, e.target.checked)}
                    />
                    <span className={`task-label${t.done ? ' is-done' : ''}`}>{t.title}</span>
                  </label>
                  <span id={`tk-m-${t.id}`} className="small muted task-meta">{meta}</span>
                  </div>
                  {(canEdit || t.createdBy === me.uid) && (
                    <button className="icon-btn" aria-label={`Hapus tugas ${t.title}`} onClick={() => deleteTask(tripId, t.id)}><Icon name="close" size={20} /></button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </StateBlock>
      {toggle.error && <p className="error-text">{toggle.error}</p>}
      <form className="form" style={{ marginTop: 12 }} onSubmit={async (e) => { e.preventDefault(); if (title.trim() && (await add.run())) { setTitle(''); setDue(''); } }}>
        <div className="field">
          <label htmlFor="task-new">Tugas baru</label>
          <input id="task-new" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="form-row">
          <div className="field">
            <label htmlFor="task-who">Untuk</label>
            <select id="task-who" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Siapa saja</option>
              {members.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="task-due">Tenggat</label>
            <input id="task-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
        </div>
        <button className="btn" disabled={!title.trim() || add.busy}>Tambah tugas</button>
      </form>
    </section>
  );
}

function PollCard({ poll, onRemove, removing }: { poll: WithId<Poll>; onRemove: (id: string) => Promise<unknown>; removing: boolean }) {
  const { tripId, me, canEdit, members, nameOf } = useTripCtx();
  const votes = useVotes(tripId, poll.id);
  const close = useAction(() => closePoll(tripId, poll.id), 'Voting ditutup');
  const list = votes.data ?? [];
  const mine = list.find((v) => v.uid === me.uid)?.optionIds ?? [];
  const count = (id: string) => list.filter((v) => v.optionIds.includes(id));
  const top = Math.max(0, ...poll.options.map((o) => count(o.id).length));
  const vote = useAction((ids: string[]) => setVote(tripId, poll.id, me.uid, ids));
  const open = poll.status === 'open';

  return (
    <li className="stub" style={{ listStyle: 'none' }}>
      <h3>{poll.question}</h3>
      <p className="small muted">{open ? `${list.length} dari ${members.length} sudah memilih · boleh lebih dari satu` : poll.insertedItemId ? 'Selesai, sudah masuk jadwal' : 'Voting ditutup'}</p>
      <ul className="rows" style={{ marginTop: 12 }}>
        {poll.options.map((o) => {
          const voters = count(o.id);
          const leading = voters.length > 0 && voters.length === top;
          return (
            <li key={o.id}>
              <div className="row-main">
                <label className="check grow">
                  <input
                    type="checkbox"
                    disabled={!open || vote.busy}
                    checked={mine.includes(o.id)}
                    onChange={(e) => vote.run(e.target.checked ? [...mine, o.id] : mine.filter((x) => x !== o.id))}
                  />
                  <span>
                    {o.label}
                    <span className="small muted" style={{ display: 'block' }}>
                      {voters.length ? voters.map((v) => nameOf(v.uid)).join(', ') : 'belum ada'}
                    </span>
                  </span>
                </label>
                <span className={`vote-count${leading ? ' is-leading' : ''}`}>
                  <strong className="nums">{voters.length}</strong>
                  <span className="visually-hidden"> suara</span>
                  {leading && <><Icon name="check" size={16} /><span className="vote-lead">Terbanyak</span></>}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {vote.error && <p className="error-text">{vote.error}</p>}
      {canEdit && (
        <div className="chips" style={{ marginTop: 12 }}>
          {open && (
            <button className="btn btn-sm" disabled={close.busy} onClick={() => close.run()}>
              {close.busy ? 'Menutup…' : 'Tutup voting'}
            </button>
          )}
          <button
            className="btn btn-sm btn-danger"
            disabled={removing}
            onClick={() => { if (confirm('Hapus voting ini?')) void onRemove(poll.id); }}
          >
            Hapus
          </button>
        </div>
      )}
      {close.error && <p className="error-text" role="alert">Voting belum bisa ditutup. {close.error}</p>}
    </li>
  );
}

function NewPoll({ onDone }: { onDone: () => void }) {
  const { tripId, actor } = useTripCtx();
  const [question, setQuestion] = useState('');
  const [kind, setKind] = useState<Poll['kind']>('place');
  const [options, setOptions] = useState('');
  const create = useAction(async () => {
    const opts = options.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 12)
      .map((label, i) => ({ id: `o${i}`, label, ...(kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(label) ? { date: label } : {}) }));
    return createPoll(tripId, { question: question.trim(), kind, options: opts }, actor);
  }, 'Voting dibuat');
  const count = options.split('\n').filter((s) => s.trim()).length;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return create.setError('Tulis pertanyaannya.');
    if (count < 2) return create.setError('Butuh minimal dua pilihan.');
    if (await create.run()) onDone();
  }
  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="p-q">Pertanyaan</label>
        <input id="p-q" value={question} maxLength={120} onChange={(e) => setQuestion(e.target.value)} placeholder="Makan malam hari kedua di mana?" />
      </div>
      <div className="field">
        <label htmlFor="p-kind">Jenis</label>
        <select id="p-kind" value={kind} onChange={(e) => setKind(e.target.value as Poll['kind'])}>
          <option value="place">Tempat</option>
          <option value="plan">Rencana kegiatan</option>
          <option value="date">Tanggal</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="p-opts">Pilihan, satu per baris</label>
        <textarea id="p-opts" value={options} onChange={(e) => setOptions(e.target.value)} />
        {kind === 'date' && <span className="hint">Untuk tanggal, tulis dalam format 2027-01-17 supaya bisa langsung masuk ke hari yang tepat.</span>}
      </div>
      {create.error && <p className="error-text" role="alert">{create.error}</p>}
      <div className="sheet-actions">
        <button className="btn btn-primary btn-wide" disabled={create.busy}>Buat voting</button>
      </div>
    </form>
  );
}

function Polls() {
  const { tripId, canEdit } = useTripCtx();
  const polls = usePolls(tripId);
  const [creating, setCreating] = useState(false);
  // Lives here, not in PollCard: a delete removes the card locally first, so a refused delete
  // brings back a fresh card that would have lost the error.
  const remove = useAction((id: string) => deletePoll(tripId, id), 'Voting dihapus');
  const list = [...(polls.data ?? [])].sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed'));
  return (
    <section className="section" id="voting" aria-labelledby="poll-h">
      <div className="section-head">
        <h2 id="poll-h" tabIndex={-1}>Voting</h2>
        {canEdit && <button className="btn btn-sm" onClick={() => setCreating(true)}><Icon name="plus" size={20} /> Voting</button>}
      </div>
      <StateBlock status={polls.status} empty={list.length === 0} emptyText={canEdit ? 'Belum ada voting.' : 'Belum ada voting dari editor.'}>
        <ul style={{ display: 'grid', gap: 16, padding: 0, margin: 0 }}>
          {list.map((p) => <PollCard key={p.id} poll={p} onRemove={remove.run} removing={remove.busy} />)}
        </ul>
      </StateBlock>
      {remove.error && <p className="error-text" role="alert" style={{ marginTop: 12 }}>Voting belum bisa dihapus. {remove.error}</p>}
      <Sheet open={creating} title="Voting baru" onClose={() => setCreating(false)}>
        {creating && <NewPoll onDone={() => setCreating(false)} />}
      </Sheet>
    </section>
  );
}

export function Lists() {
  const { tripId } = useTripCtx();
  const location = useLocation();
  const tasks = useTasks(tripId);
  const polls = usePolls(tripId);
  const settled = tasks.status !== 'loading' && polls.status !== 'loading';
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!location.hash || !settled || done.current === location.hash) return;
    const el = document.getElementById(location.hash.slice(1));
    if (!el) return;
    done.current = location.hash;
    el.scrollIntoView();
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [location.hash, settled]);
  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Tugas & voting</h1>
      </div>
      <div className="split-2">
        <Tasks />
        <Polls />
      </div>
    </main>
  );
}
