type Slot = { date: string; time: string; tz: string; place: string };

/**
 * What a meetup edit means for the reminder worker. rearm: the instant or zone moved, so the
 * version bumps and H-1 and the one-hour reminder go out again. notify: members get a change notice.
 */
export function targetChange(before: Slot, after: Slot): { rearm: boolean; notify: boolean } {
  const rearm = after.date !== before.date || after.time !== before.time || after.tz !== before.tz;
  return { rearm, notify: rearm || after.place.trim() !== before.place.trim() };
}
