import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInvites } from '../data/hooks';
import { createInvite, createLinkInvite, inviteLink, inviteTitle, newInviteId, renewInvite, requestInviteEmail, revokeInvite } from '../data/invites';
import { removeMember, setMemberName, setRole } from '../data/trips';
import { isLinkInvite, type Invite, type InviteRole, type LinkUses, type Member, type Role, type WithId } from '../data/types';
import { isPlausibleEmail, normalizeEmail } from '../lib/email';
import { shareText } from '../lib/share';
import { Avatar } from '../ui/Avatar';
import { StateBlock, useAction, useToast } from '../ui/feedback';
import { Segmented } from '../ui/Segmented';
import { Sheet } from '../ui/Sheet';
import { CHECKIN_LABEL, RSVP_LABEL } from '../lib/status';
import { useTripCtx } from './TripShell';

export const ROLE_LABEL: Record<Role, string> = { owner: 'Pemilik', admin: 'Admin trip', editor: 'Editor', member: 'Anggota' };
// Bookings and payments belong to the owner and trip admins (Persiapan); editors edit the plan.
const ROLE_HELP = 'Editor ikut mengubah Jadwal, Tugas, Voting, dan pengeluaran. Booking dan pembayaran diurus pemilik dan admin trip.';
const ROLE_SELECT_HELP = 'Admin trip mengurus booking dan pembayaran di Persiapan. Editor mengubah Jadwal, Tugas, Voting, dan pengeluaran.';

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function inviteState(i: Invite, joined = 0): string {
  if (i.status === 'accepted') return 'Sudah diterima';
  if (i.status === 'revoked') return 'Dibatalkan';
  if (i.expiresAt.toMillis() <= Date.now()) return 'Kedaluwarsa';
  if (isLinkInvite(i)) return joined > 0 ? `${joined} orang sudah bergabung` : 'Belum dipakai';
  if (i.emailSentAt) return 'Email terkirim';
  if (i.emailRequested) return 'Email dalam antrean';
  return 'Menunggu';
}

function memberStatus(m: Member): string {
  return m.rsvp === 'tidak' ? 'Nggak ikut' : m.checkin ? CHECKIN_LABEL[m.checkin] : RSVP_LABEL[m.rsvp];
}

type InviteMode = 'link' | 'email';
const MODE_OPTIONS: { value: InviteMode; label: string }[] = [
  { value: 'link', label: 'Tautan undangan' },
  { value: 'email', label: 'Email' },
];
const USES_OPTIONS: { value: LinkUses; label: string }[] = [
  { value: 'once', label: 'Sekali pakai' },
  { value: 'many', label: 'Untuk grup' },
];
const USES_HINT: Record<LinkUses, string> = {
  once: 'Orang pertama yang membukanya ikut trip. Berlaku 7 hari.',
  many: 'Siapa pun yang membukanya bisa ikut sampai 7 hari, atau sampai kamu batalkan. Bagikan hanya di grup yang kamu percaya.',
};

function RoleField({ id, role, onChange }: { id: string; role: InviteRole; onChange: (r: InviteRole) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>Peran</label>
      <select id={id} aria-describedby={`${id}-hint`} value={role} onChange={(e) => onChange(e.target.value as InviteRole)}>
        <option value="member">Anggota</option>
        <option value="editor">Editor</option>
      </select>
      <span id={`${id}-hint`} className="hint">{ROLE_HELP}</span>
    </div>
  );
}

/**
 * Two ways in: a link to share by chat (one person, or a whole group), or an invite mailed to one
 * address. Also used on Persiapan, where `compact` keeps its own primary action (Buka Home or + Booking)
 * the only lime one.
 */
export function InviteForm({ compact = false }: { compact?: boolean }) {
  const { trip, tripId, user } = useTripCtx();
  const toast = useToast();
  const [mode, setMode] = useState<InviteMode>('link');
  const [uses, setUses] = useState<LinkUses>('once');
  const [email, setEmail] = useState('');
  const [role, setRoleValue] = useState<InviteRole>('member');
  const [created, setCreated] = useState<{ id: string; mode: InviteMode; email?: string; uses?: LinkUses } | null>(null);
  const makeLink = useAction((id: string) => createLinkInvite(tripId, id, trip.name, uses, role, user.uid));
  const sendMail = useAction((id: string) => createInvite(tripId, id, trip.name, email, role, user.uid, true));
  const action = mode === 'link' ? makeLink : sendMail;
  const btn = compact ? 'btn' : 'btn btn-primary';

  function switchMode(next: InviteMode) {
    setMode(next);
    setCreated(null);
    makeLink.setError(null);
    sendMail.setError(null);
  }

  async function submitLink(e: FormEvent) {
    e.preventDefault();
    const id = newInviteId(tripId);
    if (await makeLink.run(id)) setCreated({ id, mode: 'link', uses });
  }

  async function submitEmail(e: FormEvent) {
    e.preventDefault();
    if (!isPlausibleEmail(email)) return sendMail.setError('Periksa lagi alamat emailnya.');
    const id = newInviteId(tripId);
    if (await sendMail.run(id)) {
      setCreated({ id, mode: 'email', email: normalizeEmail(email) });
      setEmail('');
    }
  }

  async function copyLink(id: string) {
    toast((await copy(inviteLink(tripId, id))) ? 'Tautan disalin' : 'Tidak bisa menyalin otomatis');
  }

  async function shareLink(id: string) {
    const text = `Ikut trip ${trip.name} di Jalan Bareng: ${inviteLink(tripId, id)}`;
    const result = await shareText(text);
    if (result === 'unsupported') await copyLink(id);
  }

  return (
    <section className="section" aria-labelledby="invite-h">
      <h2 id="invite-h">Undang teman</h2>
      <div style={{ marginTop: 12 }}>
        <Segmented label="Cara mengundang" value={mode} options={MODE_OPTIONS} onChange={switchMode} />
      </div>
      {mode === 'link' ? (
        <form className="form" style={{ marginTop: 16 }} onSubmit={submitLink} noValidate>
          <div className="field">
            <span className="label">Untuk siapa</span>
            <Segmented label="Untuk siapa" value={uses} options={USES_OPTIONS} onChange={(v) => { setUses(v); setCreated(null); }} />
            <span className="hint">{USES_HINT[uses]}</span>
          </div>
          <RoleField id="inv-link-role" role={role} onChange={setRoleValue} />
          {makeLink.error && <p className="error-text" role="alert">{makeLink.error}</p>}
          <button className={btn} disabled={makeLink.busy}>Buat tautan</button>
        </form>
      ) : (
        <form className="form" style={{ marginTop: 16 }} onSubmit={submitEmail} noValidate>
          <div className="field">
            <label htmlFor="inv-email">Email teman</label>
            <input id="inv-email" type="email" autoComplete="off" aria-describedby="inv-email-hint" value={email} onChange={(e) => setEmail(e.target.value)} />
            <span id="inv-email-hint" className="hint">Kami kirim undangannya ke email ini. Berlaku 7 hari, hanya untuk email ini.</span>
          </div>
          <RoleField id="inv-role" role={role} onChange={setRoleValue} />
          {sendMail.error && <p className="error-text" role="alert">{sendMail.error}</p>}
          <button className={btn} disabled={sendMail.busy || !email}>Kirim undangan</button>
        </form>
      )}
      {created && created.mode === mode && !action.busy && (
        <div className="notice" style={{ marginTop: 16 }} role="status">
          {created.mode === 'link' ? (
            <p>{created.uses === 'once' ? 'Tautan sekali pakai siap.' : 'Tautan grup siap.'} Kirim lewat chat:</p>
          ) : (
            <p>
              Undangan untuk <strong>{created.email}</strong> masuk antrean email dan biasanya sampai dalam 10 menit. Bisa juga kirim tautannya lewat chat:
            </p>
          )}
          <p className="small invite-link">{inviteLink(tripId, created.id)}</p>
          <div className="chips">
            {created.mode === 'link' && (
              <button className="btn btn-sm" onClick={() => void shareLink(created.id)}>Bagikan</button>
            )}
            <button className="btn btn-sm" onClick={() => void copyLink(created.id)}>Salin tautan</button>
          </div>
        </div>
      )}
    </section>
  );
}

function InviteSheet({ invite, onClose }: { invite: WithId<Invite> | null; onClose: () => void }) {
  return (
    <Sheet open={invite !== null} title={invite ? inviteTitle(invite) : 'Undangan'} onClose={onClose}>
      {/* Keyed by invite, so an error from one invite never shows on the next one opened. */}
      {invite && <InviteBody key={invite.id} invite={invite} onClose={onClose} />}
    </Sheet>
  );
}

function InviteBody({ invite, onClose }: { invite: WithId<Invite>; onClose: () => void }) {
  const { tripId, members } = useTripCtx();
  const joined = members.filter((m) => m.inviteId === invite.id).length;
  const toast = useToast();
  const send = useAction((id: string) => requestInviteEmail(tripId, id), 'Email undangan masuk antrean');
  const renew = useAction((id: string) => renewInvite(tripId, id), 'Undangan diperpanjang 7 hari');
  const revoke = useAction((id: string) => revokeInvite(tripId, id), 'Undangan dibatalkan');
  const expired = invite.expiresAt.toMillis() <= Date.now();
  const busy = send.busy || renew.busy || revoke.busy;
  const error = send.error ?? renew.error ?? revoke.error;

  return (
    <div className="form">
      <p className="small muted">
        {ROLE_LABEL[invite.role]} · {inviteState(invite, joined)} · berlaku sampai{' '}
        {invite.expiresAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })}
      </p>
      {!expired && (
        <>
          <p className="small invite-link">{inviteLink(tripId, invite.id)}</p>
          <button className="btn" onClick={async () => toast((await copy(inviteLink(tripId, invite.id))) ? 'Tautan disalin' : 'Tidak bisa menyalin otomatis')}>
            Salin tautan
          </button>
          {!isLinkInvite(invite) && !invite.emailRequested && (
            <button className="btn" disabled={busy} onClick={() => void send.run(invite.id)}>Kirim lewat email</button>
          )}
        </>
      )}
      {expired && (
        <button className="btn" disabled={busy} onClick={() => void renew.run(invite.id)}>Perpanjang 7 hari</button>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button
        className="btn btn-danger"
        disabled={busy}
        onClick={async () => {
          if (await revoke.run(invite.id)) onClose();
        }}
      >
        {isLinkInvite(invite) ? 'Batalkan tautan' : 'Batalkan undangan'}
      </button>
    </div>
  );
}

function InviteList() {
  const { tripId, members } = useTripCtx();
  const invites = useInvites(tripId, true);
  const [openId, setOpenId] = useState<string | null>(null);
  // Accepted and cancelled invites stay in the database; only the ones still waiting are listed.
  const list = (invites.data ?? []).filter((i) => i.status === 'pending');
  const open = list.find((i) => i.id === openId) ?? null;
  return (
    <section className="section" aria-labelledby="invites-h">
      <h2 id="invites-h">Undangan terkirim</h2>
      <StateBlock status={invites.status} empty={list.length === 0} emptyText="Belum ada undangan yang menunggu.">
        <ul className="rows" style={{ marginTop: 12 }}>
          {list.map((i) => (
            <li key={i.id}>
              <button type="button" className="row-tap invite-row" onClick={() => setOpenId(i.id)}>
                <span className="grow">
                  <strong className="person-email">{inviteTitle(i)}</strong>
                  <span className="small muted" style={{ display: 'block' }}>
                    {ROLE_LABEL[i.role]} · {inviteState(i, members.filter((m) => m.inviteId === i.id).length)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </StateBlock>
      <InviteSheet invite={open} onClose={() => setOpenId(null)} />
    </section>
  );
}

function MemberLine({ m }: { m: WithId<Member> }) {
  const { me } = useTripCtx();
  return (
    <>
      <Avatar name={m.displayName} />
      <span className="grow">
        <strong>{m.displayName}{m.uid === me.uid ? ' (kamu)' : ''}</strong>
        <span className="small muted person-email">{m.email}</span>
        <span className="small" style={{ display: 'block' }}>{memberStatus(m)}</span>
      </span>
      <span className="person-state">{ROLE_LABEL[m.role]}</span>
    </>
  );
}

/** The owner manages one person at a time: role and removal live in this sheet, not on every row. */
function MemberSheet({ m, onClose }: { m: WithId<Member> | null; onClose: () => void }) {
  return (
    <Sheet open={m !== null} title={m?.displayName ?? 'Orang'} onClose={onClose}>
      {/* Keyed by person, so an error about one member never shows on the next one opened. */}
      {m && <MemberBody key={m.uid} m={m} onClose={onClose} />}
    </Sheet>
  );
}

function MemberBody({ m, onClose }: { m: WithId<Member>; onClose: () => void }) {
  const { tripId } = useTripCtx();
  const toast = useToast();
  const role = useAction((uid: string, r: Exclude<Role, 'owner'>) => setRole(tripId, uid, r), 'Peran diubah');
  const remove = useAction((uid: string) => removeMember(tripId, uid));
  return (
    <div className="form">
      <p className="small muted person-email">{m.email} · {memberStatus(m)}</p>
      <div className="field">
        <span className="label">Peran</span>
        <Segmented
          label={`Peran ${m.displayName}`}
          value={m.role === 'owner' ? null : m.role}
          options={[
            { value: 'member', label: 'Anggota' },
            { value: 'editor', label: 'Editor' },
            { value: 'admin', label: 'Admin trip' },
          ]}
          disabled={role.busy || remove.busy}
          onChange={(r) => void role.run(m.uid, r)}
        />
        <span className="hint">{ROLE_SELECT_HELP}</span>
      </div>
      {(role.error || remove.error) && <p className="error-text" role="alert">{role.error || remove.error}</p>}
      <button
        className="btn btn-danger"
        disabled={role.busy || remove.busy}
        onClick={async () => {
          if (!confirm(`Keluarkan ${m.displayName} dari trip? Aksesnya langsung hilang.`)) return;
          if (await remove.run(m.uid)) {
            toast(`${m.displayName} dikeluarkan`);
            onClose();
          }
        }}
      >
        Keluarkan dari trip
      </button>
    </div>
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
      <button className="btn" style={{ justifySelf: 'start' }} disabled={save.busy || !name.trim() || name === me.displayName}>Simpan nama</button>
    </form>
  );
}

export function Orang() {
  const { members, isOwner, tripId, me } = useTripCtx();
  const navigate = useNavigate();
  const leave = useAction(() => removeMember(tripId, me.uid));
  const [openUid, setOpenUid] = useState<string | null>(null);
  const sorted = [...members].sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.displayName.localeCompare(b.displayName, 'id')));
  // A removed member closes the sheet instead of leaving it on a stale person.
  const open = members.find((m) => m.uid === openUid) ?? null;
  return (
    <main className="app-main">
      <div className="page-head">
        <h1>Orang</h1>
      </div>
      <div className="split-2">
        <div>
          <ul className="rows member-rows">
            {sorted.map((m) => (
              <li key={m.uid}>
                {isOwner && m.uid !== me.uid && m.role !== 'owner' ? (
                  <button type="button" className="row-tap member-row" onClick={() => setOpenUid(m.uid)}>
                    <MemberLine m={m} />
                  </button>
                ) : (
                  <div className="member-row">
                    <MemberLine m={m} />
                  </div>
                )}
              </li>
            ))}
          </ul>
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
              {leave.error && <p className="error-text" role="alert">{leave.error}</p>}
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
      {isOwner && <MemberSheet m={open} onClose={() => setOpenUid(null)} />}
    </main>
  );
}
