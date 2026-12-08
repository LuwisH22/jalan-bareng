import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  applyActionCode,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, getDb, projectId, usingEmulators } from '../firebase/app';
import { signOutClean, useAuthUser } from '../firebase/session';
import { normalizeEmail } from '../lib/email';
import { explainError } from '../ui/feedback';

function safeNext(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
}

/**
 * Signed-out screens and the invite page share one ticket: a deep green stub with the wordmark and the
 * title, notches at the seam, the form on cream below. Links that leave the screen sit under the ticket.
 */
export function AuthFrame({ title, intro, children, links }: { title: string; intro?: string; children: React.ReactNode; links?: React.ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-inner">
        <div className="auth-ticket">
          <div className="auth-ticket-head">
            <p className="wordmark">Jalan Bareng</p>
            <h1>{title}</h1>
            {intro && <p className="auth-intro">{intro}</p>}
          </div>
          <div className="auth-ticket-body">{children}</div>
        </div>
        {links && <div className="auth-links">{links}</div>}
      </div>
    </main>
  );
}

export function Masuk() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('lanjut'));
  const navigate = useNavigate();
  const { user } = useAuthUser();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user && !params.get('ganti')) return <Navigate to={user.emailVerified ? next : `/verifikasi?lanjut=${encodeURIComponent(next)}`} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      navigate(cred.user.emailVerified ? next : `/verifikasi?lanjut=${encodeURIComponent(next)}`, { replace: true });
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title={params.get('ganti') ? 'Masuk dengan akun lain' : 'Masuk'}
      intro="Khusus teman yang diundang."
      links={
        <>
          <p>Belum punya akun? <Link className="tap-link" to={`/daftar?lanjut=${encodeURIComponent(next)}`}>Buat akun</Link></p>
          <p><Link className="tap-link" to="/lupa-sandi">Lupa kata sandi</Link></p>
        </>
      }
    >
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" aria-describedby="email-hint" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <span id="email-hint" className="hint">Pakai email yang menerima undangan.</span>
        </div>
        <div className="field">
          <label htmlFor="password">Kata sandi</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary btn-wide" disabled={busy || !email || !password}>
          {busy ? 'Masuk…' : 'Masuk'}
        </button>
      </form>
    </AuthFrame>
  );
}

export function Daftar() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('lanjut'));
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim() });
      await setDoc(doc(getDb(), 'users', cred.user.uid), {
        email: normalizeEmail(email),
        emailLower: normalizeEmail(email),
        displayName: name.trim(),
        notifyChannel: 'off',
      });
      await sendEmailVerification(cred.user);
      navigate(`/verifikasi?lanjut=${encodeURIComponent(next)}`, { replace: true });
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title="Buat akun"
      links={<p>Sudah punya akun? <Link className="tap-link" to={`/masuk?lanjut=${encodeURIComponent(next)}`}>Masuk</Link></p>}
    >
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="name">Nama panggilan</label>
          <input id="name" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" aria-describedby="email-hint" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <span id="email-hint" className="hint">Kami kirim tautan verifikasi ke sini.</span>
        </div>
        <div className="field">
          <label htmlFor="password">Kata sandi</label>
          <input id="password" type="password" autoComplete="new-password" minLength={6} aria-describedby="password-hint" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <span id="password-hint" className="hint">Minimal 6 karakter.</span>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary btn-wide" disabled={busy || !name.trim() || !email || password.length < 6}>
          {busy ? 'Membuat akun…' : 'Buat akun'}
        </button>
      </form>
    </AuthFrame>
  );
}

async function verifyViaEmulator(email: string) {
  const res = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${projectId}/oobCodes`);
  const { oobCodes } = (await res.json()) as { oobCodes: { email: string; requestType: string; oobCode: string }[] };
  const code = [...oobCodes].reverse().find((c) => c.requestType === 'VERIFY_EMAIL' && c.email.toLowerCase() === email.toLowerCase());
  if (!code) throw new Error('Kode verifikasi tidak ditemukan di emulator.');
  await applyActionCode(auth, code.oobCode);
}

export function Verifikasi() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('lanjut'));
  const navigate = useNavigate();
  const { user, loading } = useAuthUser();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return null;
  if (!user) return <Navigate to={`/masuk?lanjut=${encodeURIComponent(next)}`} replace />;
  if (user.emailVerified) return <Navigate to={next} replace />;

  async function check() {
    if (!user) return;
    setBusy(true);
    try {
      await user.reload();
      await user.getIdToken(true);
      if (auth.currentUser?.emailVerified) navigate(next, { replace: true });
      else setMessage('Belum terverifikasi. Buka tautan di email dulu, lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!user) return;
    try {
      await sendEmailVerification(user);
      setMessage('Tautan baru sudah dikirim. Cek juga folder spam.');
    } catch (e) {
      setMessage(explainError(e));
    }
  }

  return (
    <AuthFrame title="Verifikasi email" intro={`Buka tautan yang kami kirim ke ${user.email}, lalu kembali ke sini.`}>
      <div className="form">
        <button className="btn btn-primary btn-wide" onClick={check} disabled={busy}>
          Sudah, cek lagi
        </button>
        <button className="btn btn-wide" onClick={resend}>
          Kirim ulang tautan
        </button>
        {usingEmulators && (
          <button
            className="btn btn-quiet btn-wide"
            onClick={async () => {
              await verifyViaEmulator(user.email ?? '');
              await check();
            }}
          >
            Verifikasi otomatis (khusus emulator)
          </button>
        )}
        {message && <p role="status">{message}</p>}
        <button className="link-btn" style={{ justifySelf: 'start' }} onClick={() => signOutClean()}>
          Pakai akun lain
        </button>
      </div>
    </AuthFrame>
  );
}

export function LupaSandi() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setSent(true);
    } catch (err) {
      setError(explainError(err));
    }
  }

  return (
    <AuthFrame title="Atur ulang kata sandi" links={<p><Link className="tap-link" to="/masuk">Kembali ke Masuk</Link></p>}>
      {sent ? (
        <p role="status">Kalau email itu terdaftar, tautannya sudah dikirim. Cek juga folder spam.</p>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="email" aria-describedby="email-hint" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <span id="email-hint" className="hint">Kami kirim tautan untuk membuat kata sandi baru.</span>
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn btn-primary btn-wide" disabled={!email}>
            Kirim tautan
          </button>
        </form>
      )}
    </AuthFrame>
  );
}
