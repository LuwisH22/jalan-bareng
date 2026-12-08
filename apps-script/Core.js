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
var NOTICE_MAX_AGE = 48 * HOUR;
var TEST_MAX_AGE = 24 * HOUR;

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
    var d = {
      kind: base.kind,
      tripId: base.tripId,
      ref: base.ref,
      uid: member.uid,
      channel: ch,
      title: base.title,
      body: base.body,
      link: base.link,
    };
    if (ch === 'push') {
      var devices = user.devices || [];
      if (!devices.length) continue;
      d.tokens = devices.map(function (x) { return { deviceId: x.id, token: x.token }; });
    } else {
      var email = user.email || member.email;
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
          ref: 'target',
          version: t.version,
          title: (kind === 'h1' ? 'Besok kumpul: ' : 'Satu jam lagi kumpul: ') + trip.name,
          body: when + where + (kind === 'h1' ? '. Cek jadwal dan barang bawaan.' : '. Kabari teman kalau kamu sudah OTW.'),
          link: app + '/t/' + trip.id,
        };
        members.filter(going).forEach(function (m) {
          var u = users[m.uid];
          forMember(out, base, m, u, channelsFor(u && u.notifyChannel), deps);
        });
      }
    }

    // Schedule and meetup changes, to everyone going except whoever made the change.
    (trip.notices || []).forEach(function (n) {
      if (!n.createdAtMs || nowMs - n.createdAtMs > NOTICE_MAX_AGE || n.createdAtMs > nowMs + 5 * 60 * 1000) return;
      var base = {
        kind: 'change',
        tripId: trip.id,
        ref: n.id,
        version: 0,
        title: (n.kind === 'meetup_change' ? 'Titik kumpul berubah: ' : 'Jadwal berubah: ') + trip.name,
        body: n.summary,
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
  return recent || tests;
}
