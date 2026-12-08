import type { Checkin, Rsvp } from '../data/types';

export const RSVP_LABEL: Record<Rsvp, string> = { ikut: 'Ikut', tentatif: 'Tentatif', tidak: 'Nggak ikut' };
export const CHECKIN_LABEL: Record<Checkin, string> = { siap: 'Siap', otw: 'OTW', sampai: 'Udah sampai' };

const ALL_CHECKINS: Checkin[] = ['siap', 'otw', 'sampai'];

/** Check-in only makes sense for people who are coming or might come. */
export function checkinChoices(rsvp: Rsvp): Checkin[] {
  return rsvp === 'tidak' ? [] : [...ALL_CHECKINS];
}

/** Never a contradictory pair: Nggak ikut has no check-in, and an unknown check-in is dropped. */
export function normalizeStatus(rsvp: Rsvp, checkin: Checkin | null): { rsvp: Rsvp; checkin: Checkin | null } {
  return { rsvp, checkin: checkin !== null && checkinChoices(rsvp).includes(checkin) ? checkin : null };
}

export function statusSummary(rsvp: Rsvp, checkin: Checkin | null): string {
  const s = normalizeStatus(rsvp, checkin);
  return s.checkin ? `${RSVP_LABEL[s.rsvp]} · ${CHECKIN_LABEL[s.checkin]}` : RSVP_LABEL[s.rsvp];
}
