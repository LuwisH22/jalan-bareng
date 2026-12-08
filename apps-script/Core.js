/**
 * Pure planning logic for the reminder worker. No Apps Script services are used here,
 * so the same file runs under Vitest (tests/unit/appsscript-core.test.ts).
 *
 * Every delivery has a stable key: hex SHA-256 of what it is about and who gets it.
 * The worker claims dispatch/{key} with a create-only precondition, so overlapping
 * runs and repeated windows can never send the same thing twice.
 */

var MAX_ATTEMPTS = 3;
var LEASE_MS = 5 * 60 * 1000;
var RETRY_STEP_MS = 10 * 60 * 1000;

var HOUR = 3600 * 1000;
/** H-1 goes out from 24 hours before until the one-hour reminder takes over. */
var H1_FROM = 24 * HOUR;
var H1_UNTIL = 2 * HOUR;
var JAM1_FROM = HOUR;
var DAY = 24 * HOUR;
var NOTICE_MAX_AGE = 48 * HOUR;
var TEST_MAX_AGE = 24 * HOUR;
/** Below this many emails left for the day, only meetup reminders may use MailApp. */
var EMAIL_RESERVE = 20;
/** A grouped message lists this many lines, then "dan N lainnya". */
var GROUP_LINES = 4;
/** These kinds are claimed one by one but delivered as one message per person and channel. */
var GROUPED = { change: true, item_h1: true };

var HARI = ['', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
var BULAN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
var INDONESIA = { 'Asia/Jakarta': 'WIB', 'Asia/Pontianak': 'WIB', 'Asia/Makassar': 'WITA', 'Asia/Jayapura': 'WIT' };

function deliveryKey(parts, hash) {
  return hash(parts.join('|'));
}

/** "+07:00" -> "GMT+7", "+05:30" -> "GMT+5:30" */
function gmtLabel(offset) {
  var m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset || '');
  if (!m) return 'GMT';
  var h = String(Number(m[2]));
  return 'GMT' + m[1] + h + (m[3] === '00' ? '' : ':' + m[3]);
}

/** Same shape as the app's formatStub: "Sab, 16 Jan 2027 · 07.00 WIB". */
function formatWhen(atMs, tz, when) {
  var p = when(atMs, tz);
  var label = INDONESIA[tz] || gmtLabel(p.offset);
  return HARI[p.dow] + ', ' + p.day + ' ' + BULAN[p.month] + ' ' + p.year + ' · ' + p.hm + ' ' + label;
}

/**
 * "Hari ini" or "Besok" for an event at most 24 hours away, by calendar date in the event's own
 * zone: a plan at 20.00 is "Hari ini" when the reminder goes out that morning.
 */
function dayWord(atMs, nowMs, tz, when) {
  var a = when(atMs, tz);
  var n = when(nowMs, tz);
  return a.year === n.year && a.month === n.month && a.day === n.day ? 'Hari ini' : 'Besok';
}

/** Same pattern as plainEmail() in firestore.rules: exactly one address, no list separators. */
function plainEmail(s) {
  return typeof s === 'string' && /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(s);
}

/** remaining: MailApp's remaining daily quota. */
function emailQuotaOk(kind, remaining) {
  if (remaining < 1) return false;
  if (kind === 'h1' || kind === 'jam1') return true;
  return remaining >= EMAIL_RESERVE;
}

function itemDue(item, nowMs) {
  if (item.status !== 'fix' || !item.startAtMs) return false;
  var left = item.startAtMs - nowMs;
  return left > H1_UNTIL && left <= H1_FROM;
}

/**
 * Whether a Fix item could start inside the H-1 window, judged from the trip dates alone,
 * so a trip months away costs no item query. A day of slack each side covers every time zone.
 */
function tripMayHaveItemsDue(trip, nowMs) {
  if (trip.archived) return false;
  if (!trip.startDate || !trip.endDate) return true;
  var first = Date.parse(trip.startDate + 'T00:00:00Z') - DAY;
  var last = Date.parse(trip.endDate + 'T00:00:00Z') + 2 * DAY;
  if (isNaN(first) || isNaN(last)) return true;
  return nowMs + H1_FROM >= first && nowMs + H1_UNTIL <= last;
}

function channelsFor(pref) {
  if (pref === 'push') return ['push'];
  if (pref === 'email') return ['email'];
  if (pref === 'both') return ['push', 'email'];
  return [];
}

function going(member) {
  return member.rsvp === 'ikut' || member.rsvp === 'tentatif';
}

/** Turns one message for one member into zero, one or two deliveries. */
function forMember(out, base, member, user, channels, deps) {
  if (!user) return;
  for (var i = 0; i < channels.length; i++) {
    var ch = channels[i];
    var d = {};
    for (var k in base) if (k !== 'version') d[k] = base[k];
    d.uid = member.uid;
    d.channel = ch;
    if (ch === 'push') {
      var devices = user.devices || [];
      if (!devices.length) continue;
      d.tokens = devices.map(function (x) { return { deviceId: x.id, token: x.token }; });
    } else {
      // The member doc's email was checked against the verified sign-in when they joined;
      // users/{uid}.email is written by the person themselves.
      var email = member.email || user.email;
      if (!email) continue;
      d.email = email;
    }
    d.key = deliveryKey([base.kind, base.tripId, base.ref, base.version, member.uid, ch], deps.hash);
    out.push(d);
  }
}

/**
 * snapshot: { appUrl, trips: [...], users: { uid: { email, notifyChannel, devices: [{ id, token }] } } }
 * deps: { hash(string) -> hex, when(atMs, tz) -> { dow 1..7 (Mon=1), day, month, year, hm "07.00", offset "+07:00" } }
 */
function planDeliveries(snapshot, nowMs, deps) {
  var out = [];
  var users = snapshot.users || {};
  var app = snapshot.appUrl.replace(/\/$/, '');

  snapshot.trips.forEach(function (trip) {
    if (trip.archived) return;
    var members = trip.members || [];
    var byUid = {};
    members.forEach(function (m) { byUid[m.uid] = m; });
    var t = trip.target;

    // Meetup reminders, for everyone who is going or might go.
    if (t && t.atMs) {
      var left = t.atMs - nowMs;
      var kind = null;
      if (left > H1_UNTIL && left <= H1_FROM) kind = 'h1';
      else if (left > 0 && left <= JAM1_FROM) kind = 'jam1';
      if (kind) {
        var when = formatWhen(t.atMs, t.tz, deps.when);
        var where = t.place ? ' di ' + t.place : '';
        var base = {
          kind: kind,
          tripId: trip.id,
          tripName: trip.name,
          ref: 'target',
          version: t.version,
          title: (kind === 'h1' ? dayWord(t.atMs, nowMs, t.tz, deps.when) + ' kumpul: ' : 'Satu jam lagi kumpul: ') + trip.name,
          body: when + where + (kind === 'h1' ? '. Cek jadwal dan barang bawaan.' : '. Kabari teman kalau kamu sudah OTW.'),
          link: app + '/t/' + trip.id,
        };
        members.filter(going).forEach(function (m) {
          var u = users[m.uid];
          forMember(out, base, m, u, channelsFor(u && u.notifyChannel), deps);
        });
      }
    }

    // Fix plans starting in the H-1 window, to everyone going. The item version is in the key,
    // so a rescheduled plan reminds again.
    (trip.items || []).filter(function (it) { return itemDue(it, nowMs); }).forEach(function (it) {
      var itemTz = it.tz || trip.tz || 'Asia/Jakarta';
      var when = formatWhen(it.startAtMs, itemTz, deps.when);
      var day = dayWord(it.startAtMs, nowMs, itemTz, deps.when);
      var base = {
        kind: 'item_h1',
        tripId: trip.id,
        tripName: trip.name,
        ref: it.id,
        version: it.version || 0,
        day: day,
        title: day + ': ' + it.title,
        body: trip.name + ': ' + when + (it.location ? ' di ' + it.location : '') + '.',
        line: it.title + ': ' + when,
        sortMs: it.startAtMs,
        link: app + '/t/' + trip.id + '/jadwal',
      };
      members.filter(going).forEach(function (m) {
        var u = users[m.uid];
        forMember(out, base, m, u, channelsFor(u && u.notifyChannel), deps);
      });
    });

    // Schedule and meetup changes, to everyone going except whoever made the change.
    (trip.notices || []).forEach(function (n) {
      if (!n.createdAtMs || nowMs - n.createdAtMs > NOTICE_MAX_AGE || n.createdAtMs > nowMs + 5 * 60 * 1000) return;
      var base = {
        kind: 'change',
        tripId: trip.id,
        tripName: trip.name,
        ref: n.id,
        version: 0,
        title: (n.kind === 'meetup_change' ? 'Titik kumpul berubah: ' : 'Jadwal berubah: ') + trip.name,
        body: n.summary,
        line: n.summary,
        sortMs: n.createdAtMs,
        link: app + '/t/' + trip.id + (n.kind === 'meetup_change' ? '' : '/jadwal'),
      };
      members.filter(going).forEach(function (m) {
        if (m.uid === n.createdBy) return;
        var u = users[m.uid];
        forMember(out, base, m, u, channelsFor(u && u.notifyChannel), deps);
      });
    });

    // Owner-requested tests: one member, the channel the owner picked.
    (trip.testSends || []).forEach(function (s) {
      if (s.status || !s.createdAtMs || nowMs - s.createdAtMs > TEST_MAX_AGE) return;
      var m = byUid[s.targetUid];
      if (!m) return;
      var base = {
        kind: 'test',
        tripId: trip.id,
        tripName: trip.name,
        ref: s.id,
        version: 0,
        title: 'Tes notifikasi: ' + trip.name,
        body: 'Kalau ini sampai, pengingat untuk ' + trip.name + ' akan sampai juga.',
        link: app + '/pengaturan',
      };
      forMember(out, base, m, users[m.uid], channelsFor(s.channel), deps);
    });

    // Invite emails the owner asked for. The address is the invitee's, not a member's.
    (trip.invites || []).forEach(function (inv) {
      if (inv.status !== 'pending' || !inv.emailRequested || inv.emailSentAtMs) return;
      if (!inv.expiresAtMs || inv.expiresAtMs <= nowMs) return;
      out.push({
        key: deliveryKey(['invite', trip.id, inv.id, 0, inv.emailLower, 'email'], deps.hash),
        kind: 'invite',
        tripId: trip.id,
        tripName: trip.name,
        ref: inv.id,
        uid: null,
        channel: 'email',
        email: inv.emailLower,
        title: 'Undangan ke trip ' + (inv.tripName || trip.name),
        body:
          'Kamu diundang ke trip ' + (inv.tripName || trip.name) + ' di Jalan Bareng.\n\n' +
          'Masuk atau daftar dengan email ' + inv.emailLower + ', lalu buka tautan di bawah. ' +
          'Tautan ini hanya berlaku untuk email itu dan kedaluwarsa ' + formatWhen(inv.expiresAtMs, trip.target ? trip.target.tz : 'Asia/Jakarta', deps.when) + '.',
        link: app + '/undangan/' + trip.id + '/' + inv.id,
      });
    });
  });
  return out;
}

/**
 * Splits planned deliveries into messages. Changes and next-day plans for the same trip,
 * person and channel share one message; everything else goes alone.
 */
function groupDeliveries(planned) {
  var out = [];
  var byKey = {};
  planned.forEach(function (d) {
    if (!GROUPED[d.kind]) {
      out.push([d]);
      return;
    }
    var k = [d.kind, d.tripId, d.uid, d.channel].join('|');
    if (!byKey[k]) {
      byKey[k] = [];
      out.push(byKey[k]);
    }
    byKey[k].push(d);
  });
  return out;
}

/** Title, body and link for the deliveries of one message that this run actually claimed. */
function composeMessage(ds) {
  if (ds.length === 1) return { title: ds[0].title, body: ds[0].body, link: ds[0].link };
  var sorted = ds.slice().sort(function (a, b) { return (a.sortMs || 0) - (b.sortMs || 0); });
  var lines = sorted.slice(0, GROUP_LINES).map(function (d) { return d.line || d.body; });
  if (sorted.length > GROUP_LINES) lines.push('dan ' + (sorted.length - GROUP_LINES) + ' lainnya');
  var name = ds[0].tripName;
  var title;
  if (ds[0].kind === 'item_h1') {
    var sameDay = ds.every(function (d) { return d.day === ds[0].day; });
    title = sameDay
      ? ds[0].day + ': ' + ds.length + ' agenda di ' + name
      : ds.length + ' agenda dalam 24 jam ke depan di ' + name;
  } else {
    title = ds.length + ' perubahan di jadwal ' + name;
  }
  var schedule = sorted.filter(function (d) { return /\/jadwal$/.test(d.link); })[0];
  return { title: title, body: lines.join('\n'), link: (schedule || sorted[0]).link };
}

/** existing: null or the dispatch record { status, attempts, leaseUntilMs, nextAttemptMs }. */
function shouldAttempt(existing, nowMs) {
  if (!existing) return true;
  if (existing.status === 'sent' || existing.status === 'failed') return false;
  if ((existing.attempts || 0) >= MAX_ATTEMPTS) return false;
  if (existing.status === 'sending') return !existing.leaseUntilMs || existing.leaseUntilMs <= nowMs;
  if (existing.status === 'retry') return !existing.nextAttemptMs || existing.nextAttemptMs <= nowMs;
  return false;
}

/** attempts: how many attempts have now been made, including the one that just failed. */
function afterFailure(attempts, nowMs, permanent) {
  if (permanent || attempts >= MAX_ATTEMPTS) return { status: 'failed', nextAttemptMs: null };
  return { status: 'retry', nextAttemptMs: nowMs + attempts * RETRY_STEP_MS };
}

/** True when this run could send something to members, so members and profiles are worth reading. */
function tripNeedsPeople(trip, nowMs) {
  if (trip.archived) return false;
  var t = trip.target;
  if (t && t.atMs) {
    var left = t.atMs - nowMs;
    if ((left > H1_UNTIL && left <= H1_FROM) || (left > 0 && left <= JAM1_FROM)) return true;
  }
  var recent = (trip.notices || []).some(function (n) { return n.createdAtMs && nowMs - n.createdAtMs <= NOTICE_MAX_AGE; });
  var tests = (trip.testSends || []).some(function (s) { return !s.status && s.createdAtMs && nowMs - s.createdAtMs <= TEST_MAX_AGE; });
  var items = (trip.items || []).some(function (it) { return itemDue(it, nowMs); });
  return recent || tests || items;
}
