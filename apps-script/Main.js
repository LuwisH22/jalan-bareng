/**
 * Jalan Bareng reminder worker. Runs every 10 minutes from a time-driven trigger.
 *
 * Script Properties (Project Settings > Script Properties):
 *   FIREBASE_PROJECT_ID  required, e.g. jalan-bareng-12345
 *   APP_URL              required, e.g. https://jalan-bareng-12345.web.app
 *   ONLY_SEND_TO         optional, comma-separated emails or uids. When set, nobody else gets anything.
 *                        Use it while setting up so real friends are not messaged by a test.
 *   TEST_TRIP_ID, TEST_RECIPIENT_UID, TEST_CHANNEL (push|email|both)
 *                        used only by sendTestToConfiguredUser().
 */

function cfg_() {
  var p = PropertiesService.getScriptProperties();
  var projectId = p.getProperty('FIREBASE_PROJECT_ID');
  var appUrl = (p.getProperty('APP_URL') || '').replace(/\/$/, '');
  if (!projectId || !appUrl) throw new Error('Isi Script Properties FIREBASE_PROJECT_ID dan APP_URL dulu. Lihat README bagian Apps Script.');
  var only = (p.getProperty('ONLY_SEND_TO') || '').split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  return { projectId: projectId, appUrl: appUrl, onlySendTo: only };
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

/** Light read on every run: open trips plus their recent notices, pending tests and invite requests. */
function loadTrips_(nowMs) {
  var trips = fsQuery_('', { from: [{ collectionId: 'trips' }], where: fsWhere_('archived', 'EQUAL', false), limit: 50 });
  return trips.map(function (t) {
    var parent = 'trips/' + t.id;
    var since = function (ms) { return new Date(nowMs - ms); };
    var notices = fsQuery_(parent, { from: [{ collectionId: 'notices' }], where: fsWhere_('createdAt', 'GREATER_THAN_OR_EQUAL', since(NOTICE_MAX_AGE)), limit: 50 });
    var tests = fsQuery_(parent, { from: [{ collectionId: 'testSends' }], where: fsWhere_('createdAt', 'GREATER_THAN_OR_EQUAL', since(TEST_MAX_AGE)), limit: 20 });
    var invites = fsQuery_(parent, {
      from: [{ collectionId: 'invites' }],
      where: fsAnd_([fsWhere_('emailRequested', 'EQUAL', true), fsWhere_('status', 'EQUAL', 'pending')]),
      limit: 20,
    });
    var d = t.data;
    return {
      id: t.id,
      name: d.name,
      archived: d.archived,
      target: d.target ? { atMs: d.target.at, tz: d.target.tz, place: d.target.place, label: d.target.label, version: d.target.version } : null,
      members: [],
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

function allowed_(d, c) {
  if (!c.onlySendTo.length) return true;
  return c.onlySendTo.indexOf(String(d.uid || '').toLowerCase()) >= 0 || c.onlySendTo.indexOf(String(d.email || '').toLowerCase()) >= 0;
}

/**
 * Claim, send, record. Returns 'sent', 'retry', 'failed' or 'skipped'.
 * The claim is a create-only write (or an update guarded by updateTime), so two runs that
 * overlap cannot both send: the loser's write fails and it moves on.
 */
function deliver_(d, nowMs) {
  var path = 'dispatch/' + d.key;
  var existing = fsGet_(path);
  var rec = existing ? existing.data : null;
  var state = rec ? { status: rec.status, attempts: rec.attempts, leaseUntilMs: rec.leaseUntil, nextAttemptMs: rec.nextAttemptAt } : null;
  if (!shouldAttempt(state, nowMs)) return rec ? rec.status : 'skipped';
  if (d.channel === 'email' && MailApp.getRemainingDailyQuota() < 1) {
    console.warn('Kuota email harian habis; ' + d.kind + ' untuk ' + (d.uid || d.email) + ' dicoba lagi besok kalau masih dalam jendela waktunya.');
    return 'skipped';
  }

  var attempts = (rec && rec.attempts ? rec.attempts : 0) + 1;
  var claim = {
    status: 'sending', attempts: attempts, leaseUntil: new Date(nowMs + LEASE_MS),
    kind: d.kind, tripId: d.tripId, ref: d.ref, uid: d.uid, channel: d.channel, updatedAt: new Date(nowMs),
  };
  var won = existing ? fsPatch_(path, claim, existing.updateTime) : fsCreate_('dispatch', d.key, Object.assign({ createdAt: new Date(nowMs) }, claim));
  if (!won) return 'skipped';

  var result = d.channel === 'push' ? sendPush_(d) : sendEmail_(d);
  if (result.ok) {
    fsPatch_(path, { status: 'sent', sentAt: new Date(), error: null });
    return 'sent';
  }
  var next = afterFailure(attempts, nowMs, result.permanent);
  fsPatch_(path, { status: next.status, nextAttemptAt: next.nextAttemptMs ? new Date(next.nextAttemptMs) : null, error: result.error });
  console.warn(d.kind + ' ke ' + (d.uid || d.email) + ' lewat ' + d.channel + ': ' + result.error + ' (' + next.status + ')');
  return next.status;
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
  var trips = loadTrips_(nowMs);
  var users = {};
  trips.forEach(function (t) { if (tripNeedsPeople(t, nowMs)) loadPeople_(t, users); });
  var planned = planDeliveries({ appUrl: c.appUrl, trips: trips, users: users }, nowMs, deps_());
  var outcomes = {};
  planned.forEach(function (d) {
    if (!allowed_(d, c)) {
      outcomes[d.key] = 'skipped';
      console.log('ONLY_SEND_TO aktif, dilewati: ' + d.kind + ' ke ' + (d.uid || d.email));
      return;
    }
    if (dryRun) {
      console.log('[uji kering] ' + d.kind + ' ' + d.channel + ' ke ' + (d.uid || d.email) + ': ' + d.title);
      return;
    }
    try {
      outcomes[d.key] = deliver_(d, nowMs);
    } catch (e) {
      outcomes[d.key] = 'retry';
      console.error('Gagal memproses ' + d.key + ': ' + e);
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
  var trip = loadTrips_(nowMs).filter(function (t) { return t.id === tripId; })[0];
  if (!trip) throw new Error('Trip ' + tripId + ' tidak ditemukan atau sudah diarsipkan.');
  var users = {};
  loadPeople_(trip, users);
  if (!trip.members.some(function (m) { return m.uid === uid; })) throw new Error('UID ' + uid + ' bukan anggota trip ini.');
  // A one-off request that exists only in this run; its dispatch key is unique to this moment.
  trip.notices = [];
  trip.invites = [];
  trip.testSends = [{ id: 'manual-' + nowMs, targetUid: uid, channel: channel, createdAtMs: nowMs, status: null }];
  trip.target = null;
  var planned = planDeliveries({ appUrl: cfg_().appUrl, trips: [trip], users: users }, nowMs, deps_());
  if (!planned.length) throw new Error('Tidak ada saluran yang bisa dipakai: cek perangkat push atau email orang ini.');
  planned.forEach(function (d) { console.log(d.channel + ': ' + deliver_(d, nowMs)); });
}
