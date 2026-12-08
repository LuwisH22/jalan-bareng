/**
 * Jalan Bareng reminder worker. Runs every 10 minutes from a time-driven trigger.
 *
 * Script Properties (Project Settings > Script Properties):
 *   FIREBASE_PROJECT_ID  required, e.g. jalan-bareng-12345
 *   APP_URL              required, e.g. https://jalan-bareng-12345.web.app
 *   OWNER_UIDS           required, comma-separated Firebase Auth uids (Firebase console > Authentication > Users).
 *                        Only trips owned by these accounts are read. Anyone can sign up to the app and
 *                        create a trip, and this script mails from your Gmail, so strangers' trips must not count.
 *   ONLY_SEND_TO         optional, comma-separated emails or uids. When set, nobody else gets anything;
 *                        a listed uid or member email covers that person's push and email.
 *                        Use it while setting up so real friends are not messaged by a test.
 *   TEST_TRIP_ID, TEST_RECIPIENT_UID, TEST_CHANNEL (push|email|both)
 *                        used only by sendTestToConfiguredUser().
 */

function cfg_() {
  var p = PropertiesService.getScriptProperties();
  var projectId = p.getProperty('FIREBASE_PROJECT_ID');
  var appUrl = (p.getProperty('APP_URL') || '').replace(/\/$/, '');
  if (!projectId || !appUrl) throw new Error('Isi Script Properties FIREBASE_PROJECT_ID dan APP_URL dulu. Lihat README bagian Apps Script.');
  var owners = (p.getProperty('OWNER_UIDS') || '').split(',').map(function (s) { return s.trim(); }).filter(String);
  if (!owners.length) throw new Error('Isi Script Properties OWNER_UIDS dengan UID akun pemilik trip (Firebase console > Authentication > Users). Tanpa itu worker tidak membaca trip mana pun.');
  var only = (p.getProperty('ONLY_SEND_TO') || '').split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  return { projectId: projectId, appUrl: appUrl, ownerUids: owners, onlySendTo: only };
}

function hex_(bytes) {
  return bytes.map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}

function deps_() {
  return {
    hash: function (s) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); },
    when: function (atMs, tz) {
      var p = Utilities.formatDate(new Date(atMs), tz, 'u|d|M|yyyy|HH.mm|XXX').split('|');
      return { dow: Number(p[0]), day: Number(p[1]), month: Number(p[2]), year: Number(p[3]), hm: p[4], offset: p[5] === 'Z' ? '+00:00' : p[5] };
    },
  };
}

/* Reading ------------------------------------------------------------------- */

/**
 * Light read on every run: open trips of the listed owners, plus their recent notices, pending tests
 * and invite requests, and Fix plans starting within a day when the trip dates make that possible.
 * Two equality filters need no composite index: Firestore merges the single-field ones.
 */
function loadTrips_(nowMs, ownerUids) {
  var trips = [];
  ownerUids.forEach(function (uid) {
    trips = trips.concat(fsQuery_('', {
      from: [{ collectionId: 'trips' }],
      where: fsAnd_([fsWhere_('ownerUid', 'EQUAL', uid), fsWhere_('archived', 'EQUAL', false)]),
      limit: 50,
    }));
  });
  return trips.map(function (t) {
    var parent = 'trips/' + t.id;
    var since = function (ms) { return new Date(nowMs - ms); };
    var d = t.data;
    var dates = { archived: d.archived, startDate: d.startDate, endDate: d.endDate };
    // Range on startAt only, so the automatic single-field index serves it; status is checked in Core.
    var items = tripMayHaveItemsDue(dates, nowMs) ? fsQuery_(parent, {
      from: [{ collectionId: 'items' }],
      where: fsAnd_([
        fsWhere_('startAt', 'GREATER_THAN', new Date(nowMs + H1_UNTIL)),
        fsWhere_('startAt', 'LESS_THAN_OR_EQUAL', new Date(nowMs + H1_FROM)),
      ]),
      limit: 50,
    }) : [];
    var notices = fsQuery_(parent, { from: [{ collectionId: 'notices' }], where: fsWhere_('createdAt', 'GREATER_THAN_OR_EQUAL', since(NOTICE_MAX_AGE)), limit: 50 });
    var tests = fsQuery_(parent, { from: [{ collectionId: 'testSends' }], where: fsWhere_('createdAt', 'GREATER_THAN_OR_EQUAL', since(TEST_MAX_AGE)), limit: 20 });
    var invites = fsQuery_(parent, {
      from: [{ collectionId: 'invites' }],
      where: fsAnd_([fsWhere_('emailRequested', 'EQUAL', true), fsWhere_('status', 'EQUAL', 'pending')]),
      limit: 20,
    });
    return {
      id: t.id,
      name: d.name,
      ownerUid: d.ownerUid,
      tz: d.tz,
      archived: d.archived,
      startDate: d.startDate,
      endDate: d.endDate,
      target: d.target ? { atMs: d.target.at, tz: d.target.tz, place: d.target.place, label: d.target.label, version: d.target.version } : null,
      members: [],
      items: items.map(function (i) {
        return { id: i.id, title: i.data.title, status: i.data.status, startAtMs: i.data.startAt, tz: i.data.tz, location: i.data.location, version: i.data.version };
      }),
      notices: notices.map(function (n) { return { id: n.id, kind: n.data.kind, summary: n.data.summary, createdBy: n.data.createdBy, createdAtMs: n.data.createdAt }; }),
      testSends: tests.map(function (s) { return { id: s.id, targetUid: s.data.targetUid, channel: s.data.channel, createdAtMs: s.data.createdAt, status: s.data.status || null }; }),
      invites: invites.map(function (i) {
        return {
          id: i.id, emailLower: i.data.emailLower, tripName: i.data.tripName, expiresAtMs: i.data.expiresAt,
          status: i.data.status, emailRequested: i.data.emailRequested, emailSentAtMs: i.data.emailSentAt || null,
        };
      }),
    };
  });
}

/** Members and their notification settings, only for trips that have something due. */
function loadPeople_(trip, users) {
  trip.members = fsList_('trips/' + trip.id + '/members', 100).map(function (m) {
    return { uid: m.id, displayName: m.data.displayName, email: m.data.email, rsvp: m.data.rsvp };
  });
  trip.members.forEach(function (m) {
    if (users[m.uid]) return;
    var profile = fsGet_('users/' + m.uid);
    // Devices are read even for email-only members: an owner's push test may target them.
    var devices = profile ? fsList_('users/' + m.uid + '/devices', 20).map(function (x) { return { id: x.id, token: x.data.token }; }) : [];
    users[m.uid] = profile ? { email: profile.data.email, notifyChannel: profile.data.notifyChannel, devices: devices } : null;
  });
}

/* Delivering ---------------------------------------------------------------- */

/**
 * ONLY_SEND_TO lists uids or emails. A push delivery has no address of its own, so an email also
 * matches the member it belongs to, using the trip's member record (checked against the verified
 * sign-in when they joined), never the profile email the person writes themselves.
 */
function allowed_(d, c, memberEmails) {
  if (!c.onlySendTo.length) return true;
  var email = d.email || memberEmails[d.tripId + '/' + d.uid] || '';
  return c.onlySendTo.indexOf(String(d.uid || '').toLowerCase()) >= 0 || c.onlySendTo.indexOf(String(email).toLowerCase()) >= 0;
}

function memberEmails_(trips) {
  var out = {};
  trips.forEach(function (t) {
    (t.members || []).forEach(function (m) { if (m.email) out[t.id + '/' + m.uid] = m.email; });
  });
  return out;
}

/**
 * Claims one delivery. The claim is a create-only write (or an update guarded by updateTime),
 * so two runs that overlap cannot both send: the loser's write fails and it moves on.
 * Returns { path, attempts } when this run owns it, otherwise { outcome }.
 */
function claim_(d, nowMs) {
  var path = 'dispatch/' + d.key;
  var existing = fsGet_(path);
  var rec = existing ? existing.data : null;
  var state = rec ? { status: rec.status, attempts: rec.attempts, leaseUntilMs: rec.leaseUntil, nextAttemptMs: rec.nextAttemptAt } : null;
  if (!shouldAttempt(state, nowMs)) return { outcome: rec ? rec.status : 'skipped' };
  var attempts = (rec && rec.attempts ? rec.attempts : 0) + 1;
  var claim = {
    status: 'sending', attempts: attempts, leaseUntil: new Date(nowMs + LEASE_MS),
    kind: d.kind, tripId: d.tripId, ref: d.ref, uid: d.uid, channel: d.channel, updatedAt: new Date(nowMs),
  };
  var won = existing ? fsPatch_(path, claim, existing.updateTime) : fsCreate_('dispatch', d.key, Object.assign({ createdAt: new Date(nowMs) }, claim));
  return won ? { path: path, attempts: attempts } : { outcome: 'skipped' };
}

/** True when MailApp quota says this email waits for a later run. */
function emailHeld_(d) {
  var left = MailApp.getRemainingDailyQuota();
  if (emailQuotaOk(d.kind, left)) return false;
  var who = d.uid || d.email;
  if (left < 1) console.warn('Kuota email harian habis; ' + d.kind + ' untuk ' + who + ' dicoba lagi besok kalau masih dalam jendela waktunya.');
  else console.warn('Sisa kuota email ' + left + ', disimpan untuk pengingat kumpul; ' + d.kind + ' untuk ' + who + ' dicoba lagi di putaran berikutnya.');
  return true;
}

/**
 * Claims each delivery of one message, sends one message listing only the claimed ones,
 * then records the result on every claimed delivery. Writes 'sent', 'retry', 'failed' or
 * 'skipped' into outcomes by delivery key.
 */
function deliverGroup_(ds, nowMs, outcomes) {
  if (ds[0].channel === 'email' && emailHeld_(ds[0])) {
    ds.forEach(function (d) { outcomes[d.key] = 'skipped'; });
    return;
  }
  var claimed = [];
  ds.forEach(function (d) {
    var c = claim_(d, nowMs);
    if (c.path) claimed.push({ d: d, path: c.path, attempts: c.attempts });
    else outcomes[d.key] = c.outcome;
  });
  if (!claimed.length) return;

  var msg = Object.assign({}, claimed[0].d, composeMessage(claimed.map(function (c) { return c.d; })));
  var result = msg.channel === 'push' ? sendPush_(msg) : sendEmail_(msg);
  claimed.forEach(function (c) {
    if (result.ok) {
      fsPatch_(c.path, { status: 'sent', sentAt: new Date(), error: null });
      outcomes[c.d.key] = 'sent';
      return;
    }
    var next = afterFailure(c.attempts, nowMs, result.permanent);
    fsPatch_(c.path, { status: next.status, nextAttemptAt: next.nextAttemptMs ? new Date(next.nextAttemptMs) : null, error: result.error });
    outcomes[c.d.key] = next.status;
  });
  if (!result.ok) console.warn(msg.kind + ' ke ' + (msg.uid || msg.email) + ' lewat ' + msg.channel + ': ' + result.error + (claimed.length > 1 ? ' (' + claimed.length + ' kabar)' : ''));
}

/** One delivery on its own. Returns its outcome. */
function deliver_(d, nowMs) {
  var outcomes = {};
  deliverGroup_([d], nowMs, outcomes);
  return outcomes[d.key];
}

/** After the run: close test requests and invite emails whose deliveries are final. */
function settle_(trips, planned, outcomes) {
  trips.forEach(function (trip) {
    trip.testSends.forEach(function (s) {
      if (s.status) return;
      var mine = planned.filter(function (d) { return d.kind === 'test' && d.ref === s.id; });
      if (!mine.length) {
        var who = trip.members.some(function (m) { return m.uid === s.targetUid; });
        fsPatch_('trips/' + trip.id + '/testSends/' + s.id, {
          status: 'gagal',
          detail: who ? 'Orang ini belum punya perangkat push atau email untuk saluran itu' : 'Sudah bukan anggota trip',
        });
        return;
      }
      var res = mine.map(function (d) { return outcomes[d.key]; });
      if (res.some(function (r) { return r === 'retry' || r === 'sending' || r === 'skipped'; })) return;
      var failed = res.filter(function (r) { return r === 'failed'; }).length;
      fsPatch_('trips/' + trip.id + '/testSends/' + s.id, failed
        ? { status: 'gagal', detail: failed + ' dari ' + res.length + ' saluran gagal; lihat log Apps Script' }
        : { status: 'terkirim', detail: mine.map(function (d) { return d.channel; }).join(' dan ') });
    });
    trip.invites.forEach(function (inv) {
      var d = planned.filter(function (x) { return x.kind === 'invite' && x.ref === inv.id; })[0];
      if (d && outcomes[d.key] === 'sent') fsPatch_('trips/' + trip.id + '/invites/' + inv.id, { emailSentAt: new Date() });
    });
  });
}

function runOnce_(nowMs, dryRun) {
  var c = cfg_();
  var trips = loadTrips_(nowMs, c.ownerUids);
  var users = {};
  trips.forEach(function (t) { if (tripNeedsPeople(t, nowMs)) loadPeople_(t, users); });
  var planned = planDeliveries({ appUrl: c.appUrl, trips: trips, users: users }, nowMs, deps_());
  var outcomes = {};
  var emails = memberEmails_(trips);
  var allowed = planned.filter(function (d) {
    if (allowed_(d, c, emails)) return true;
    outcomes[d.key] = 'skipped';
    console.log('ONLY_SEND_TO aktif, dilewati: ' + d.kind + ' ke ' + (d.uid || d.email));
    return false;
  });
  groupDeliveries(allowed).forEach(function (g) {
    if (dryRun) {
      console.log('[uji kering] ' + g[0].kind + ' ' + g[0].channel + ' ke ' + (g[0].uid || g[0].email) + ': ' + composeMessage(g).title);
      return;
    }
    try {
      deliverGroup_(g, nowMs, outcomes);
    } catch (e) {
      g.forEach(function (d) { if (!outcomes[d.key]) outcomes[d.key] = 'retry'; });
      console.error('Gagal memproses ' + g[0].kind + ' untuk ' + (g[0].uid || g[0].email) + ': ' + e);
    }
  });
  if (!dryRun) settle_(trips, planned, outcomes);
  console.log(trips.length + ' trip, ' + planned.length + ' kiriman direncanakan, sisa kuota email ' + MailApp.getRemainingDailyQuota());
}

/* Entry points ---------------------------------------------------------------- */

/** The trigger target. A script lock keeps two runs of this project from overlapping. */
function run() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10 * 1000)) {
    console.log('Putaran sebelumnya masih jalan; yang ini dilewati.');
    return;
  }
  try {
    runOnce_(Date.now(), false);
  } finally {
    lock.releaseLock();
  }
}

/** Shows what would be sent right now, without sending or writing anything. */
function dryRun() {
  runOnce_(Date.now(), true);
}

/** Run once from the editor after setup. Replaces any earlier trigger for run(). */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(10).create();
  console.log('Pemicu terpasang: run() tiap 10 menit.');
}

function removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(t);
  });
  console.log('Pemicu dihapus.');
}

/**
 * Sends one test notification to the member named in Script Properties, right now.
 * Nobody else is ever selected by this function.
 */
function sendTestToConfiguredUser() {
  var p = PropertiesService.getScriptProperties();
  var tripId = p.getProperty('TEST_TRIP_ID');
  var uid = p.getProperty('TEST_RECIPIENT_UID');
  var channel = p.getProperty('TEST_CHANNEL') || 'email';
  if (!tripId || !uid) throw new Error('Isi TEST_TRIP_ID dan TEST_RECIPIENT_UID di Script Properties dulu.');
  if (['push', 'email', 'both'].indexOf(channel) < 0) throw new Error('TEST_CHANNEL harus push, email, atau both.');
  var nowMs = Date.now();
  var trip = loadTrips_(nowMs, cfg_().ownerUids).filter(function (t) { return t.id === tripId; })[0];
  if (!trip) throw new Error('Trip ' + tripId + ' tidak ditemukan, sudah diarsipkan, atau pemiliknya tidak ada di OWNER_UIDS.');
  var users = {};
  loadPeople_(trip, users);
  if (!trip.members.some(function (m) { return m.uid === uid; })) throw new Error('UID ' + uid + ' bukan anggota trip ini.');
  // A one-off request that exists only in this run; its dispatch key is unique to this moment.
  trip.notices = [];
  trip.invites = [];
  trip.items = [];
  trip.testSends = [{ id: 'manual-' + nowMs, targetUid: uid, channel: channel, createdAtMs: nowMs, status: null }];
  trip.target = null;
  var planned = planDeliveries({ appUrl: cfg_().appUrl, trips: [trip], users: users }, nowMs, deps_());
  if (!planned.length) throw new Error('Tidak ada saluran yang bisa dipakai: cek perangkat push atau email orang ini.');
  planned.forEach(function (d) { console.log(d.channel + ': ' + deliver_(d, nowMs)); });
}
