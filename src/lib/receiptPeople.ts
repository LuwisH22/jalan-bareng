import { guestRows } from './expenseForm';

/** Someone outside the trip in one receipt only: no account, membership or notification. */
export type FlowGuest = { id: string; name: string };

export const GUEST_NAME_MAX = 40;
export const MAX_GUESTS = 20;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function cryptoRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

/** A stable expense-local id, `g_` plus 10 letters or digits (the Rules allow 6 to 20). */
export function newGuestId(random: () => number = cryptoRandom): string {
  let id = 'g_';
  for (let i = 0; i < 10; i++) id += ALPHABET[Math.floor(random() * ALPHABET.length) % ALPHABET.length];
  return id;
}

/** How a guest reads everywhere in the flow and in the saved recap (see guestRows). */
export function guestLabel(name: string): string {
  return `${name} (tamu)`;
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');

/**
 * Adds a guest by display name. A second guest with a name already on the list gets the next free
 * number ("Budi 2"), so the recap never shows two identical rows; a guest who shares a member's name
 * keeps it and is told the (tamu) mark tells them apart. Either way `note` says what happened.
 */
export function addGuest(
  guests: FlowGuest[],
  memberNames: string[],
  raw: string,
  id: string,
): { ok: true; guests: FlowGuest[]; note: string | null } | { ok: false; error: string } {
  const typed = raw.trim().replace(/\s+/g, ' ').slice(0, GUEST_NAME_MAX).trim();
  if (!typed) return { ok: false, error: 'Isi nama tamu.' };
  if (guests.length >= MAX_GUESTS) return { ok: false, error: `Paling banyak ${MAX_GUESTS} tamu.` };
  const taken = new Set(guests.map((g) => norm(g.name)));
  let name = typed;
  let note: string | null = null;
  if (taken.has(norm(typed))) {
    const first = guests.find((g) => norm(g.name) === norm(typed))!.name;
    let n = 2;
    const numbered = (k: number) => `${typed.slice(0, GUEST_NAME_MAX - String(k).length - 1)} ${k}`;
    while (taken.has(norm(numbered(n)))) n++;
    name = numbered(n);
    note = `Sudah ada tamu bernama ${first}, jadi yang ini jadi ${name}.`;
  } else if (memberNames.some((m) => norm(m) === norm(typed))) {
    note = `${name} juga nama member. Tamu ini ditandai (tamu).`;
  }
  return { ok: true, guests: [...guests, { id, name }], note };
}

/** Guests whose name is also a member's: their chips carry a visible mark. */
export function clashingGuests(guests: FlowGuest[], memberNames: string[]): Set<string> {
  const members = new Set(memberNames.map(norm));
  return new Set(guests.filter((g) => members.has(norm(g.name))).map((g) => g.id));
}

/**
 * The order every split of this receipt uses: members as picked, then guests by name (then id),
 * exactly the order the saved detail view rebuilds, so the two never differ by one minor unit.
 */
export function splitPeople(members: string[], guests: FlowGuest[]): string[] {
  const map = Object.fromEntries(guests.map((g) => [g.id, { name: g.name, share: 0 }]));
  return [...members, ...guestRows({ guests: map }).map((g) => g.id)];
}
