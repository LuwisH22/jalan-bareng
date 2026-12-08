import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { PhotoError } from '../../lib/image';
import { clampCrop, NO_CROP, renderEdits, type Crop, type Rotation } from '../../lib/photoEdit';
import { Icon } from '../../ui/Icon';

export type PhotoDraft = { file: File; rotation: Rotation; crop: Crop };

const SIDES: { key: keyof Crop; label: string }[] = [
  { key: 'top', label: 'Potong atas' },
  { key: 'bottom', label: 'Potong bawah' },
  { key: 'left', label: 'Potong kiri' },
  { key: 'right', label: 'Potong kanan' },
];

/** Drag the nearest edge of the crop box; the sliders below do the same by keyboard. */
function CropOverlay({ crop, onCrop }: { crop: Crop; onCrop: (c: Crop) => void }) {
  const edge = useRef<keyof Crop | null>(null);
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!edge.current) return;
    const { fx, fy } = at(e);
    const v = { top: fy, bottom: 1 - fy, left: fx, right: 1 - fx }[edge.current];
    onCrop(clampCrop({ ...crop, [edge.current]: Math.min(0.45, v) }));
  };
  return (
    <div
      className="crop-overlay"
      aria-hidden="true"
      onPointerDown={(e) => {
        const { fx, fy } = at(e);
        const d: [keyof Crop, number][] = [
          ['top', Math.abs(fy - crop.top)],
          ['bottom', Math.abs(fy - (1 - crop.bottom))],
          ['left', Math.abs(fx - crop.left)],
          ['right', Math.abs(fx - (1 - crop.right))],
        ];
        edge.current = d.sort((a, b) => a[1] - b[1])[0][0];
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={move}
      onPointerUp={() => (edge.current = null)}
      onPointerCancel={() => (edge.current = null)}
    >
      <div
        className="crop-box"
        style={{ top: `${crop.top * 100}%`, bottom: `${crop.bottom * 100}%`, left: `${crop.left * 100}%`, right: `${crop.right * 100}%` }}
      />
    </div>
  );
}

/** Step 1: take or pick the photo, then turn and crop it. OCR starts only after Pakai foto ini. */
export function PhotoStep({
  photo,
  onPick,
  onClear,
  onRotate,
  onCrop,
  thai,
  onThai,
  retake,
}: {
  photo: PhotoDraft | null;
  onPick: (file: File) => void;
  onClear: () => void;
  onRotate: () => void;
  onCrop: (c: Crop) => void;
  thai: boolean;
  onThai: (on: boolean) => void;
  retake: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [cropping, setCropping] = useState(false);
  const [preview, setPreview] = useState<{ url: string; w: number; h: number; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = photo?.file ?? null;
  const rotation = photo?.rotation ?? 0;
  const key = file ? `${file.name}:${file.size}:${file.lastModified}:${rotation}` : '';

  // A small turned copy for the screen; the full photo is rendered once, on Pakai foto ini.
  useEffect(() => {
    if (!file) return;
    let live = true;
    let url: string | null = null;
    renderEdits(file, rotation, NO_CROP, 1400)
      .then(async (blob) => {
        if (!live) return;
        const bmp = await createImageBitmap(blob);
        url = URL.createObjectURL(blob);
        setPreview({ url, w: bmp.width, h: bmp.height, key: `${file.name}:${file.size}:${file.lastModified}:${rotation}` });
        setError(null);
        bmp.close();
      })
      .catch(() => live && setError(new PhotoError('decode').message));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, rotation]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    setCropping(false);
    setError(null);
    onPick(f);
  };
  const inputs = (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={gallery} type="file" accept="image/*" hidden data-testid="receipt-gallery" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );
  const thaiToggle = (
    <label className="check">
      <input type="checkbox" checked={thai} onChange={(e) => onThai(e.target.checked)} />
      <span>
        Struk Thailand
        <span className="hint" style={{ display: 'block' }}>Baca huruf Thai. Pembacanya diunduh sekali, sekitar 1 MB.</span>
      </span>
    </label>
  );

  if (!photo) {
    return (
      <div className="form">
        {inputs}
        {retake && <p className="notice">Item dan member yang sudah diisi tetap tersimpan.</p>}
        <p className="muted">Foto struknya lurus dan terang. Dibaca di HP ini, tidak dikirim ke mana pun.</p>
        <div className="rf-pick">
          <button type="button" className="btn btn-primary btn-wide" onClick={() => camera.current?.click()}>
            <Icon name="camera" size={20} /> Ambil foto
          </button>
          <button type="button" className="btn btn-wide" onClick={() => gallery.current?.click()}>
            <Icon name="photo" size={20} /> Pilih dari galeri
          </button>
        </div>
        {thaiToggle}
      </div>
    );
  }

  const shown = preview && preview.key === key ? preview : null;
  return (
    <div className="form">
      {inputs}
      <div className="rf-photo">
        {shown ? (
          <div className="rf-photo-frame">
            <img src={shown.url} width={shown.w} height={shown.h} alt="Foto struk yang dipilih" />
            {cropping ? (
              <CropOverlay crop={photo.crop} onCrop={onCrop} />
            ) : (
              <div className="crop-overlay is-static" aria-hidden="true">
                <div
                  className="crop-box"
                  style={{ top: `${photo.crop.top * 100}%`, bottom: `${photo.crop.bottom * 100}%`, left: `${photo.crop.left * 100}%`, right: `${photo.crop.right * 100}%` }}
                />
              </div>
            )}
          </div>
        ) : (
          <p className="loading-line" role="status">{error ?? 'Menyiapkan foto…'}</p>
        )}
      </div>
      <div className="photo-actions">
        <button type="button" className="btn btn-sm" onClick={() => { setCropping(false); onClear(); }}>Ulangi</button>
        <button type="button" className="btn btn-sm" onClick={() => { onRotate(); onCrop(NO_CROP); }}>Putar 90°</button>
        <button type="button" className="btn btn-sm chip-toggle" aria-pressed={cropping} onClick={() => setCropping(!cropping)}>Potong</button>
      </div>
      {cropping && (
        <fieldset className="crop-sliders">
          <legend className="small">Geser garisnya, atau atur di sini</legend>
          {SIDES.map((s) => (
            <label key={s.key} className="crop-slider">
              <span>{s.label}</span>
              <input
                type="range"
                min={0}
                max={45}
                step={1}
                value={Math.round(photo.crop[s.key] * 100)}
                aria-valuetext={`${Math.round(photo.crop[s.key] * 100)} persen`}
                onChange={(e) => onCrop(clampCrop({ ...photo.crop, [s.key]: Number(e.target.value) / 100 }))}
              />
            </label>
          ))}
        </fieldset>
      )}
      {thaiToggle}
    </div>
  );
}
