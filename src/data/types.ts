import type { Timestamp } from 'firebase/firestore';

export type Role = 'owner' | 'editor' | 'member';
export type Rsvp = 'ikut' | 'tentatif' | 'tidak';
export type Checkin = 'siap' | 'otw' | 'sampai';
export type TargetKind = 'meetup' | 'departure' | 'arrival_meetup';
export type ItemStatus = 'wacana' | 'fix' | 'batal';
export type NotifyChannel = 'push' | 'email' | 'both' | 'off';

export type WithId<T> = T & { id: string; path?: string };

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
  name: string;
  destination: string;
  tz: string;
  startDate: string;
  endDate: string;
  ownerUid: string;
  archived: boolean;
  cover: { url: string; credit: string; creditUrl: string } | null;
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

export type Invite = {
  emailLower: string;
  role: Exclude<Role, 'owner'>;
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
};

export type PackingItem = { ownerUid: string; title: string; done: boolean; createdAt: Timestamp };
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
export type Wish = { title: string; mapsUrl: string; note: string; createdBy: string; createdAt: Timestamp };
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
  splitMode: 'equal' | 'custom';
  shares: Record<string, number>;
  receiptUrl: string;
  date: string;
  createdBy: string;
  version: number;
  updatedAt: Timestamp;
};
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

export type UserProfile = { email: string; displayName: string; notifyChannel: NotifyChannel };
