import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInvites } from '../data/hooks';
import { createInvite, inviteLink, newInviteId, renewInvite, requestInviteEmail, revokeInvite } from '../data/invites';
import { removeMember, setMemberName, setRole } from '../data/trips';
import type { Invite, InviteRole, Member, Role, WithId } from '../data/types';
import { isPlausibleEmail, normalizeEmail } from '../lib/email';
import { StateBlock, useAction, useToast } from '../ui/feedback';
import { CHECKIN_LABEL, RSVP_LABEL } from '../lib/status';
import { useTripCtx } from './TripShell';

export const ROLE_LABEL: Record<Role, string> = { owner: 'Pemilik', admin: 'Admin trip', editor: 'Editor', member: 'Anggota' };
const ROLE_HELP = 'Editor boleh mengubah jadwal dan voting. Anggota mengurus RSVP, check-in, daftar, dan pengeluaran sendiri. Admin trip diberikan pemilik setelah orangnya bergabung.';
const ROLE_SELECT_HELP = 'Admin trip mengurus booking, pembayaran, dan persiapan. Editor mengubah jadwal dan voting.';

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function inviteState(i: Invite): string {
  if (i.status === 'accepted') return 'Sudah diterima';
  if (i.status === 'revoked') return 'Dibatalkan';
  if (i.expiresAt.toMillis() <= Date.now()) return 'Kedaluwarsa';
  if (i.emailSentAt) return 'Email terkirim';
  if (i.emailRequested) return 'Email dalam antrean';
  return 'Menunggu';
}

/** Also used on Persiapan (compact: without the explanation paragraph) so inviting works during preparation. */
export function InviteForm({ compact = false }: { compact?: boolean }) {
  const { trip, tripId, user } = useTripCtx();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [role, setRoleValue] = useState<InviteRole>('member');
  const [created, setCreated] = useState<{ id: string; email: string } | null>(null);
  const create = useAction((id: string) => createInvite(tripId, id, trip.name, email, role, user.uid));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isPlausibleEmail(email)) return create.setError('Periksa lagi alamat emailnya.');
    const id = newInviteId(tripId);
    if (await create.run(id)) {
      setCreated({ id, email: normalizeEmail(email) });
      setEmail('');
    }
  }

  return (
    <section className="section" aria-labelledby="invite-h">
      <h2 id="invite-h">Undang teman</h2>
      {!compact && (
        <p className="muted" style={{ margin: '8px 0 12px' }}>
          Undangan terikat ke satu email dan berlaku 7 hari. Teman harus masuk dengan email itu dan memverifikasinya.
        </p>
      )}
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="inv-email">Email teman</label>
          <input id="inv-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          {compact && <span className="hint">Berlaku 7 hari, hanya untuk email ini.</span>}
        </div>
        <div className="field">
          <label htmlFor="inv-role">Peran</label>
          <select id="inv-role" value={role} onChange={(e) => setRoleValue(e.target.value as 'member' | 'editor')}>
            <option value="member">Anggota</option>
            <option value="editor">Editor</option>
          </select>
          <span className="hint">{ROLE_HELP}</span>
        </div>
        {create.error && <p className="error-text" role="alert">{create.error}</p>}
        <button className={compact ? 'btn' : 'btn btn-primary'} disabled={create.busy || !email}>Buat undangan</button>
      </form>
      {created && (
        <div className="notice" style={{ marginTop: 16 }} role="status">
          <p>
            Undangan untuk <strong>{created.email}</strong> siap. Kirim tautannya lewat chat:
          </p>
          <p className="small" style={{ margin: '8px 0', wordBreak: 'break-all' }}>{inviteLink(tripId, created.id)}</p>
          <div className="chips">
            <button className="btn btn-sm" onClick={async () => toast((await copy(inviteLink(tripId, created.id))) ? 'Tautan disalin' : 'Tidak bisa menyalin otomatis')}>
              Salin tautan
            </button>
            <button className="btn btn-sm" onClick={async () => { await requestInviteEmail(tripId, created.id); toast('Email undangan masuk antrean'); }}>
              Kirim lewat email
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function InviteList() {
  const { tripId } = useTripCtx();
  const toast = useToast();
  const invites = useInvites(tripId, true);
  const list = (invites.data ?? []).filter((i) => i.status !== 'accepted');
  return (
    <section className="section" aria-labelledby="invites-h">
      <h2 id="invites-h">Undangan terkirim</h2>
      <StateBlock status={invites.status} empty={list.length === 0} emptyText="Belum ada undangan yang menunggu.">
        <ul className="rows" style={{ marginTop: 12 }}>
          {list.map((i: WithId<Invite>) => {
            const open = i.status === 'pending';
            const expired = i.expiresAt.toMillis() <= Date.now();
            return (
              <li key={i.id}>
                <div className="row-main" style={{ flexWrap: 'wrap' }}>
                  <span className="grow">
                    <strong>{i.emailLower}</strong>
                    <span className="small muted" style={{ display: 'block' }}>
                      {ROLE_LABEL[i.role]} · {inviteState(i)}
                    </span>
                  </span>
                  {open && !expired && (
                    <button className="btn btn-sm" onClick={async () => toast((await copy(inviteLink(tripId, i.id))) ? 'Tautan disalin' : 'Tidak bisa menyalin otomatis')}>
                      Salin tautan
                    </button>
                  )}
                  {open && !i.emailRequested && !expired && (
                    <button className="btn btn-sm" onClick={async () => { await requestInviteEmail(tripId, i.id); toast('Email undangan masuk antrean'); }}>
                      Kirim email
                    </button>
                  )}
                  {open && expired && (
                    <button className="btn btn-sm" onClick={() => renewInvite(tripId, i.id)}>Perpanjang 7 hari</button>
                  )}
                  {open && (
                    <button className="btn btn-sm btn-danger" onClick={async () => { await revokeInvite(tripId, i.id); toast('Undangan dibatalkan'); }}>
                      Batalkan
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </StateBlock>
    </section>
  );
}

function MemberRow({ m }: { m: WithId<Member> }) {
  const { tripId, isOwner, me } = useTripCtx();
  const toast = useToast();
  const isMe = m.uid === me.uid;
  const role = useAction((r: Exclude<Role, 'owner'>) => setRole(tripId, m.uid, r), 'Peran diubah');
  const remove = useAction(() => removeMember(tripId, m.uid));
  const status = m.rsvp === 'tidak' ? 'Nggak ikut' : m.checkin ? CHECKIN_LABEL[m.checkin] : RSVP_LABEL[m.rsvp];

  return (
    <li>
      <div className="row-main" style={{ flexWrap: 'wrap' }}>
        <span className="initial" aria-hidden="true">{m.displayName.slice(0, 1)}</span>
        <span className="grow">
          <strong>{m.displayName}{isMe ? ' (kamu)' : ''}</strong>
          <span className="small muted" style={{ display: 'block' }}>{m.email} · {status}</span>
        </span>
        {isOwner && !isMe && m.role !== 'owner' ? (
          <>
            <label className="visually-hidden" htmlFor={`role-${m.uid}`}>Peran {m.displayName}</label>
            <select
              id={`role-${m.uid}`}
              value={m.role}
              style={{ width: 'auto' }}
              aria-describedby="role-help"
              onChange={(e) => role.run(e.target.value as Exclude<Role, 'owner'>)}
            >
              <option value="member">Anggota</option>
              <option value="editor">Editor</option>
              <option value="admin">Admin trip</option>
            </select>
            <button
              className="btn btn-sm btn-danger"
              onClick={async () => {
                if (!confirm(`Keluarkan ${m.displayName} dari trip? Aksesnya langsung hilang.`)) return;
                if (await remove.run()) toast(`${m.displayName} dikeluarkan`);
              }}
            >
              Keluarkan
            </button>
          </>
        ) : (
          <span className="person-state">{ROLE_LABEL[m.role]}</span>
        )}
      </div>
      {(role.error || remove.error) && <p className="error-text">{role.error || remove.error}</p>}
    </li>
  );
}

function MyName() {
  const { tripId, me } = useTripCtx();
  const [name, setName] = useState(me.displayName);
  const save = useAction(() => setMemberName(tripId, me.uid, name), 'Nama disimpan');
  return (
    <form className="form section" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
      <div className="field">
        <label htmlFor="my-name">Namamu di trip ini</label>
        <input id="my-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </div>
      {save.error && <p className="error-text">{save.error}</p>}
      <button className="btn" disabled={save.busy || !name.trim() || name === me.displayName}>Simpan nama</button>
    </form>
  );
}

export function Orang() {
  const { members, isOwner, tripId, me } = useTripCtx();
  const navigate = useNavigate();
  const leave = useAction(() => removeMember(tripId, me.uid));
  const sorted = [...members].sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.displayName.localeCompare(b.displayName, 'id')));
  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Orang</h1>
      </div>
      <div className="split-2">
        <div>
          <ul className="rows">
            {sorted.map((m) => <MemberRow key={m.uid} m={m} />)}
          </ul>
          {isOwner && members.length > 1 && <p id="role-help" className="small muted" style={{ marginTop: 8 }}>{ROLE_SELECT_HELP}</p>}
          <MyName />
          {!isOwner && (
            <section className="section">
              <button
                className="btn btn-danger"
                onClick={async () => {
                  if (!confirm('Keluar dari trip ini? Kamu perlu undangan baru untuk masuk lagi.')) return;
                  if (await leave.run()) navigate('/?pilih=1', { replace: true });
                }}
              >
                Keluar dari trip
              </button>
            </section>
          )}
        </div>
        {isOwner && (
          <div>
            <InviteForm />
            <InviteList />
          </div>
        )}
      </div>
    </main>
  );
}
