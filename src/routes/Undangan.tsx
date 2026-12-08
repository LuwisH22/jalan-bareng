import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { switchAccount } from '../firebase/session';
import { acceptInvite } from '../data/invites';
import type { Invite } from '../data/types';
import { explainError } from '../ui/feedback';

type View =
  | { kind: 'loading' }
  | { kind: 'wrong-account' }
  | { kind: 'missing' }
  | { kind: 'member' }
  | { kind: 'ready'; invite: Invite }
  | { kind: 'revoked' }
  | { kind: 'used' }
  | { kind: 'expired' };

const ROLE_TEXT = { editor: 'editor (boleh ubah jadwal dan booking)', member: 'anggota' };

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
        if (inv.status === 'accepted') return setView({ kind: 'used' });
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

  let body: React.ReactNode;
  switch (view.kind) {
    case 'loading':
      body = <p className="loading-line">Memeriksa undangan…</p>;
      break;
    case 'member':
      body = (
        <>
          <h1>Kamu sudah ikut trip ini</h1>
          <Link className="btn btn-primary" to={`/t/${tripId}`}>Buka trip</Link>
        </>
      );
      break;
    case 'ready':
      body = (
        <>
          <h1>Ikut “{view.invite.tripName}”?</h1>
          <p>
            Kamu diundang sebagai {ROLE_TEXT[view.invite.role]}. Undangan berlaku sampai{' '}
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
      body = (
        <>
          <h1>Undangan ini tidak ada atau untuk akun lain</h1>
          <p>
            Tautan undangan hanya bisa dibuka oleh email yang diundang, jadi meneruskannya ke orang lain tidak memberi akses.
            Kalau kamu memang diundang, masuk dengan email itu. Kalau masih tidak bisa, minta tautan baru ke pemilik trip.
          </p>
          {signedIn}
          <button className="btn btn-primary btn-wide" onClick={() => switchAccount()}>Masuk dengan email yang diundang</button>
        </>
      );
      break;
    case 'revoked':
      body = <><h1>Undangan sudah dibatalkan</h1><p>Minta pemilik trip mengirim undangan baru.</p></>;
      break;
    case 'used':
      body = <><h1>Undangan sudah dipakai</h1><p>Setiap undangan hanya berlaku sekali.</p></>;
      break;
    case 'expired':
      body = <><h1>Undangan sudah kedaluwarsa</h1><p>Minta pemilik trip memperpanjang atau mengirim undangan baru.</p></>;
      break;
    default:
      body = <><h1>Undangan tidak ditemukan</h1><p>Periksa lagi tautannya, atau minta undangan baru.</p></>;
  }

  return (
    <main className="auth-page">
      <div className="auth-inner">
        <p className="wordmark">Jalan Bareng</p>
        {body}
        <Link className="small" to="/?pilih=1">Ke daftar trip</Link>
      </div>
    </main>
  );
}
