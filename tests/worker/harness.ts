import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

/**
 * Runs the real Apps Script files against the Firestore emulator.
 * Apps Script's UrlFetchApp is synchronous, so Firestore calls go through curl;
 * FCM and MailApp are recorded instead of sent.
 */
export const PROJECT = 'demo-worker';
const EMU = 'http://127.0.0.1:8080';
export const DOCS = `${EMU}/v1/projects/${PROJECT}/databases/(default)/documents`;

export type Push = { token: string; title: string; body: string; link: string };
export type Mail = { to: string; subject: string; body: string };

export function makeWorker(props: Record<string, string>, fcm: (token: string) => { code: number; body?: unknown } = () => ({ code: 200 })) {
  const pushes: Push[] = [];
  const mails: Mail[] = [];
  const logs: string[] = [];
  const userProjects = new Set<string>();
  let quota = 100;

  function curl(method: string, url: string, payload?: string) {
    const args = ['-s', '-X', method.toUpperCase(), '-H', 'Authorization: Bearer owner', '-H', 'Content-Type: application/json', '-w', '\n%{http_code}', url];
    if (payload !== undefined) args.push('--data-binary', '@-');
    const out = execFileSync('curl', args, { input: payload ?? '', encoding: 'utf8' });
    const i = out.lastIndexOf('\n');
    return { code: Number(out.slice(i + 1)), text: out.slice(0, i) };
  }

  const response = (code: number, text: string) => ({ getResponseCode: () => code, getContentText: () => text });

  const UrlFetchApp = {
    fetch(url: string, opts: { method?: string; payload?: string; headers?: Record<string, string> }) {
      userProjects.add(opts.headers?.['x-goog-user-project'] ?? '(none)');
      if (url.startsWith('https://fcm.googleapis.com/')) {
        const msg = JSON.parse(opts.payload!).message;
        const r = fcm(msg.token);
        if (r.code === 200) pushes.push({ token: msg.token, title: msg.webpush.notification.title, body: msg.webpush.notification.body, link: msg.webpush.fcm_options.link });
        return response(r.code, JSON.stringify(r.body ?? {}));
      }
      const local = url.replace('https://firestore.googleapis.com', EMU);
      const r = curl(opts.method ?? 'get', local, opts.payload);
      return response(r.code, r.text);
    },
  };
  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (_a: string, s: string) => [...createHash('sha256').update(s, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
    formatDate(d: Date, tz: string, pattern: string) {
      if (pattern !== 'u|d|M|yyyy|HH.mm|XXX') throw new Error(`unexpected pattern ${pattern}`);
      const f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
      }).formatToParts(d);
      const g = (t: string) => f.find((p) => p.type === t)!.value;
      const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(g('weekday')) + 1;
      const off = g('timeZoneName').replace('GMT', '') || 'Z';
      return [dow, g('day'), g('month'), g('year'), `${g('hour')}.${g('minute')}`, off].join('|');
    },
  };
  const MailApp = {
    sendEmail(m: Mail) {
      quota--;
      mails.push({ to: m.to, subject: m.subject, body: m.body });
    },
    getRemainingDailyQuota: () => quota,
  };
  const context = vm.createContext({
    UrlFetchApp,
    Utilities,
    MailApp,
    ScriptApp: { getOAuthToken: () => 'unused' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    console: { log: (s: string) => logs.push(s), warn: (s: string) => logs.push(s), error: (s: string) => logs.push(s) },
    Date,
    JSON,
  });
  for (const f of readdirSync('apps-script').filter((n) => n.endsWith('.js')).sort()) {
    vm.runInContext(readFileSync(`apps-script/${f}`, 'utf8'), context, { filename: f });
  }
  const g = context as unknown as {
    runOnce_: (now: number, dry: boolean) => void;
    deliver_: (d: unknown, now: number) => string;
    fsGet_: (p: string) => unknown;
  };
  return {
    pushes,
    mails,
    logs,
    get userProjects() { return [...userProjects]; },
    setQuota: (n: number) => { quota = n; },
    runAt: (now: number) => g.runOnce_(now, false),
    context: g,
  };
}

/* Admin writes and reads for test setup (the emulator accepts "Bearer owner" as admin). */

function value(v: unknown): unknown {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') return { mapValue: { fields: fields(v as Record<string, unknown>) } };
  return { stringValue: String(v) };
}
function fields(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)]));
}
const ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

export async function put(path: string, data: Record<string, unknown>) {
  const r = await fetch(`${DOCS}/${path}`, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: fields(data) }) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
}

export async function read(path: string): Promise<Record<string, unknown> | null> {
  const r = await fetch(`${DOCS}/${path}`, { headers: ADMIN });
  if (r.status === 404) return null;
  const doc = (await r.json()) as { fields?: Record<string, Record<string, unknown>> };
  const decode = (v: Record<string, unknown>): unknown => {
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('booleanValue' in v) return v.booleanValue;
    if ('timestampValue' in v) return Date.parse(v.timestampValue as string);
    if ('nullValue' in v) return null;
    if ('mapValue' in v) return Object.fromEntries(Object.entries((v.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields ?? {}).map(([k, x]) => [k, decode(x)]));
    return v;
  };
  return Object.fromEntries(Object.entries(doc.fields ?? {}).map(([k, v]) => [k, decode(v)]));
}

export async function list(path: string): Promise<string[]> {
  const r = await fetch(`${DOCS}/${path}?pageSize=300`, { headers: ADMIN });
  const body = (await r.json()) as { documents?: { name: string }[] };
  return (body.documents ?? []).map((d) => d.name.split('/').pop()!);
}

export async function wipe() {
  const r = await fetch(`${EMU}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  if (!r.ok) throw new Error(`wipe: ${r.status}`);
}
