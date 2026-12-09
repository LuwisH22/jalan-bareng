import type { Bytes, Timestamp } from 'firebase/firestore';
import type { Adjustment, ReceiptLine } from '../lib/receiptParse';
import type { LineAssignment } from '../lib/receiptSplit';

export type Role = 'owner' | 'admin' | 'editor' | 'member';
/** Invites never carry owner or admin; the owner grants admin after someone joins. */
export type InviteRole = 'editor' | 'member';
export type Rsvp = 'ikut' | 'tentatif' | 'tidak';
export type Checkin = 'siap' | 'otw' | 'sampai';
export type TargetKind = 'meetup' | 'departure' | 'arrival_meetup';
export type ItemStatus = 'wacana' | 'fix' | 'batal';
export type NotifyChannel = 'push' | 'email' | 'both' | 'off';

export type WithId<T> = T & { id: string; path?: string };

/** Owner and admin run bookings, payments and the preparation flow. */
export function isManager(role: Role): boolean {
  return role === 'owner' || role === 'admin';
}

/** Largest photo stored in a Firestore doc (350 KiB); Rules enforce the same limit. */
export const MAX_MEDIA_BYTES = 358400;

/** trips/{t}/media/cover and trips/{t}/expenses/{e}/private/receipt. `size` equals `data` length. */
export type MediaDoc = {
  data: Bytes;
  mime: 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  size: number;
  updatedBy: string;
  updatedAt: Timestamp;
};

/** trips/{t}/bookings/{b}/private/pay. Account kept as text for leading zeros. */
export type PayDetail = { account: string; note?: string };
/** trips/{t}/expenses/{e}/private/pay, written by the payer only. Docs saved before the bank field have no `bank`. */
export type ExpensePayDetail = { account: string; bank?: string };

export function tripIdFromPath(path: string | undefined): string {
  return path?.split('/')[1] ?? '';
}

export type Target = {
  kind: TargetKind;
  at: Timestamp;
  tz: string;
  label: string;
  place: string;
  mapsUrl: string;
  version: number;
};

export type ExtraCountdown = {
  id: string;
  kind: 'flight' | 'ferry' | 'activity';
  label: string;
  at: Timestamp;
  tz: string;
};

export type Trip = {
  /** Set (one-way) by the owner or an app admin when a deletion starts; the trip is gone once it ends. */
  deleting?: boolean;
  name: string;
  destination: string;
  tz: string;
  startDate: string;
  endDate: string;
  ownerUid: string;
  archived: boolean;
  cover: { url: string; credit: string; creditUrl: string } | null;
  /** Bytes live in media/cover; wins over the legacy `cover` when present. */
  coverPhoto?: { version: number; width: number; height: number } | null;
  /** True on new trips; absent on legacy trips, which are never gated. */
  prepRequired?: boolean;
  /** Optional WhatsApp group invite link (https://chat.whatsapp.com/<code>); managers set or clear it. */
  whatsappUrl?: string;
  target: Target;
  extraCountdowns: ExtraCountdown[];
  fxRates: Record<string, string>;
  createdAt: Timestamp;
};

export type Member = {
  uid: string;
  email: string;
  displayName: string;
  role: Role;
  rsvp: Rsvp;
  checkin: Checkin | null;
  checkinAt: Timestamp | null;
  joinedAt: Timestamp;
  inviteId: string | null;
};

type InviteBase = {
  role: InviteRole;
  tripName: string;
  createdBy: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  status: 'pending' | 'accepted' | 'revoked';
  acceptedBy: string | null;
  acceptedAt: Timestamp | null;
  emailRequested: boolean;
  emailSentAt?: Timestamp | null;
};
/** Bound to one address: only that account can open it. Older invites have no `kind`. */
export type EmailInvite = InviteBase & { kind?: 'email'; emailLower: string };
/** No address: whoever has the link. `once` is used up by the first account, `many` stays open until it ends. */
export type LinkInvite = InviteBase & { kind: 'link'; uses: LinkUses };
export type LinkUses = 'once' | 'many';
export type Invite = EmailInvite | LinkInvite;

export function isLinkInvite(i: Invite): i is LinkInvite {
  return i.kind === 'link';
}

export type Item = {
  date: string;
  order: number;
  title: string;
  startLocal: string | null;
  endLocal: string | null;
  tz: string;
  startAt: Timestamp | null;
  location: string;
  mapsUrl: string;
  notes: string;
  status: ItemStatus;
  version: number;
  updatedBy: string;
  updatedAt: Timestamp;
};

export type Comment = { authorUid: string; authorName: string; text: string; at: Timestamp };
export type Activity = { uid: string; name: string; itemId: string | null; summary: string; at: Timestamp };

export type Booking = {
  type: 'flight' | 'hotel' | 'ferry' | 'rental' | 'ticket';
  title: string;
  ref: string;
  startAt: Timestamp | null;
  endAt: Timestamp | null;
  checkInAt: Timestamp | null;
  tz: string;
  address: string;
  mapsUrl: string;
  driveUrl: string;
  notes: string;
  forUids: string[];
  createdBy: string;
  // Absent on legacy bookings: missing `required` means false, missing `shares` means {}.
  required?: boolean;
  payerUid?: string | null;
  currency?: string;
  /** Minor units owed per selected member; the payer may be listed and owes nothing to themself. */
  shares?: Record<string, number>;
  paid?: Record<string, { at: Timestamp; by: string }>;
  updatedAt?: Timestamp;
};

export type Task = {
  title: string;
  assigneeUid: string | null;
  dueDate: string | null;
  done: boolean;
  doneBy: string | null;
  doneAt: Timestamp | null;
  createdBy: string;
  createdAt: Timestamp;
};
export type Poll = {
  question: string;
  kind: 'date' | 'place' | 'plan';
  options: { id: string; label: string; date?: string; mapsUrl?: string }[];
  status: 'open' | 'closed';
  createdBy: string;
  createdAt: Timestamp;
  insertedItemId: string | null;
};
export type Vote = { uid: string; optionIds: string[] };

export type Expense = {
  title: string;
  category: string;
  amountMinor: number;
  currency: string;
  payerUid: string;
  participants: string[];
  splitMode: 'equal' | 'custom' | 'items';
  /** Member uids only. Guests sit in `guests`; Σ shares + Σ guest shares === amountMinor. */
  shares: Record<string, number>;
  receiptUrl: string;
  date: string;
  createdBy: string;
  version: number;
  updatedAt: Timestamp;
  // Absent on legacy expenses. Receipt and account sit in private/receipt and private/pay.
  hasReceipt?: boolean;
  receiptVersion?: number;
  hasAccount?: boolean;
  /**
   * People outside the trip in this expense only (ids `g_<random>`): no account, membership or
   * notifications, never in `participants` or a balance. Absent on manual and older expenses.
   */
  guests?: Record<string, ExpenseGuest>;
};
export type ExpenseGuest = { name: string; share: number };
/** trips/{t}/expenses/{e}/private/items: the receipt lines behind an item split. `guests` maps id to name. */
export type ExpenseItemsDoc = {
  lines: ReceiptLine[];
  adjustments: Adjustment[];
  assignments: LineAssignment[];
  guests: Record<string, string>;
};
/** What a form saves; the data layer adds createdBy, version and updatedAt. */
export type ExpenseInput = Omit<Expense, 'createdBy' | 'version' | 'updatedAt'>;
export type Settlement = {
  fromUid: string;
  toUid: string;
  amountMinor: number;
  currency: string;
  status: 'dicatat' | 'dikonfirmasi';
  createdBy: string;
  createdAt: Timestamp;
  confirmedAt: Timestamp | null;
};
export type BudgetLine = { uid: string | null; category: string; amountMinor: number; currency: string };
export type AlbumLink = { date: string; title: string; driveUrl: string; createdBy: string; createdAt: Timestamp };
export type Highlight = { uid: string; name: string; date: string; text: string; driveUrl: string; createdAt: Timestamp };

/** users/{uid}. `emailLower` (and a fresh displayName) are merged in by the account on each sign-in. */
export type UserProfile = { email: string; displayName: string; notifyChannel: NotifyChannel; emailLower?: string };
