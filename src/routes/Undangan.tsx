import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { switchAccount } from '../firebase/session';
import { acceptInvite } from '../data/invites';
import { isLinkInvite, type Invite } from '../data/types';
import { explainError } from '../ui/feedback';
import { AuthFrame } from './Auth';

type View =
  | { kind: 'loading' }
  | { kind: 'wrong-account' }
  | { kind: 'missing' }
  | { kind: 'member' }
  | { kind: 'ready'; invite: Invite }
  | { kind: 'revoked' }
  | { kind: 'used'; link: boolean }
  | { kind: 'expired' };

// Bookings and payments are run by the owner and trip admins; an invite only ever carries editor or member.
const ROLE_TEXT = { editor: 'editor (boleh ubah jadwal, tugas, voting, dan pengeluaran)', member: 'anggota' };

export function Undangan({ user }: { user: User }) {
  const { tripId = '', inviteId = '' } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = getDb();
      const isMember = await getDoc(doc(db, 'trips', tripId)).then((s) => s.exists(), () => false);
      if (!alive) return;
      if (isMember) return setView({ kind: 'member' });
      try {
        const snap = await getDoc(doc(db, 'trips', tripId, 'invites', inviteId));
        if (!alive) return;
        if (!snap.exists()) return setView({ kind: 'missing' });
        const inv = snap.data() as Invite;
        if (inv.status === 'revoked') return setView({ kind: 'revoked' });
        if (inv.status === 'accepted') return setView({ kind: 'used', link: isLinkInvite(inv) });
        if (inv.expiresAt.toMillis() <= Date.now()) return setView({ kind: 'expired' });
        setView({ kind: 'ready', invite: inv });
      } catch (e) {
        if (!alive) return;
        // The Rules only reveal an invite to the account it was sent to, and deny a missing one the
        // same way, so a denial cannot tell "not yours" from "does not exist".
        setView((e as { code?: string }).code === 'permission-denied' ? { kind: 'wrong-account' } : { kind: 'missing' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [tripId, inviteId]);

  async function accept(invite: Invite) {
    setBusy(true);
    setError(null);
    try {
      await acceptInvite(tripId, inviteId, invite, user);
      navigate(`/t/${tripId}`, { replace: true });
    } catch (e) {
      setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }

  const signedIn = (
    <p className="small muted">
      Kamu masuk sebagai <strong>{user.email}</strong>.
    </p>
  );

  let title: string;
  let body: React.ReactNode;
  switch (view.kind) {
    case 'loading':
      title = 'Undangan';
      body = <p className="loading-line" role="status">Memeriksa undangan…</p>;
      break;
    case 'member':
      title = 'Kamu sudah ikut trip ini';
      body = <Link className="btn btn-primary btn-wide" to={`/t/${tripId}`}>Buka trip</Link>;
      break;
    case 'ready':
      title = `Ikut “${view.invite.tripName}”?`;
      body = (
        <>
          <p>
            Kamu diundang sebagai {ROLE_TEXT[view.invite.role]}, berlaku sampai{' '}
            {view.invite.expiresAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}.
          </p>
          {signedIn}
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn btn-primary btn-wide" disabled={busy} onClick={() => accept(view.invite)}>
            {busy ? 'Bergabung…' : 'Terima undangan'}
          </button>
        </>
      );
      break;
    case 'wrong-account':
      title = 'Undangan ini tidak ada atau untuk akun lain';
      body = (
        <>
          <p>Tautan undangan hanya bisa dibuka email yang diundang. Masuk dengan email itu, atau minta tautan baru ke pemilik trip.</p>
          {signedIn}
          <button className="btn btn-primary btn-wide" onClick={() => switchAccount()}>Masuk dengan email yang diundang</button>
        </>
      );
      break;
    case 'revoked':
      title = 'Undangan sudah dibatalkan';
      body = <p>Minta pemilik trip mengirim undangan baru.</p>;
      break;
    case 'used':
      title = 'Undangan sudah dipakai';
      body = view.link
        ? <p>Tautan ini sekali pakai dan sudah dipakai orang lain. Minta tautan baru ke pemilik trip.</p>
        : <p>Setiap undangan hanya berlaku sekali.</p>;
      break;
    case 'expired':
      title = 'Undangan sudah kedaluwarsa';
      body = <p>Minta pemilik trip memperpanjang atau mengirim undangan baru.</p>;
      break;
    default:
      title = 'Undangan tidak ditemukan';
      body = <p>Periksa lagi tautannya, atau minta undangan baru.</p>;
  }

  return (
    <AuthFrame title={title} links={<p><Link className="tap-link" to="/?pilih=1">Ke daftar trip</Link></p>}>
      <div className="form">{body}</div>
    </AuthFrame>
  );
}
