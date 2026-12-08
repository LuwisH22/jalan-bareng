/**
 * Minimal Firestore REST client. Authenticates as the Google account that owns this script
 * (ScriptApp.getOAuthToken with the datastore scope), so it is not subject to the
 * security Rules: keep this script private to the trip owner.
 */

function fsBase_() {
  return 'https://firestore.googleapis.com/v1/projects/' + cfg_().projectId + '/databases/(default)/documents';
}

/**
 * Auth headers for Google APIs. x-goog-user-project bills quota to the Firebase project;
 * without it Google uses Apps Script's hidden default project, where these APIs are off.
 */
function googleHeaders_() {
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': cfg_().projectId };
}

function fsFetch_(method, url, payload) {
  var res = UrlFetchApp.fetch(url, {
    method: method,
    contentType: 'application/json',
    payload: payload ? JSON.stringify(payload) : undefined,
    headers: googleHeaders_(),
    muteHttpExceptions: true,
  });
  var text = res.getContentText();
  return { code: res.getResponseCode(), body: text ? JSON.parse(text) : null };
}

function fsFail_(what, r) {
  throw new Error('Firestore ' + what + ' gagal (' + r.code + '): ' + JSON.stringify(r.body).slice(0, 300));
}

/** Timestamps come back as epoch milliseconds; everything else as plain values. */
function fsDecode_(v) {
  if (!v) return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsDecode_);
  if ('mapValue' in v) return fsDecodeFields_(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  return null;
}

function fsDecodeFields_(fields) {
  var out = {};
  Object.keys(fields || {}).forEach(function (k) { out[k] = fsDecode_(fields[k]); });
  return out;
}

function fsEncode_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsEncode_) } };
  var fields = {};
  Object.keys(v).forEach(function (k) { fields[k] = fsEncode_(v[k]); });
  return { mapValue: { fields: fields } };
}

function fsEncodeFields_(obj) {
  return fsEncode_(obj).mapValue.fields;
}

function fsDoc_(d) {
  var parts = d.name.split('/');
  return { id: parts[parts.length - 1], name: d.name, updateTime: d.updateTime, data: fsDecodeFields_(d.fields) };
}

/** path like "trips/abc". Returns null when missing. */
function fsGet_(path) {
  var r = fsFetch_('get', fsBase_() + '/' + path);
  if (r.code === 404) return null;
  if (r.code !== 200) fsFail_('get ' + path, r);
  return fsDoc_(r.body);
}

/** Lists a collection, at most `max` documents. */
function fsList_(path, max) {
  var out = [];
  var token = '';
  do {
    var r = fsFetch_('get', fsBase_() + '/' + path + '?pageSize=' + Math.min(max, 300) + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    if (r.code !== 200) fsFail_('list ' + path, r);
    (r.body.documents || []).forEach(function (d) { out.push(fsDoc_(d)); });
    token = r.body.nextPageToken || '';
  } while (token && out.length < max);
  return out.slice(0, max);
}

/** Runs a structured query under parentPath ("" for the root, or "trips/abc"). */
function fsQuery_(parentPath, structuredQuery) {
  var url = fsBase_() + (parentPath ? '/' + parentPath : '') + ':runQuery';
  var r = fsFetch_('post', url, { structuredQuery: structuredQuery });
  if (r.code !== 200) fsFail_('query ' + parentPath, r);
  return (r.body || []).filter(function (x) { return x.document; }).map(function (x) { return fsDoc_(x.document); });
}

function fsWhere_(field, op, value) {
  return { fieldFilter: { field: { fieldPath: field }, op: op, value: fsEncode_(value) } };
}

function fsAnd_(filters) {
  return filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters: filters } };
}

/** Create-only: returns false when the document already exists (another run claimed it first). */
function fsCreate_(collectionPath, id, data) {
  var r = fsFetch_('post', fsBase_() + '/' + collectionPath + '?documentId=' + encodeURIComponent(id), { fields: fsEncodeFields_(data) });
  if (r.code === 409) return false;
  if (r.code !== 200) fsFail_('create ' + collectionPath + '/' + id, r);
  return true;
}

/**
 * Updates only the given fields. With updateTime, it succeeds only if nobody wrote the
 * document since it was read; returns false when that precondition fails or the document is gone.
 * Uses :commit so the precondition travels in the body (the emulator ignores it as a query parameter).
 */
function fsPatch_(path, data, updateTime) {
  var r = fsFetch_('post', fsBase_() + ':commit', {
    writes: [{
      update: { name: 'projects/' + cfg_().projectId + '/databases/(default)/documents/' + path, fields: fsEncodeFields_(data) },
      updateMask: { fieldPaths: Object.keys(data) },
      currentDocument: updateTime ? { updateTime: updateTime } : { exists: true },
    }],
  });
  if (r.code === 200) return true;
  var status = r.body && r.body.error && r.body.error.status;
  if (r.code === 409 || r.code === 404 || status === 'FAILED_PRECONDITION' || status === 'NOT_FOUND') return false;
  fsFail_('update ' + path, r);
}

function fsDelete_(path) {
  var r = fsFetch_('delete', fsBase_() + '/' + path);
  if (r.code !== 200 && r.code !== 404) fsFail_('delete ' + path, r);
}
