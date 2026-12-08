import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { useDevices, useMembers, useMyMemberships, useProfile, useTestSends, useTrip } from '../data/hooks';
import { requestTestSend, setNotifyChannel } from '../data/settings';
import type { NotifyChannel } from '../data/types';
import { isTrustedDevice, persistentCacheOn, setTrustedDevice, wipeLocalData } from '../firebase/app';
import { signOutClean, switchAccount } from '../firebase/session';
import { deviceId, disablePush, enablePush, PushDenied, pushEnabledHere, pushSupport, removeDevice, type PushSupport } from '../push/push';
import { StateBlock, useAction } from '../ui/feedback';
import { Icon } from '../ui/Icon';
import { AccountMenu } from './TripShell';

// Push is part of the setup on every phone, so Email-only and Nonaktif are no longer offered.
const CHANNELS: { value: NotifyChannel; label: string }[] = [
  { value: 'push', label: 'Push' },
  { value: 'both', label: 'Keduanya' },
];

function IosSteps() {
  return (
    <div className="notice">
      <p><strong>Di iPhone, notifikasi hanya jalan dari Layar Utama.</strong></p>
      <ol style={{ margin: '8px 0 0', paddingLeft: 20 }}>
        <li>Buka halaman ini di Safari.</li>
        <li>Ketuk tombol Bagikan, lalu pilih <strong>Tambah ke Layar Utama</strong>.</li>
        <li>Buka Jalan Bareng dari ikon baru di Layar Utama, lalu kembali ke Pengaturan.</li>
      </ol>
      <p className="small" style={{ marginTop: 8 }}>Sambil menunggu, pilih Keduanya supaya pengingat tetap sampai lewat email.</p>
    </div>
  );
}

function PushPanel({ uid, channel }: { uid: string; channel: NotifyChannel }) {
  const devices = useDevices(uid);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [here, setHere] = useState(() => pushEnabledHere(uid));
  const [denied, setDenied] = useState(() => 'Notification' in window && Notification.permission === 'denied');
  useEffect(() => {
    void pushSupport().then(setSupport);
  }, []);
  const enable = useAction(async () => {
    try {
      await enablePush(uid);
      setHere(true);
    } catch (e) {
      if (e instanceof PushDenied) {
        setDenied(true);
        return;
      }
      throw e;
    }
  }, 'Notifikasi aktif di perangkat ini', { waitForServer: true });
  const disable = useAction(async () => {
    await disablePush(uid);
    setHere(false);
  }, 'Notifikasi dimatikan di perangkat ini', { waitForServer: true });
  const drop = useAction((id: string) => removeDevice(uid, id), 'Perangkat dilepas');
  const list = devices.data ?? [];
  const wantsPush = channel === 'push' || channel === 'both';
  const thisId = deviceId();

  return (
    <div className="push-panel">
      <h3>Push di perangkat</h3>
      {support === null && <p className="small muted">Memeriksa browser ini…</p>}
      {support === 'not-configured' && (
        <p className="small">Push belum disiapkan untuk aplikasi ini. Pilih Keduanya supaya pengingat tetap sampai lewat email.</p>
      )}
      {support === 'unsupported' && <p className="small">Browser ini tidak mendukung notifikasi push. Pilih Keduanya, atau buka dari Chrome, Edge, Firefox, atau Safari terbaru.</p>}
      {support === 'ios-needs-install' && <IosSteps />}
      {support === 'ok' && denied && (
        <p className="small">
          Izin notifikasi sedang ditolak. Izinkan Notifikasi lewat ikon gembok di bilah alamat, lalu muat ulang halaman ini.
        </p>
      )}
      {support === 'ok' && !denied && !here && (
        <div className="field">
          <button className="btn btn-primary" style={{ justifySelf: 'start' }} aria-describedby="push-hint" onClick={() => enable.run()} disabled={enable.busy}>
            {enable.busy ? 'Meminta izin…' : 'Aktifkan di perangkat ini'}
          </button>
          <span id="push-hint" className="hint">Browser akan menanyakan izin. Pilih Izinkan.</span>
        </div>
      )}
      {support === 'ok' && here && (
        <div className="row-main">
          <span className="grow">Aktif di perangkat ini.</span>
          <button className="btn btn-sm" onClick={() => disable.run()} disabled={disable.busy}>Matikan di sini</button>
        </div>
      )}
      {(enable.error || disable.error || drop.error) && <p className="error-text" role="alert">{enable.error ?? disable.error ?? drop.error}</p>}

      {(support === 'ok' || list.length > 0) && (
      <StateBlock status={devices.status} empty={list.length === 0} emptyText="Belum ada perangkat yang menerima push.">
        <ul className="rows">
          {list.map((d) => (
            <li key={d.id}>
              <div className="row-main">
                <span className="grow">
                  {d.label}
                  {d.id === thisId && <span className="small muted"> · perangkat ini</span>}
                </span>
                <button className="icon-btn" aria-label={`Lepas ${d.label}${d.id === thisId ? ' (perangkat ini)' : ''}`} disabled={drop.busy || disable.busy} onClick={() => (d.id === thisId ? disable.run() : drop.run(d.id))}>
                  <Icon name="close" size={20} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      </StateBlock>
      )}
      {wantsPush && devices.status === 'live' && list.length === 0 && (
        channel === 'push'
          ? <p className="error-text">Push belum punya perangkat, jadi pengingat belum bisa sampai. Aktifkan di perangkat ini, atau pilih Keduanya.</p>
          : <p className="small">Push belum punya perangkat, jadi untuk sementara pengingat hanya lewat email.</p>
      )}
    </div>
  );
}

function TrustedDevice({ uid }: { uid: string }) {
  const [on, setOn] = useState(() => isTrustedDevice(uid));
  const [busy, setBusy] = useState(false);
  async function toggle(next: boolean) {
    setBusy(true);
    setTrustedDevice(uid, next);
    setOn(next);
    // The offline cache is chosen when the app starts, so apply by reloading.
    if (!next && persistentCacheOn) await wipeLocalData();
    location.reload();
  }
  return (
    <section className="section" aria-labelledby="dev-h">
      <h2 id="dev-h">Perangkat ini</h2>
      <label className="check" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span>
          Simpan data trip di perangkat ini
          <span className="small muted" style={{ display: 'block' }}>
            Bisa dibuka tanpa sinyal. Nyalakan hanya di perangkat milikmu; data dihapus saat kamu keluar.
          </span>
        </span>
      </label>
      <p className="small" style={{ marginTop: 8 }}>{persistentCacheOn ? 'Sedang aktif: data tersimpan di perangkat ini.' : 'Sedang mati: data hanya ada selama aplikasi terbuka.'}</p>
    </section>
  );
}

function TestSendForTrip({ tripId, uid }: { tripId: string; uid: string }) {
  const trip = useTrip(tripId);
  const members = useMembers(tripId);
  const sends = useTestSends(tripId, true);
  const [target, setTarget] = useState('');
  const [channel, setChannel] = useState<Exclude<NotifyChannel, 'off'>>('push');
  const send = useAction(async () => {
    await requestTestSend(tripId, target, channel, uid);
  }, 'Permintaan tes tercatat');
  const list = members.data ?? [];
  const nameOf = (id: string) => list.find((m) => m.uid === id)?.displayName ?? 'anggota lama';
  if (!trip.data) return null;
  return (
    <li className="stub" style={{ listStyle: 'none' }}>
      <h3>{trip.data.name}</h3>
      <form className="form" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); if (target) send.run(); }}>
        <div className="form-row">
          <div className="field">
            <label htmlFor={`ts-who-${tripId}`}>Kirim ke</label>
            <select id={`ts-who-${tripId}`} value={target} onChange={(e) => setTarget(e.target.value)} required>
              <option value="">Pilih orang</option>
              {list.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`ts-ch-${tripId}`}>Lewat</label>
            <select id={`ts-ch-${tripId}`} value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
              <option value="push">Push</option>
              <option value="email">Email</option>
              <option value="both">Keduanya</option>
            </select>
          </div>
        </div>
        {send.error && <p className="error-text" role="alert">{send.error}</p>}
        <div className="field">
          <button className="btn" style={{ justifySelf: 'start' }} aria-describedby={`ts-hint-${tripId}`} disabled={!target || send.busy}>Kirim tes</button>
          <span id={`ts-hint-${tripId}`} className="hint">Terkirim pada putaran pengirim berikutnya, paling lama sekitar 10 menit.</span>
        </div>
      </form>
      {(sends.data ?? []).length > 0 && (
        <ul className="rows" style={{ marginTop: 12 }}>
          {(sends.data ?? []).map((s) => (
            <li key={s.id} className="small">
              {nameOf(s.targetUid)} · {s.channel === 'both' ? 'push dan email' : s.channel} ·{' '}
              {s.status === 'terkirim' ? 'terkirim' : s.status === 'gagal' ? `gagal: ${s.detail ?? 'tanpa keterangan'}` : 'menunggu pengirim'}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function TestSends({ uid }: { uid: string }) {
  const memberships = useMyMemberships(uid);
  const owned = (memberships.data ?? []).filter((m) => m.role === 'owner');
  if (!owned.length) return null;
  return (
    <section className="section" aria-labelledby="ts-h">
      <h2 id="ts-h">Kirim notifikasi tes</h2>
      <ul className="test-sends">
        {owned.map((m) => <TestSendForTrip key={m.path} tripId={m.path!.split('/')[1]} uid={uid} />)}
      </ul>
    </section>
  );
}

export function Pengaturan({ user }: { user: User }) {
  const profile = useProfile(user.uid);
  const channel = profile.data?.notifyChannel ?? 'off';
  const save = useAction((c: NotifyChannel) => setNotifyChannel(user.uid, c), 'Pilihan notifikasi disimpan');

  return (
    <>
      <header className="topbar">
        <Link to="/" className="btn btn-quiet">
          <Icon name="back" size={20} /> Kembali ke trip
        </Link>
        <div className="spacer" />
        <AccountMenu user={user} />
      </header>
      <main className="app-main no-nav">
        <div className="page-head">
          <h1>Pengaturan</h1>
        </div>
        <div className="split-2">
          <div>
            <section aria-labelledby="acc-h">
              <h2 id="acc-h">Akun</h2>
              <p style={{ marginTop: 12 }}>
                <strong>{profile.data?.displayName ?? user.displayName ?? 'Tanpa nama'}</strong>
                <span className="small muted person-email">{user.email}{user.emailVerified ? ' · terverifikasi' : ''}</span>
              </p>
              <div className="chips" style={{ marginTop: 12 }}>
                <button className="btn btn-sm" onClick={() => switchAccount()}>Ganti akun</button>
                <button className="btn btn-sm" onClick={() => signOutClean()}>Keluar</button>
              </div>
            </section>

            <section className="section" aria-labelledby="ntf-h">
              <h2 id="ntf-h">Pengingat</h2>
              <div className="seg" role="group" aria-label="Kirim pengingat lewat" aria-describedby="ntf-push-hint ntf-hint" style={{ marginTop: 12 }}>
                {CHANNELS.map((c) => (
                  <button key={c.value} type="button" aria-pressed={channel === c.value} disabled={save.busy || profile.status === 'loading'} onClick={() => save.run(c.value)}>
                    {c.label}
                  </button>
                ))}
              </div>
              <p id="ntf-push-hint" className="hint" style={{ marginTop: 8 }}>
                Push wajib aktif di HP ini. Kalau mau sepi, bisukan notifikasinya di pengaturan HP.
              </p>
              <p id="ntf-hint" className="hint" style={{ marginTop: 4 }}>
                H-1 dan sejam sebelum kumpul, H-1 sebelum agenda Fix, dan saat jadwal Fix berubah.
              </p>
              {save.error && <p className="error-text" role="alert">{save.error}</p>}
              {channel === 'both' && (
                <p className="small" style={{ marginTop: 12 }}>
                  Email dikirim ke alamat akunmu. Batasnya sekitar 100 email sehari untuk semua trip; kalau hampir habis, pengingat kumpul didahulukan.
                </p>
              )}
              <PushPanel uid={user.uid} channel={channel} />
            </section>
          </div>
          <div>
            <TrustedDevice uid={user.uid} />
            <TestSends uid={user.uid} />
          </div>
        </div>
      </main>
    </>
  );
}
