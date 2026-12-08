import { useRef, useState } from 'react';
import { compressImage, PhotoError, type CompressedImage } from '../lib/image';

export type PhotoValue = CompressedImage & { previewUrl: string };

/**
 * A photo the form holds: a freshly compressed one, `'keep'` for an unchanged stored photo, or null for none.
 * Pass `existingUrl` to show the stored photo while the value is `'keep'`. `fit="contain"` previews the
 * whole photo (receipts); the default crops it like the trip cover it becomes.
 */
export function PhotoField({
  label,
  value,
  onChange,
  maxEdge,
  help,
  existingUrl = null,
  fit = 'cover',
}: {
  label: string;
  value: PhotoValue | 'keep' | null;
  onChange: (value: PhotoValue | 'keep' | null) => void;
  maxEdge: number;
  help?: string;
  existingUrl?: string | null;
  fit?: 'cover' | 'contain';
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function release(v: PhotoValue | 'keep' | null) {
    if (v && v !== 'keep') URL.revokeObjectURL(v.previewUrl);
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const out = await compressImage(file, { maxEdge });
      const previewUrl = URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: out.mime }));
      release(value);
      onChange({ ...out, previewUrl });
    } catch (e) {
      setError(e instanceof PhotoError ? e.message : new PhotoError('decode').message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  const preview = value === 'keep' ? existingUrl : value ? value.previewUrl : null;
  const size = value && value !== 'keep' ? { width: value.width, height: value.height } : {};

  return (
    <div className="field">
      <span className="label">{label}</span>
      {preview && <img className={fit === 'contain' ? 'photo-preview is-whole' : 'photo-preview'} src={preview} alt="" {...size} />}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <div className="photo-actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          {value ? 'Ganti foto' : 'Pilih foto'}
        </button>
        {value && (
          <button
            type="button"
            className="btn btn-sm btn-quiet btn-danger"
            disabled={busy}
            onClick={() => {
              release(value);
              setError(null);
              onChange(null);
            }}
          >
            Hapus foto
          </button>
        )}
      </div>
      {busy && (
        <span className="hint" role="status">
          Mengecilkan foto…
        </span>
      )}
      {error && (
        <span className="error-text" role="alert">
          {error}
        </span>
      )}
      {help && <span className="hint">{help}</span>}
    </div>
  );
}
