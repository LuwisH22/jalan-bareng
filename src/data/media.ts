import { useEffect, useState } from 'react';
import {
  Bytes,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { getDb } from '../firebase/app';
import type { Actor } from './items';
import type { MediaDoc } from './types';

export type PhotoBytes = { bytes: Uint8Array; mime: MediaDoc['mime']; width: number; height: number };

/** The exact field set the Rules allow in a media doc. Write nothing else into it. */
export function mediaPayload(photo: PhotoBytes, actor: Pick<Actor, 'uid'>) {
  return {
    data: Bytes.fromUint8Array(photo.bytes),
    mime: photo.mime,
    width: photo.width,
    height: photo.height,
    size: photo.bytes.byteLength,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };
}

export function coverRef(tripId: string) {
  return doc(getDb(), 'trips', tripId, 'media', 'cover');
}

export function receiptRef(tripId: string, expenseId: string) {
  return doc(getDb(), 'trips', tripId, 'expenses', expenseId, 'private', 'receipt');
}

/**
 * Replaces the cover photo. `coverPhoto.version` is a timestamp, so it keeps rising across a remove
 * and re-add and every client refetches once.
 */
export async function saveCover(tripId: string, photo: PhotoBytes, actor: Actor): Promise<void> {
  const batch = writeBatch(getDb());
  batch.set(coverRef(tripId), mediaPayload(photo, actor));
  batch.update(doc(getDb(), 'trips', tripId), {
    coverPhoto: { version: Date.now(), width: photo.width, height: photo.height },
  });
  await batch.commit();
}

export async function removeCover(tripId: string): Promise<void> {
  const batch = writeBatch(getDb());
  batch.delete(coverRef(tripId));
  batch.update(doc(getDb(), 'trips', tripId), { coverPhoto: null });
  await batch.commit();
}

export type MediaStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error';
export type MediaUrl = { url: string | null; status: MediaStatus };

/**
 * Reads one media doc once per `key` (no listener) and exposes its bytes as an object URL,
 * revoked when the key changes or the component unmounts. A null `key` or `enabled` false fetches nothing.
 */
function useMediaUrl(ref: () => DocumentReference, key: string | null, enabled: boolean): MediaUrl {
  const [state, setState] = useState<{ key: string | null; url: string | null; status: MediaStatus }>({
    key: null,
    url: null,
    status: 'idle',
  });
  const active = enabled ? key : null;

  useEffect(() => {
    if (active === null) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    getDoc(ref())
      .then((snap) => {
        if (cancelled) return;
        if (!snap.exists()) {
          setState({ key: active, url: null, status: 'missing' });
          return;
        }
        const d = snap.data() as MediaDoc;
        objectUrl = URL.createObjectURL(new Blob([d.data.toUint8Array() as BlobPart], { type: d.mime }));
        setState({ key: active, url: objectUrl, status: 'ready' });
      })
      .catch(() => {
        if (!cancelled) setState({ key: active, url: null, status: 'error' });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      // Never keep a revoked URL in state, or a returning key would render it.
      setState({ key: null, url: null, status: 'idle' });
    };
    // `ref` closes over the same values that make up `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  if (active === null) return { url: null, status: 'idle' };
  if (state.key !== active) return { url: null, status: 'loading' };
  return { url: state.url, status: state.status };
}

export function useCoverPhoto(tripId: string, version: number | null | undefined): MediaUrl {
  return useMediaUrl(
    () => coverRef(tripId),
    version == null ? null : `${tripId}:${version}`,
    true,
  );
}

export function useReceipt(
  tripId: string,
  expenseId: string,
  version: number | null | undefined,
  enabled: boolean,
): MediaUrl {
  return useMediaUrl(
    () => receiptRef(tripId, expenseId),
    version == null ? null : `${tripId}:${expenseId}:${version}`,
    enabled,
  );
}
