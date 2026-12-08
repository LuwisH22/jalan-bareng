import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { clearTripDeletion, startTripDeletion, useTripDeletion, type TripDeletion } from '../data/admin';
import { useToast } from '../ui/feedback';
import { Progress } from '../ui/Progress';
import { Sheet } from '../ui/Sheet';

/** Case and extra spaces do not matter; the words do. */
function sameName(typed: string, name: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
  return norm(typed) !== '' && norm(typed) === norm(name);
}

function failure(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code.includes('permission-denied')) return 'Kamu tidak punya izin menghapus trip ini.';
  if (code.includes('unavailable')) return 'Koneksi terputus.';
  return 'Ada gangguan.';
}

function DeletionStatus({ job }: { job: TripDeletion }) {
  if (job.status === 'error') {
    return (
      <p className="error-text" role="alert">
        {failure(job.error)} Trip belum terhapus semua, coba lagi untuk menyelesaikan.
      </p>
    );
  }
  return (
    <div role="status" aria-live="polite">
      {job.total === 0 ? <p className="loading-line">Mengumpulkan isi trip…</p> : <Progress label="Menghapus" value={job.done} max={job.total} />}
    </div>
  );
}

/**
 * Typed confirmation, then the deletion with progress. A failed run can be retried: it picks up
 * whatever is left. `onDone` runs once the trip is gone.
 */
export function DeleteTripSheet({
  open,
  onClose,
  tripId,
  tripName,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  tripId: string;
  tripName: string;
  onDone?: () => void;
}) {
  const job = useTripDeletion(tripId);
  const [typed, setTyped] = useState('');
  const fieldId = useId();
  const hintId = useId();
  const running = job?.status === 'running';
  const failed = job?.status === 'error';
  const ready = failed || sameName(typed, tripName);

  useEffect(() => {
    if (job?.status !== 'done') return;
    clearTripDeletion(tripId);
    onDone?.();
  }, [job?.status, tripId, onDone]);

  function close() {
    setTyped('');
    onClose();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || running) return;
    void startTripDeletion(tripId, tripName);
  }

  return (
    <Sheet
      open={open}
      title="Hapus trip"
      onClose={close}
      footer={
        <button type="submit" form={`${fieldId}-form`} className="btn btn-danger btn-wide" disabled={!ready || running}>
          {running ? 'Menghapus…' : failed ? 'Coba lagi' : 'Hapus trip'}
        </button>
      }
    >
      <form id={`${fieldId}-form`} className="form" onSubmit={submit} noValidate>
        <p>
          Semua isi <strong>{tripName}</strong> ikut terhapus untuk semua orang: jadwal, booking, patungan, dan foto. Tidak
          bisa dibatalkan.
        </p>
        {!job && (
          <div className="field">
            <label htmlFor={fieldId}>Nama trip</label>
            <input
              id={fieldId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={hintId}
            />
            <span className="hint" id={hintId}>Ketik {tripName} untuk memastikan.</span>
          </div>
        )}
        {job && <DeletionStatus job={job} />}
      </form>
    </Sheet>
  );
}

/** Shown in place of a trip while it is being deleted from inside it (Atur trip). */
export function TripDeleting({ tripId, name }: { tripId: string; name: string }) {
  const job = useTripDeletion(tripId);
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (job?.status !== 'done') return;
    toast('Trip dihapus');
    navigate('/?pilih=1', { replace: true });
    clearTripDeletion(tripId);
  }, [job?.status, tripId, toast, navigate]);

  if (!job) return null;
  return (
    <main className="auth-page">
      <div className="auth-inner">
        <h1>{job.status === 'error' ? 'Hapus' : 'Menghapus'} {job.name || name}</h1>
        <div className="form">
          <DeletionStatus job={job} />
          {job.status === 'error' && (
            <>
              <button className="btn btn-danger btn-wide" onClick={() => void startTripDeletion(tripId, job.name)}>Coba lagi</button>
              <Link className="btn btn-wide" to="/?pilih=1" onClick={() => clearTripDeletion(tripId)}>Lihat trip saya</Link>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
