import { useSyncExternalStore } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, getDb } from '../firebase/app';
import { runTripDeletion, type DeletionProgress } from '../lib/tripDeletion';

/**
 * App-wide admin actions. "Admin" in Admin aplikasi means the account may create trips
 * (organizers/{uid} exists); "Member" means it only joins trips it is invited to.
 */
export function setCanCreateTrips(uid: string, on: boolean): Promise<void> {
  const ref = doc(getDb(), 'organizers', uid);
  if (!on) return deleteDoc(ref);
  return setDoc(ref, { by: auth.currentUser?.uid ?? '', at: serverTimestamp() });
}

/** Deletes the trip and every doc under it, as an app admin or the trip owner. Run it again to finish after a failure. */
export function deleteTrip(tripId: string, onProgress?: (p: DeletionProgress) => void): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return Promise.reject(new Error('Belum masuk'));
  return runTripDeletion(getDb(), tripId, uid, { onProgress });
}

/*
 * A running deletion outlives the screen that started it: Atur trip unmounts as soon as the
 * trip's own docs start disappearing, so progress lives here and any screen can show it.
 */
export type TripDeletion = { status: 'running' | 'error' | 'done'; name: string; done: number; total: number; error?: unknown };

const jobs = new Map<string, TripDeletion>();
const listeners = new Set<() => void>();

function publish(tripId: string, state: TripDeletion | null) {
  if (state) jobs.set(tripId, state);
  else jobs.delete(tripId);
  listeners.forEach((l) => l());
}

/** Starts (or retries) deleting a trip. Resolves true when the trip is gone. */
export async function startTripDeletion(tripId: string, name: string): Promise<boolean> {
  if (jobs.get(tripId)?.status === 'running') return false;
  publish(tripId, { status: 'running', name, done: 0, total: 0 });
  try {
    await deleteTrip(tripId, (p) => publish(tripId, { status: 'running', name, ...p }));
    const last = jobs.get(tripId);
    publish(tripId, { status: 'done', name, done: last?.total ?? 0, total: last?.total ?? 0 });
    if (localStorage.getItem('jb.lastTrip') === tripId) localStorage.removeItem('jb.lastTrip');
    return true;
  } catch (error) {
    console.warn(error);
    const last = jobs.get(tripId);
    publish(tripId, { status: 'error', name, done: last?.done ?? 0, total: last?.total ?? 0, error });
    return false;
  }
}

export function clearTripDeletion(tripId: string): void {
  if (jobs.get(tripId)?.status !== 'running') publish(tripId, null);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useTripDeletion(tripId: string | undefined): TripDeletion | null {
  return useSyncExternalStore(subscribe, () => (tripId ? (jobs.get(tripId) ?? null) : null));
}
