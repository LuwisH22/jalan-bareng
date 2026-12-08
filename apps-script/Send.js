/**
 * Senders. Each returns { ok, permanent, error }.
 * permanent = retrying cannot help (token gone, address rejected).
 */

/** FCM HTTP v1, one request per device. Dead tokens are removed from the member's devices. */
function sendPush_(d) {
  var c = cfg_();
  var url = 'https://fcm.googleapis.com/v1/projects/' + c.projectId + '/messages:send';
  var sent = 0;
  var dead = 0;
  var lastError = '';
  d.tokens.forEach(function (t) {
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: googleHeaders_(),
      muteHttpExceptions: true,
      payload: JSON.stringify({
        message: {
          token: t.token,
          webpush: {
            notification: { title: d.title, body: d.body, icon: c.appUrl + '/icon-192.png' },
            fcm_options: { link: d.link },
          },
        },
      }),
    });
    var code = res.getResponseCode();
    if (code === 200) {
      sent++;
      return;
    }
    var body;
    try { body = JSON.parse(res.getContentText()); } catch (e) { body = {}; }
    var err = body.error || {};
    var fcmCode = ((err.details || []).filter(function (x) { return x.errorCode; })[0] || {}).errorCode || '';
    lastError = 'FCM ' + code + ' ' + (fcmCode || err.status || '');
    if (code === 404 || fcmCode === 'UNREGISTERED' || (code === 400 && fcmCode === 'INVALID_ARGUMENT')) {
      dead++;
      if (d.uid) fsDelete_('users/' + d.uid + '/devices/' + t.deviceId);
    }
  });
  if (sent > 0) return { ok: true, permanent: false, error: null };
  return { ok: false, permanent: dead === d.tokens.length, error: lastError || 'Tidak ada perangkat' };
}

/**
 * MailApp sends from the script owner's Gmail. Consumer accounts get about 100 recipients a day,
 * shared by every trip, so the worker checks the remaining quota before claiming an email.
 */
function sendEmail_(d) {
  if (!plainEmail(d.email)) return { ok: false, permanent: true, error: 'Alamat email tidak valid, tidak dikirim: ' + String(d.email).slice(0, 100) };
  var c = cfg_();
  var footer = d.kind === 'invite'
    ? '\n\nKalau kamu tidak merasa diundang, abaikan email ini.'
    : '\n\nAtur pengingat di ' + c.appUrl + '/pengaturan';
  try {
    MailApp.sendEmail({ to: d.email, subject: d.title, body: d.body + '\n\n' + d.link + footer, name: 'Jalan Bareng' });
    return { ok: true, permanent: false, error: null };
  } catch (e) {
    var msg = String(e && e.message || e);
    var permanent = /Invalid email|invalid.*recipient/i.test(msg);
    return { ok: false, permanent: permanent, error: 'Email: ' + msg.slice(0, 200) };
  }
}
