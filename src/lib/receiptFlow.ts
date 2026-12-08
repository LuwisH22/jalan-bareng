import type { OcrLang } from './ocrAssets';
import { defaultMode, dropLine, dropPerson, setLineMode, stepUnits, toggleEqual, type Assignments } from './receiptAssign';
import { draftFromScan, emptyDraft, readDraft, type Draft, type EditAdjustment, type EditLine } from './receiptDraft';
import type { ReceiptDraft } from './receiptParse';
import { addGuest, splitPeople, type FlowGuest } from './receiptPeople';
import type { LineAssignment } from './receiptSplit';

/** Foto struk, Pilih member, Cek hasil scan, Bagi menu, Review. */
export type Step = 'photo' | 'people' | 'check' | 'split' | 'review';
export const STEPS: Step[] = ['photo', 'people', 'check', 'split', 'review'];

export type OcrState = {
  status: 'idle' | 'running' | 'done' | 'failed';
  progress: number;
  /** Each accepted photo starts a new run; results of an older run are ignored. */
  run: number;
  /** Languages of the current run, e.g. 'ind+eng'. */
  langs: string;
  /** A new photo, or the same photo read again (Baca ulang dengan huruf Thai). */
  source: 'photo' | 'rescan';
  reason?: 'load' | 'read';
};

export type FlowState = {
  step: Step;
  /** Pilih member was passed once: a retaken photo goes straight back to Cek hasil scan. */
  peopleDone: boolean;
  me: string;
  /** Picked member uids in the order they were picked; saved as `participants`. */
  members: string[];
  guests: FlowGuest[];
  guestMsg: { kind: 'note' | 'error'; text: string } | null;
  payerUid: string;
  /** Currency before a scan sets one. */
  currency: string;
  thai: boolean;
  ocr: OcrState;
  draft: Draft | null;
  /** The person changed the draft since the last scan was applied. */
  touched: boolean;
  /** A newer scan, held back because the draft has edits. */
  pendingScan: Draft | null;
  pendingTitle: string;
  assignments: Assignments;
  /** A line's chosen control when it differs from its default (units for qty above one). */
  modes: Record<string, LineAssignment['mode']>;
  active: string | null;
  wholeEqual: boolean;
  /** Bagi rata semua: the person chose the printed total although the lines add up to something else. */
  totalConfirmed: boolean;
  title: string;
  titleTouched: boolean;
  category: string;
  date: string;
  bank: string;
  account: string;
  nextId: number;
};

export function initialFlow(i: { me: string; currency: string; today: string }): FlowState {
  return {
    step: 'photo',
    peopleDone: false,
    me: i.me,
    members: [i.me],
    guests: [],
    guestMsg: null,
    payerUid: i.me,
    currency: i.currency,
    thai: i.currency === 'THB',
    ocr: { status: 'idle', progress: 0, run: 0, langs: '', source: 'photo' },
    draft: null,
    touched: false,
    pendingScan: null,
    pendingTitle: '',
    assignments: {},
    modes: {},
    active: i.me,
    wholeEqual: false,
    totalConfirmed: false,
    title: '',
    titleTouched: false,
    category: 'Makan',
    date: i.today,
    bank: '',
    account: '',
    nextId: 1,
  };
}

/** Indonesian and English; Thai (with English) only for a THB receipt or Struk Thailand. */
export function ocrLangs(s: Pick<FlowState, 'thai'>): OcrLang[] {
  return s.thai ? ['tha', 'eng'] : ['ind', 'eng'];
}

export type FlowAction =
  | { type: 'go'; step: Step }
  | { type: 'set-thai'; on: boolean }
  | { type: 'accept-photo'; run: number; rescan?: boolean }
  | { type: 'ocr-progress'; run: number; progress: number }
  | { type: 'ocr-done'; run: number; scan: ReceiptDraft; title: string }
  | { type: 'ocr-failed'; run: number; reason: 'load' | 'read' }
  | { type: 'toggle-member'; uid: string }
  | { type: 'add-guest'; name: string; id: string; memberNames: string[] }
  | { type: 'remove-guest'; id: string }
  | { type: 'set-payer'; uid: string }
  | { type: 'manual-draft' }
  | { type: 'use-pending' }
  | { type: 'edit-line'; id: string; patch: Partial<Omit<EditLine, 'id'>> }
  | { type: 'add-line' }
  | { type: 'remove-line'; id: string }
  | { type: 'edit-adj'; id: string; patch: Partial<Omit<EditAdjustment, 'id'>> }
  | { type: 'add-adj' }
  | { type: 'remove-adj'; id: string }
  | { type: 'set-total'; value: string }
  | { type: 'set-currency'; currency: string }
  | { type: 'dismiss-flag'; flag: Draft['flags'][number] }
  | { type: 'set-active'; person: string }
  | { type: 'tap-line'; lineId: string; person: string }
  | { type: 'step-units'; lineId: string; person: string; delta: number }
  | { type: 'set-line-mode'; lineId: string; mode: LineAssignment['mode'] }
  | { type: 'whole-equal'; on: boolean }
  | { type: 'confirm-total' }
  | { type: 'spread-discounts' }
  | { type: 'set-field'; field: 'title' | 'category' | 'date' | 'bank' | 'account'; value: string };

export function splitPeopleOf(s: Pick<FlowState, 'members' | 'guests'>): string[] {
  return splitPeople(s.members, s.guests);
}

/** After someone leaves the split, the chip selection moves to the first person still in it. */
function withoutPerson(s: FlowState, person: string): FlowState {
  const next = { ...s, assignments: dropPerson(s.assignments, person) };
  if (next.active === person) next.active = splitPeopleOf(next)[0] ?? null;
  return next;
}

/** Any change to the draft also takes back a confirmed total: the person confirms against what they see. */
function editDraft(s: FlowState, f: (d: Draft) => Draft): FlowState {
  return s.draft ? { ...s, draft: f(s.draft), touched: true, totalConfirmed: false } : s;
}

function lineQty(s: FlowState, lineId: string): number | null {
  return readDraft(s.draft!).lines.find((l) => l.id === lineId)?.qty ?? null;
}

function applyScan(s: FlowState, draft: Draft, title: string): FlowState {
  const next: FlowState = { ...s, draft, touched: false, pendingScan: null, pendingTitle: '', assignments: {}, modes: {}, totalConfirmed: false };
  if (!s.titleTouched && title) next.title = title;
  return next;
}

export function flowReducer(s: FlowState, a: FlowAction): FlowState {
  switch (a.type) {
    case 'go':
      return { ...s, step: a.step, peopleDone: s.peopleDone || STEPS.indexOf(a.step) > STEPS.indexOf('people') };
    case 'set-thai':
      return { ...s, thai: a.on };
    case 'accept-photo':
      return {
        ...s,
        step: s.peopleDone ? 'check' : 'people',
        ocr: { status: 'running', progress: 0, run: a.run, langs: ocrLangs(s).join('+'), source: a.rescan ? 'rescan' : 'photo' },
      };
    case 'ocr-progress':
      return a.run === s.ocr.run && s.ocr.status === 'running' ? { ...s, ocr: { ...s.ocr, progress: a.progress } } : s;
    case 'ocr-done': {
      if (a.run !== s.ocr.run) return s;
      const ocr: OcrState = { status: 'done', progress: 1, run: a.run, langs: s.ocr.langs, source: s.ocr.source };
      const draft = draftFromScan(a.scan, `s${a.run}`);
      // Edits or Bagi menu taps are the person's work: a newer scan waits until they choose it.
      const worked = s.touched || Object.keys(s.assignments).length > 0;
      if (s.draft && worked) return { ...s, ocr, pendingScan: draft, pendingTitle: a.title };
      return { ...applyScan(s, draft, a.title), ocr };
    }
    case 'ocr-failed':
      return a.run === s.ocr.run ? { ...s, ocr: { ...s.ocr, status: 'failed', reason: a.reason } } : s;
    case 'toggle-member': {
      if (s.members.includes(a.uid)) return withoutPerson({ ...s, members: s.members.filter((u) => u !== a.uid) }, a.uid);
      return { ...s, members: [...s.members, a.uid], active: s.active ?? a.uid };
    }
    case 'add-guest': {
      const r = addGuest(s.guests, a.memberNames, a.name, a.id);
      if (!r.ok) return { ...s, guestMsg: { kind: 'error', text: r.error } };
      return { ...s, guests: r.guests, guestMsg: r.note ? { kind: 'note', text: r.note } : null, active: s.active ?? a.id };
    }
    case 'remove-guest':
      return withoutPerson({ ...s, guests: s.guests.filter((g) => g.id !== a.id), guestMsg: null }, a.id);
    case 'set-payer':
      return { ...s, payerUid: a.uid };
    case 'manual-draft':
      if (s.draft) return s;
      return { ...s, draft: emptyDraft(s.currency, `m${s.nextId}`), touched: true, nextId: s.nextId + 1 };
    case 'use-pending':
      return s.pendingScan ? applyScan(s, s.pendingScan, s.pendingTitle) : s;
    case 'edit-line':
      return editDraft(s, (d) => ({ ...d, lines: d.lines.map((l) => (l.id === a.id ? { ...l, ...a.patch, flagged: false } : l)) }));
    case 'add-line': {
      const id = `m${s.nextId}`;
      const lines = (d: Draft) => [...d.lines, { id, name: '', qty: '', amount: '', flagged: false }];
      return { ...editDraft(s, (d) => ({ ...d, lines: lines(d), flags: d.flags.filter((f) => f !== 'no-lines') })), nextId: s.nextId + 1 };
    }
    case 'remove-line': {
      const next = editDraft(s, (d) => ({
        ...d,
        lines: d.lines.filter((l) => l.id !== a.id),
        // A discount tied to the removed line now counts for everyone.
        adjustments: d.adjustments.map((x) => (typeof x.mode === 'object' && x.mode.lineId === a.id ? { ...x, mode: 'proportional' } : x)),
      }));
      return { ...next, assignments: dropLine(next.assignments, a.id) };
    }
    case 'edit-adj':
      return editDraft(s, (d) => ({ ...d, adjustments: d.adjustments.map((x) => (x.id === a.id ? { ...x, ...a.patch, flagged: false } : x)) }));
    case 'add-adj': {
      const id = `m${s.nextId}`;
      const adj: EditAdjustment = { id, kind: 'discount', amount: '', mode: 'proportional', flagged: false };
      return { ...editDraft(s, (d) => ({ ...d, adjustments: [...d.adjustments, adj] })), nextId: s.nextId + 1 };
    }
    case 'remove-adj':
      return editDraft(s, (d) => ({ ...d, adjustments: d.adjustments.filter((x) => x.id !== a.id) }));
    case 'set-total':
      return editDraft(s, (d) => ({ ...d, total: a.value, flags: d.flags.filter((f) => f !== 'no-total') }));
    case 'set-currency':
      return editDraft({ ...s, currency: a.currency }, (d) => ({ ...d, currency: a.currency, flags: d.flags.filter((f) => f !== 'currency-guess') }));
    case 'dismiss-flag':
      return editDraft(s, (d) => ({ ...d, flags: d.flags.filter((f) => f !== a.flag) }));
    case 'set-active':
      return { ...s, active: a.person };
    case 'tap-line':
      return { ...s, active: a.person, assignments: toggleEqual(s.assignments, a.lineId, a.person), modes: { ...s.modes, [a.lineId]: 'equal' } };
    case 'step-units': {
      if (!s.draft) return s;
      const line = { id: a.lineId, qty: lineQty(s, a.lineId) };
      return { ...s, active: a.person, assignments: stepUnits(s.assignments, line, a.person, a.delta) };
    }
    case 'set-line-mode': {
      if (!s.draft) return s;
      const line = { id: a.lineId, qty: lineQty(s, a.lineId) };
      return { ...s, assignments: setLineMode(s.assignments, line, a.mode), modes: { ...s.modes, [a.lineId]: a.mode } };
    }
    case 'whole-equal':
      return { ...s, wholeEqual: a.on, totalConfirmed: false };
    case 'confirm-total':
      return { ...s, totalConfirmed: true };
    case 'spread-discounts':
      return editDraft(s, (d) => ({
        ...d,
        adjustments: d.adjustments.map((x) => (x.kind === 'discount' && typeof x.mode === 'object' ? { ...x, mode: 'proportional' } : x)),
      }));
    case 'set-field':
      return { ...s, [a.field]: a.value, ...(a.field === 'title' ? { titleTouched: true } : {}) };
  }
}

/** The control a line shows in Bagi menu: what the person chose, else what its assignment uses, else the default. */
export function modeOf(s: Pick<FlowState, 'modes' | 'assignments'>, line: { id: string; qty: number | null }): LineAssignment['mode'] {
  return s.modes[line.id] ?? s.assignments[line.id]?.mode ?? defaultMode(line);
}
