/* The New Nurse - front-end app (manual nurse acceptance, 15-day criminal record grace,
 * admin document previews, and governorate/zone proximity ranking)
 */
'use strict';

if (window.top !== window.self) {
  document.documentElement.style.display = 'none';
  try { window.top.location = window.self.location; } catch (error) { /* blocked */ }
}

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_PATTERN = /^\+?\d{8,15}$/;
const USERNAME_PATTERN = /^[a-z][a-z0-9._-]{3,31}$/i;
const ID_PATTERN = /^[a-z0-9]{4,24}$/;
const CRIM_GRACE_DAYS = 15;
const CRIM_GRACE_MS = CRIM_GRACE_DAYS * 86400000;

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function cleanText(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanPhone(text) { return String(text).replace(/[\s-]/g, ''); }
function pick(value, allowed, fallback) { return allowed.includes(value) ? value : fallback; }
function todayISO() { return new Date().toISOString().slice(0, 10); }
function ageFromDate(iso) {
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / 31557600000));
}
function isRealDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(value).getTime());
}
function isBirthDate(value, minAge) {
  if (!isRealDate(value) || value > todayISO()) return false;
  const age = ageFromDate(value);
  return age >= (minAge || 0) && age <= 120;
}
function isVisitDate(value) {
  if (!isRealDate(value) || value < todayISO()) return false;
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() + 1);
  return value <= limit.toISOString().slice(0, 10);
}
function radioValue(name) {
  const checked = document.querySelector('input[name="' + name + '"]:checked');
  return checked ? checked.value : '';
}
function readStore(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch (error) { return null; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* full or blocked */ }
}

const SOUNDS = {
  logout: { wave: 'sine',     notes: [[523, 0, .12], [392, .12, .2]] },
  submit: { wave: 'sine',     notes: [[440, 0, .08], [660, .09, .08], [880, .18, .16]] },
  accept: { wave: 'triangle', notes: [[523, 0, .1], [659, .1, .1], [784, .2, .1], [1047, .3, .24]] },
  cancel: { wave: 'sawtooth', notes: [[330, 0, .14], [220, .14, .26]] }
};
let audioContext = null;
function soundEnabled() { return readStore('tnn-sound') !== false; }
function playSound(name) {
  if (!soundEnabled() || !SOUNDS[name]) return;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    audioContext = audioContext || new Context();
    if (audioContext.state === 'suspended') audioContext.resume();
    const now = audioContext.currentTime;
    SOUNDS[name].notes.forEach(([frequency, start, length]) => {
      const oscillator = audioContext.createOscillator();
      const volume = audioContext.createGain();
      oscillator.type = SOUNDS[name].wave;
      oscillator.frequency.value = frequency;
      volume.gain.setValueAtTime(0.0001, now + start);
      volume.gain.exponentialRampToValueAtTime(0.16, now + start + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.0001, now + start + length);
      oscillator.connect(volume);
      volume.connect(audioContext.destination);
      oscillator.start(now + start);
      oscillator.stop(now + start + length + 0.03);
    });
  } catch (error) { /* no audio */ }
}

function randomHex(bytes) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, b => b.toString(16).padStart(2, '0')).join('');
}
function newId() { return randomHex(6); }

const PBKDF2_ITERATIONS = 600000;
const DUMMY_SALT = new Uint8Array(16);
function toBase64(buffer) { return btoa(String.fromCharCode(...new Uint8Array(buffer))); }
function fromBase64(text) { return Uint8Array.from(atob(text), ch => ch.charCodeAt(0)); }
async function derivePasswordHash(password, salt, iterations) {
  if (!(window.crypto && window.crypto.subtle)) throw new Error('Web Crypto is not available');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return toBase64(bits);
}
async function makePassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: toBase64(salt), hash: await derivePasswordHash(password, salt, PBKDF2_ITERATIONS), iter: PBKDF2_ITERATIONS };
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function checkPassword(password, stored) {
  if (!stored || password.length > 128) {
    await derivePasswordHash(password.slice(0, 128), DUMMY_SALT, PBKDF2_ITERATIONS);
    return false;
  }
  let salt;
  try { salt = fromBase64(stored.salt); } catch (error) { return false; }
  const hash = await derivePasswordHash(password, salt, stored.iter);
  return sameText(hash, stored.hash);
}

const LOCK_KEY = 'tnn-locks';
const MAX_FAILURES = 5;
function lockRemaining(key) {
  const locks = readStore(LOCK_KEY) || {};
  const entry = locks['k:' + key];
  return entry && entry.until > Date.now() ? entry.until - Date.now() : 0;
}
function recordFailure(key) {
  const locks = readStore(LOCK_KEY) || {};
  const entry = locks['k:' + key] || { failures: 0, until: 0 };
  entry.failures += 1;
  if (entry.failures >= MAX_FAILURES) {
    entry.until = Date.now() + Math.min(15 * 60000, 30000 * 2 ** (entry.failures - MAX_FAILURES));
  }
  locks['k:' + key] = entry;
  writeStore(LOCK_KEY, locks);
}
function clearFailures(key) {
  const locks = readStore(LOCK_KEY) || {};
  delete locks['k:' + key];
  writeStore(LOCK_KEY, locks);
}
function lockMessage(milliseconds) { return t('e_locked').replace('{s}', Math.ceil(milliseconds / 1000)); }

async function verifyLogin(key, password, stored, errorEl, errorKey, extraOk) {
  const wait = lockRemaining(key);
  if (wait > 0) { errorEl.textContent = lockMessage(wait); return false; }
  let ok;
  try { ok = await checkPassword(password, stored); }
  catch (error) { errorEl.textContent = t('e_crypto'); return false; }
  if (!ok || extraOk === false) {
    recordFailure(key);
    errorEl.textContent = t(errorKey || 'e_badCreds');
    return false;
  }
  clearFailures(key);
  errorEl.textContent = '';
  return true;
}

async function runOnce(form, task) {
  const buttons = Array.from(form.querySelectorAll('button:not([type="button"])'));
  buttons.forEach(button => { button.disabled = true; });
  try { await task(); }
  catch (error) { console.error(error); }
  finally { buttons.forEach(button => { button.disabled = false; }); }
}

const DB_KEY = 'thenewnurse-db-v2';
try { localStorage.removeItem('thenewnurse-db'); } catch (error) { /* ignore */ }

const BOOTSTRAP_ADMIN = { username: 'mohamed', password: '26102002' };

const PRICES = { n_cannula: 150, n_iv: 200, n_urine: 180, n_other: 250 };
const URGENT_FEE = 100;

const URGENCIES = ['urgent', 'h24'];
const PAY_METHODS = ['cash', 'card', 'wallet'];
const PAY_STATUSES = ['unpaid', 'paid', 'refunded'];
const VISIT_TYPES = ['v_home', 'v_post', 'v_chronic', 'v_elder', 'n_other'];
const REQUEST_STATUSES = ['review', 'open', 'assigned', 'done', 'rejected', 'cancelled'];
const NURSE_STATUSES = ['pending', 'approved', 'rejected'];
const RELATIONS = ['self', 'parent', 'child', 'spouse', 'other'];
const GENDERS = ['male', 'female'];
const AVAILABILITY = ['av_6h', 'av_24h', 'av_general'];
const FILE_KEYS = ['idFront', 'idBack', 'license', 'crim'];
const NOTIFICATION_TYPES = [
  'nt_accepted', 'nt_newRequest', 'nt_cancelled', 'nt_newNurse', 'nt_status',
  'nt_reqApproved', 'nt_reqRejected', 'nt_done', 'nt_nurseApproved', 'nt_nurseRejected'
];
const PATIENT_NOTIFICATIONS = ['nt_newRequest', 'nt_cancelled'];

function cleanId(value) { return typeof value === 'string' && ID_PATTERN.test(value) ? value : ''; }
function cleanDate(value) { return isRealDate(String(value)) ? String(value) : ''; }
function cleanNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
function cleanPoint(point) {
  if (!point || typeof point !== 'object') return null;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  const accuracy = Number(point.accuracy);
  return { lat, lng, accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : 0 };
}
function cleanPass(pass) {
  const base64 = /^[A-Za-z0-9+/=]{8,64}$/;
  if (!pass || !base64.test(String(pass.salt)) || !base64.test(String(pass.hash))) return null;
  return { salt: pass.salt, hash: pass.hash, iter: Math.min(5000000, Math.max(100000, cleanNumber(pass.iter, PBKDF2_ITERATIONS))) };
}
function cleanPhoto(value) {
  return typeof value === 'string' && value.length < 150000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
}
function cleanDocPreview(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanText(raw.name, 100);
  const type = cleanText(raw.type, 40);
  const dataUrl = typeof raw.dataUrl === 'string' && raw.dataUrl.length < 900000 &&
    /^data:(image\/(jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(raw.dataUrl)
    ? raw.dataUrl : '';
  if (!name && !dataUrl) return null;
  return { name, type, dataUrl };
}
function cleanAdmin(a) {
  if (!a || typeof a !== 'object') return null;
  const id = cleanId(a.id);
  const pass = cleanPass(a.pass);
  const username = cleanText(a.username, 32);
  const phone = cleanPhone(cleanText(a.phone, 20));
  if (!id || !pass || !(USERNAME_PATTERN.test(username) || PHONE_PATTERN.test(username))) return null;
  return {
    id, name: cleanText(a.name, 80) || 'Administrator', role: a.role === 'admin' ? 'admin' : 'supervisor',
    phone: PHONE_PATTERN.test(phone) ? phone : '',
    dob: cleanDate(a.dob), username, pass,
    createdAt: cleanNumber(a.createdAt, 0)
  };
}
function cleanUser(u) {
  if (!u || typeof u !== 'object') return null;
  const id = cleanId(u.id);
  const phone = cleanPhone(cleanText(u.phone, 20));
  const pass = cleanPass(u.pass);
  const name = cleanText(u.name, 80);
  if (!id || !name || !pass || !PHONE_PATTERN.test(phone)) return null;
  const email = cleanText(u.email, 254).toLowerCase();
  return {
    id, name, phone, pass,
    first: cleanText(u.first, 80), last: cleanText(u.last, 80),
    email: EMAIL_PATTERN.test(email) ? email : '',
    age: Math.min(120, Math.max(0, Math.round(cleanNumber(u.age, u.dob ? ageFromDate(u.dob) : 0)))), gender: pick(u.gender, GENDERS, ''), rel: pick(u.rel, RELATIONS, ''),
    location: cleanPoint(u.location), photo: cleanPhoto(u.photo)
  };
}
function cleanNurse(n) {
  if (!n || typeof n !== 'object') return null;
  const id = cleanId(n.id);
  const phone = cleanPhone(cleanText(n.phone, 20));
  const pass = cleanPass(n.pass);
  const name = cleanText(n.name, 80);
  if (!id || !name || !pass || !PHONE_PATTERN.test(phone)) return null;
  const files = {};
  const docPreviews = {};
  FILE_KEYS.forEach(key => {
    files[key] = cleanText(n.files && n.files[key], 100);
    const preview = cleanDocPreview(n.docPreviews && n.docPreviews[key]);
    if (preview) docPreviews[key] = preview;
  });
  const location = cleanPoint(n.location);
  const zoneInfo = location && window.TNNGeo ? window.TNNGeo.zoneForPoint(location) : null;
  const crimSkipped = Boolean(n.crimSkipped && !files.crim);
  const crimSkippedAt = cleanNumber(n.crimSkippedAt, crimSkipped ? cleanNumber(n.createdAt, Date.now()) : 0);
  const crimDeadline = crimSkipped ? (crimSkippedAt + CRIM_GRACE_MS) : 0;
  const crimBlocked = Boolean(crimSkipped && !files.crim && crimDeadline && Date.now() > crimDeadline);
  return {
    id, name, phone, pass, files, docPreviews,
    login: cleanText(n.login, 254).toLowerCase(),
    crimDate: cleanDate(n.crimDate),
    crimSkipped,
    crimSkippedAt,
    crimDeadline,
    crimBlocked,
    createdAt: cleanNumber(n.createdAt, 0),
    status: pick(n.status, NURSE_STATUSES, 'pending'),
    paid: Math.max(0, cleanNumber(n.paid, 0)),
    availability: (Array.isArray(n.availability) ? n.availability : []).filter(v => AVAILABILITY.includes(v)),
    photo: cleanPhoto(n.photo),
    location,
    zoneId: zoneInfo ? zoneInfo.zone.id : cleanText(n.zoneId, 40),
    governorateId: zoneInfo ? zoneInfo.zone.governorateId : cleanText(n.governorateId, 40),
    locationUpdatedAt: cleanNumber(n.locationUpdatedAt, 0)
  };
}
function cleanPayment(payment) {
  const method = pick(payment.method, PAY_METHODS, 'cash');
  const clean = { method, status: pick(payment.status, PAY_STATUSES, 'unpaid') };
  const wallet = cleanPhone(cleanText(payment.walletPhone, 20));
  if (method === 'wallet' && PHONE_PATTERN.test(wallet)) clean.walletPhone = wallet;
  return clean;
}
function cleanRequest(r) {
  if (!r || typeof r !== 'object') return null;
  const id = cleanId(r.id);
  const userId = cleanId(r.userId);
  const patientName = cleanText(r.patientName, 80);
  const needs = (Array.isArray(r.needs) ? r.needs : []).filter((key, i, all) => Object.keys(PRICES).includes(key) && all.indexOf(key) === i);
  if (!id || !userId || !patientName || !needs.length) return null;
  const urgency = pick(r.urgency, URGENCIES, 'h24');
  const payment = r.payment && typeof r.payment === 'object' ? r.payment : {};
  const gps = cleanPoint(r.gps);
  const zoneInfo = gps && window.TNNGeo ? window.TNNGeo.zoneForPoint(gps) : null;
  return {
    id, userId, patientName, needs, urgency,
    age: Math.min(120, Math.max(0, Math.round(cleanNumber(r.age, 0)))),
    date: cleanDate(r.date), time: /^\d\d:\d\d$/.test(r.time) ? r.time : '', assignedAt: cleanNumber(r.assignedAt, 0),
    visitType: pick(r.visitType, VISIT_TYPES, 'v_home'),
    gps,
    addressNote: cleanText(r.addressNote, 200), otherNeed: cleanText(r.otherNeed, 200),
    price: priceOf(needs, urgency),
    payment: cleanPayment(payment),
    status: pick(r.status, REQUEST_STATUSES, 'review'),
    nurseId: cleanId(r.nurseId) || null,
    zoneId: zoneInfo ? zoneInfo.zone.id : cleanText(r.zoneId, 40),
    governorateId: zoneInfo ? zoneInfo.zone.governorateId : cleanText(r.governorateId, 40),
    createdAt: cleanNumber(r.createdAt, 0)
  };
}
function cleanNotification(n) {
  if (!n || typeof n !== 'object' || !n.audience) return null;
  const id = cleanId(n.id);
  const role = pick(n.audience.role, ['client', 'nurse', 'admin'], '');
  const type = pick(n.type, NOTIFICATION_TYPES, '');
  if (!id || !role || !type) return null;
  const audience = { role };
  if (cleanId(n.audience.id)) audience.id = cleanId(n.audience.id);
  const p = n.params && typeof n.params === 'object' ? n.params : {};
  const params = {};
  if (p.patient) params.patient = cleanText(p.patient, 80);
  if (p.nurse) params.nurse = cleanText(p.nurse, 80);
  if (URGENCIES.includes(p.urgency)) params.urgency = p.urgency;
  if (REQUEST_STATUSES.includes(p.status)) params.status = p.status;
  if (cleanId(p.requestId)) params.requestId = cleanId(p.requestId);
  if (p.zoneId) params.zoneId = cleanText(p.zoneId, 40);
  const readBy = (Array.isArray(n.readBy) ? n.readBy : []).map(key => cleanText(key, 40)).filter(Boolean).slice(0, 30);
  return { id, audience, type, params, createdAt: cleanNumber(n.createdAt, 0), readBy };
}

function normalizeDb(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const list = value => (Array.isArray(value) ? value : []);
  const out = {
    bank: cleanText(data.bank, 600),
    admins: list(data.admins).map(cleanAdmin).filter(Boolean),
    users: list(data.users).map(cleanUser).filter(Boolean),
    nurses: list(data.nurses).map(cleanNurse).filter(Boolean),
    requests: list(data.requests).map(cleanRequest).filter(Boolean),
    notifications: list(data.notifications).map(cleanNotification).filter(Boolean).slice(0, 200)
  };
  if (out.admins.length && !out.admins.some(a => a.role === 'admin')) [...out.admins].sort((a, b) => a.createdAt - b.createdAt)[0].role = 'admin';
  return out;
}

let db = normalizeDb(readStore(DB_KEY));

function saveDb() {
  writeStore(DB_KEY, db);
  if (window.TNNBackend && typeof window.TNNBackend.pushStateDebounced === 'function') {
    window.TNNBackend.pushStateDebounced(db);
  }
}
function loadLatest() {
  const latest = readStore(DB_KEY);
  if (latest) db = normalizeDb(latest);
}

async function ensureBootstrapAdmin() {
  loadLatest();
  if (db.admins.length) return;
  let pass;
  try { pass = await makePassword(BOOTSTRAP_ADMIN.password); } catch (error) { console.error(error); return; }
  loadLatest();
  if (db.admins.length) return;
  db.admins.push({ id: newId(), role: 'admin', name: 'Administrator', phone: '', dob: '', username: BOOTSTRAP_ADMIN.username, pass, createdAt: Date.now() });
  saveDb();
}

let language = pickLanguage(readStore('tnn-lang'));
let session = null;
let currentView = 'login';
let pendingLogin = '';
let nurseStep = 1;
let nurseFiles = {};
let nurseDocPreviews = {};
let nurseCrimSkipped = false;
let seenNotificationIds = null;
let lastUnreadCount = 0;
let idleTimer = null;
let resetRequest = null;

const infoPlace = { point: null, message: '', statusSel: '#infoLocStatus', mapSel: '#infoMap' };
const requestPlace = { point: null, message: '', statusSel: '#gpsStatus', mapSel: '#requestMap' };

function beginSession(newSession) {
  session = newSession;
  resetIdleTimer();
  seenNotificationIds = myNotifications().map(n => n.id);
  lastUnreadCount = unreadNotifications().length;
  askNotificationPermission();
  if (newSession.role === 'nurse') setTimeout(promptNurseLocation, 0);
}
function currentProfile() {
  if (!session) return null;
  if (session.role === 'client') return db.users.find(user => user.id === session.id) || null;
  if (session.role === 'nurse') return db.nurses.find(nurse => nurse.id === session.id) || null;
  return null;
}
function currentAdmin() {
  if (!session || session.role !== 'admin') return null;
  return db.admins.find(admin => admin.id === session.id) || null;
}
function requireRole(role) {
  if (session && session.role === role && (role !== 'admin' || currentAdmin())) return true;
  toast(t('e_denied'));
  return false;
}
function requestsOfClient(userId) {
  return db.requests.filter(request => request.userId === userId);
}

function pickLanguage(code) {
  return Object.prototype.hasOwnProperty.call(LANG_NAMES, code) ? code : 'ar';
}
function t(key) {
  const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
  if (TEXT[language] && has(TEXT[language], key) && TEXT[language][key]) return TEXT[language][key];
  if (has(TEXT.en, key)) return TEXT.en[key];
  return key;
}
function fillLanguageMenus() {
  const options = Object.keys(LANG_NAMES)
    .filter(code => TEXT[code] && Object.keys(TEXT[code]).length > 10)
    .map(code => '<option value="' + code + '">' + LANG_NAMES[code] + '</option>')
    .join('');
  $('#langSelect').innerHTML = options;
  $('#drawerLang').innerHTML = options;
}
function setLanguage(code) {
  language = pickLanguage(code);
  writeStore('tnn-lang', language);
  applyLanguage();
}
function applyLanguage() {
  document.documentElement.lang = language;
  document.documentElement.dir = RTL_LANGUAGES.includes(language) ? 'rtl' : 'ltr';
  document.title = t('brand');
  $('#langSelect').value = language;
  $('#drawerLang').value = language;

  $$('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
  $$('.drop').forEach(refreshDropLabel);

  updateLoginForm();
  refreshPasswordForms();
  showNurseStep();
  renderPlace(infoPlace);
  renderPlace(requestPlace);
  updatePriceBox();
  render();
}
function setTheme(mode) {
  mode = pick(mode, ['light', 'dark'], 'light');
  document.documentElement.dataset.theme = mode;
  writeStore('tnn-theme', mode);
  $('#darkToggle').checked = mode === 'dark';
}
function setDensity(mode) {
  mode = pick(mode, ['comfortable', 'compact'], 'comfortable');
  document.documentElement.dataset.density = mode;
  writeStore('tnn-density', mode);
  const radio = document.querySelector('input[name="density"][value="' + mode + '"]');
  if (radio) radio.checked = true;
}

const MENU_VIEWS = ['request', 'orders', 'inbox', 'bank'];

function isOwner() { return currentAdmin()?.role === 'admin'; }
// 20% of accepted and completed cases; suspended when a case's commission is unpaid 24h after acceptance.
function commission(nurse) {
  let total = 0, suspended = false;
  db.requests.filter(r => r.nurseId === nurse.id && (r.status === 'assigned' || r.status === 'done'))
    .sort((a, b) => a.assignedAt - b.assignedAt).forEach(r => {
      total += r.price.total * 0.2;
      if (total > nurse.paid && r.assignedAt && Date.now() - r.assignedAt > 86400000) suspended = true;
    });
  return { balance: Math.max(0, total - nurse.paid), suspended };
}
function isSuspended() { return session?.role === 'nurse' && Boolean(currentProfile()) && commission(currentProfile()).suspended; }
function renderBank() {
  const nurse = session?.role === 'nurse' ? currentProfile() : null;
  $('#bankText').textContent = db.bank || t('bankEmpty');
  $('#bankDue').textContent = nurse ? t('commission') + ': ' + formatEgp(commission(nurse).balance) + (isSuspended() ? ' — ' + t('suspended') : '') : '';
  $('#bankForm').hidden = !isOwner();
  if (isOwner()) $('#bankForm').elements.bank.value = db.bank;
  $('#bankBack').dataset.go = session?.role === 'admin' ? 'admin' : 'inbox';
}
$('#goBank').addEventListener('click', () => go('bank'));
$('#bankForm').addEventListener('submit', event => {
  event.preventDefault();
  loadLatest();
  if (!isOwner()) return;
  db.bank = cleanText(event.target.elements.bank.value, 600);
  saveDb(); renderBank(); toast(t('saved'));
});
setInterval(() => {
  if (session?.role !== 'nurse') return;
  loadLatest();
  if (isSuspended() && currentView !== 'bank') go('bank'); else render();
  const nurse = currentProfile();
  if (nurse) capturePosition(point => saveNurseLocation(nurse, point), () => {});
}, 60000);

function go(viewName) {
  if (isSuspended()) viewName = 'bank';
  closeDrawer();
  toggleNotifPanel(false);
  $$('.view').forEach(view => view.classList.remove('active'));
  const target = $('#view-' + viewName);
  void target.offsetWidth;
  target.classList.add('active');
  currentView = viewName;
  window.scrollTo(0, 0);
  render();
}
function render() {
  if (currentView === 'bank') renderBank();
  if (currentView === 'orders') renderOrders();
  if (currentView === 'inbox') renderInbox();
  if (currentView === 'admin') renderAdmin();
  if (currentView === 'adminaccount') renderAdminAccount();
  renderChrome();
}
function toast(message) {
  const box = $('#toast');
  box.textContent = message;
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), 3200);
}
function renderChrome() {
  const profile = currentProfile();
  const menuVisible = Boolean(profile) && MENU_VIEWS.includes(currentView);
  $('#menuBtn').hidden = !menuVisible;
  $('#logoutBtn').hidden = !(session && session.role === 'admin');
  document.body.classList.toggle('signed-in', Boolean(session));
  document.body.classList.toggle('has-menu', menuVisible);
  renderNotifications();
  if (!profile) return;

  const role = session.role;
  $('#profileName').textContent = profile.name;
  $('#profileLogin').textContent = session.login || '';
  const avatar = $('#avatar');
  avatar.style.backgroundImage = profile.photo ? 'url("' + profile.photo + '")' : '';
  $('#avatarText').textContent = profile.photo ? '' : profile.name.trim().slice(0, 1).toUpperCase();
  $$('[data-for]').forEach(el => { el.hidden = el.dataset.for !== role; });
  $('#darkToggle').checked = document.documentElement.dataset.theme === 'dark';
  $('#drawerLang').value = language;
  renderDrawerRequests();
}

function updateLoginForm() {
  const method = radioValue('method');
  const role = radioValue('role');
  $('#identLabel').textContent = t(method === 'phone' ? 'phoneL' : 'emailL');
  $('#identInput').type = method === 'phone' ? 'tel' : 'email';
  $('#goSignup').hidden = false;
}

$('#loginForm').addEventListener('change', event => {
  if (event.target.name !== 'role' && event.target.name !== 'method') return;
  $('#identInput').value = '';
  updateLoginForm();
  if (radioValue('role') === 'client' && radioValue('method') === 'email') {
    document.querySelector('input[name="method"][value="phone"]').checked = true;
    updateLoginForm();
    openEmailPage('register');
  }
});

$('#loginForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const f = event.target.elements;
    const error = $('#loginError');
    const typed = cleanText(f.ident.value, 254);
    const password = f.password.value;
    f.password.value = '';
    const method = radioValue('method');
    const role = radioValue('role');
    const valid = method === 'phone' ? PHONE_PATTERN.test(cleanPhone(typed)) : EMAIL_PATTERN.test(typed);
    error.textContent = valid ? '' : t('e_id');
    if (!valid) return;

    pendingLogin = typed;
    const key = method === 'phone' ? cleanPhone(typed) : typed.toLowerCase();

    if (role === 'nurse') {
      const nurse = db.nurses.find(n => n.phone === key || n.login === key);
      if (!nurse) { startNurseRegistration(method === 'phone' ? typed : ''); return; }
      if (!(await verifyLogin('nurse:' + key, password, nurse.pass, error))) return;
      beginSession({ role: 'nurse', id: nurse.id, login: typed });
      go('inbox');
      return;
    }

    const user = db.users.find(u => u.phone === key);
    if (!user) {
      $('#infoForm').reset();
      resetPlace(infoPlace);
      $('#infoForm').elements.phone.value = typed;
      refreshPasswordForms();
      go('info');
      return;
    }
    if (!(await verifyLogin('client:' + key, password, user.pass, error))) return;
    signInClient(user, typed);
  });
});

$('#goSignup').addEventListener('click', () => {
  if (radioValue('role') === 'nurse') { pendingLogin = ''; startNurseRegistration(''); return; }
  $('#signupForm').reset();
  $('#signupError').textContent = '';
  go('signup');
});
function signInClient(user, loginText) {
  beginSession({ role: 'client', id: user.id, login: loginText });
  openRequestForm();
  go('request');
}
function finishRegistration(user, loginText) {
  loadLatest();
  db.users.push(user);
  saveDb();
  beginSession({ role: 'client', id: user.id, login: loginText });
  askLocation(user, () => { openRequestForm(); go('request'); });
}

$('#signupForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const form = event.target;
    const f = form.elements;
    const error = $('#signupError');
    const name = cleanText(f.fullName.value, 80);
    const phone = cleanPhone(f.phone.value);
    const email = cleanText(f.email.value, 254).toLowerCase();
    if (!name || !phone || !f.age.value || !f.gender.value) { error.textContent = t('e_req'); return; }
    if (name.length < 2) { error.textContent = t('e_name'); return; }
    if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
    if (email && !EMAIL_PATTERN.test(email)) { error.textContent = t('e_email'); return; }
    if (!(Number(f.age.value) >= 0 && Number(f.age.value) <= 120) || !GENDERS.includes(f.gender.value)) { error.textContent = t('e_date'); return; }
    if (db.users.some(u => u.phone === phone)) { error.textContent = t('e_dupPhone'); return; }
    if (email && db.users.some(u => u.email === email)) { error.textContent = t('e_dupEmail'); return; }
    if (!checkNewPassword(form, error)) return;
    let pass;
    try { pass = await makePassword(f.password.value); } catch (e) { error.textContent = t('e_crypto'); return; }
    error.textContent = '';
    const account = { id: newId(), name, phone, email, age: Number(f.age.value), gender: f.gender.value, pass };
    form.reset();
    refreshPasswordForms();
    finishRegistration(account, phone);
  });
});

$('#infoLocBtn').addEventListener('click', () => capturePlace(infoPlace));
$('#infoForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const form = event.target;
    const f = form.elements;
    const error = $('#infoError');
    const first = cleanText(f.first.value, 80);
    const last = cleanText(f.last.value, 80);
    const phone = cleanPhone(f.phone.value);
    if (!first || !last || !phone) { error.textContent = t('e_req'); return; }
    if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
    if (!infoPlace.point) { error.textContent = t('e_loc'); return; }
    if (db.users.some(u => u.phone === phone)) { error.textContent = t('e_dupPhone'); return; }
    if (!checkNewPassword(form, error)) return;
    let pass;
    try { pass = await makePassword(f.password.value); } catch (e) { error.textContent = t('e_crypto'); return; }
    error.textContent = '';
    const account = {
      id: newId(), name: first + ' ' + last, first, last, phone, pass,
      rel: pick(f.rel.value, RELATIONS, 'other'), location: infoPlace.point
    };
    form.reset();
    refreshPasswordForms();
    finishRegistration(account, pendingLogin || phone);
  });
});

function openEmailPage(mode) {
  $('#emailForm').reset();
  $('#emailLoginForm').reset();
  $$('#view-emailreg .err').forEach(el => { el.textContent = ''; });
  document.querySelector('input[name="emailMode"][value="' + mode + '"]').checked = true;
  showEmailMode(mode);
  refreshPasswordForms();
  go('emailreg');
}
function showEmailMode(mode) {
  $('#emailForm').hidden = mode !== 'register';
  $('#emailLoginForm').hidden = mode !== 'login';
}
$$('input[name="emailMode"]').forEach(radio => radio.addEventListener('change', () => showEmailMode(radioValue('emailMode'))));

const COMMON_PASSWORDS = ['password', 'password1', '12345678', '123456789', 'qwerty123', '11111111', 'iloveyou', 'admin123'];
function passwordScore(password) {
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  return score;
}
function strengthLevel(password) {
  if (!password) return 0;
  if (COMMON_PASSWORDS.includes(password.toLowerCase())) return 1;
  const score = passwordScore(password);
  return score <= 1 ? 1 : Math.min(score, 4);
}
function updatePasswordFeedback(form) {
  const f = form.elements;
  const level = strengthLevel(f.password.value);
  form.querySelector('.meter').className = level ? 'meter l' + level : 'meter';
  form.querySelector('.pw-label').textContent = level ? t('pw_' + level) : '—';
  const message = form.querySelector('.pw-match');
  if (!f.confirm.value) { message.textContent = ''; message.className = 'pw-match'; }
  else if (f.password.value === f.confirm.value) { message.textContent = '✓ ' + t('pwMatch'); message.className = 'pw-match good'; }
  else { message.textContent = '✗ ' + t('pwNoMatch'); message.className = 'pw-match bad'; }
}
const PASSWORD_FORMS = $$('[data-password-form]');
PASSWORD_FORMS.forEach(form => form.addEventListener('input', () => updatePasswordFeedback(form)));
function refreshPasswordForms() { PASSWORD_FORMS.forEach(updatePasswordFeedback); }
function checkNewPassword(form, error) {
  const f = form.elements;
  const password = f.password.value;
  if (password.length < 8 || password.length > 128 || strengthLevel(password) < 2) { error.textContent = t('e_pw'); return false; }
  if (password !== f.confirm.value) { error.textContent = t('e_match'); return false; }
  return true;
}

$('#emailForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const form = event.target;
    const f = form.elements;
    const error = $('#emailError');
    const email = cleanText(f.email.value, 254).toLowerCase();
    const name = cleanText(f.fullName.value, 80);
    const phone = cleanPhone(f.phone.value);
    if (!email || !name || !phone || !f.password.value) { error.textContent = t('e_req'); return; }
    if (name.length < 2) { error.textContent = t('e_name'); return; }
    if (!EMAIL_PATTERN.test(email)) { error.textContent = t('e_email'); return; }
    if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
    if (db.users.some(u => u.email === email)) { error.textContent = t('e_dupEmail'); return; }
    if (db.users.some(u => u.phone === phone)) { error.textContent = t('e_dupPhone'); return; }
    if (!checkNewPassword(form, error)) return;
    let pass;
    try { pass = await makePassword(f.password.value); } catch (e) { error.textContent = t('e_crypto'); return; }
    error.textContent = '';
    const account = { id: newId(), name, phone, email, pass };
    form.reset();
    refreshPasswordForms();
    finishRegistration(account, email);
  });
});
$('#emailLoginForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const f = event.target.elements;
    const email = cleanText(f.email.value, 254).toLowerCase();
    const password = f.password.value;
    f.password.value = '';
    const user = db.users.find(u => u.email === email);
    if (!(await verifyLogin('client:' + email, password, user && user.pass, $('#emailLoginError')))) return;
    signInClient(user, email);
  });
});

function findAdmin(identifier) {
  const lower = identifier.toLowerCase();
  const phone = cleanPhone(identifier);
  return db.admins.find(a => a.username.toLowerCase() === lower)
    || db.admins.find(a => a.phone && a.phone === phone)
    || null;
}
$('#goAdmin').addEventListener('click', () => { $('#adminForm').reset(); $('#adminError').textContent = ''; go('adminlogin'); });
$('#adminForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const f = event.target.elements;
    const typed = cleanText(f.username.value, 64);
    const password = f.password.value;
    f.password.value = '';
    const admin = findAdmin(typed);
    const key = 'admin:' + typed.toLowerCase();
    if (!(await verifyLogin(key, password, admin && admin.pass, $('#adminError'), 'e_admin', Boolean(admin)))) return;
    event.target.reset();
    beginSession({ role: 'admin', id: admin.id, login: admin.username });
    go('admin');
  });
});

const SHOW_CODE_ON_SCREEN = false;
const RESET_CODE_TTL_MS = 10 * 60 * 1000;
const RESET_RESEND_MS = 60 * 1000;
const RESET_MAX_TRIES = 5;

function maskPhone(phone) { return phone.slice(0, 3) + '•'.repeat(Math.max(0, phone.length - 5)) + phone.slice(-2); }
function openForgotPage(mode) {
  const adminMode = mode === 'admin';
  $('#view-forgot').dataset.mode = adminMode ? 'admin' : 'user';
  $('#resetRoleRow').hidden = adminMode;
  $('#resetUsernameRow').hidden = !adminMode;
  $('#forgotTitleUser').hidden = adminMode;
  $('#forgotTitleAdmin').hidden = !adminMode;
  $('#forgotIntroUser').hidden = adminMode;
  $('#forgotIntroAdmin').hidden = !adminMode;
  $('#forgotBackUser').hidden = adminMode;
  $('#forgotBackAdmin').hidden = !adminMode;
  resetRequest = null;
  $('#forgotPhoneForm').reset();
  $('#forgotCodeForm').reset();
  $$('#view-forgot .err').forEach(el => { el.textContent = ''; });
  $('#forgotPhoneForm').hidden = false;
  $('#forgotCodeForm').hidden = true;
  const typed = cleanPhone($('#identInput').value);
  if (!adminMode && PHONE_PATTERN.test(typed)) $('#forgotPhoneForm').elements.phone.value = typed;
  document.querySelector('input[name="resetRole"][value="' + (radioValue('role') === 'nurse' ? 'nurse' : 'client') + '"]').checked = true;
  refreshPasswordForms();
  go('forgot');
}
$('#goForgot').addEventListener('click', () => openForgotPage('user'));
$('#goAdminForgot').addEventListener('click', () => openForgotPage('admin'));
function findResetAccount(role, phone) {
  if (role === 'nurse') return db.nurses.find(n => n.phone === phone);
  if (role === 'admin') return db.admins.find(a => a.phone && a.phone === phone);
  return db.users.find(u => u.phone === phone);
}
function sendResetCode(role, phone) {
  const now = Date.now();
  if (resetRequest && resetRequest.phone === phone && now - resetRequest.sentAt < RESET_RESEND_MS) return false;
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  resetRequest = { role, phone, sentAt: now, expires: now + RESET_CODE_TTL_MS, tries: 0, code: String(random[0] % 1000000).padStart(6, '0') };
  return true;
}
function showCodeStep() {
  $('#forgotPhoneForm').hidden = true;
  $('#forgotCodeForm').hidden = false;
  $('#codeSentMsg').textContent = t('codeSent').replace('{phone}', maskPhone(resetRequest.phone));
  $('#demoCode').hidden = !SHOW_CODE_ON_SCREEN;
  $('#demoCodeValue').textContent = SHOW_CODE_ON_SCREEN ? resetRequest.code : '';
}
$('#forgotPhoneForm').addEventListener('submit', event => {
  event.preventDefault();
  const error = $('#forgotPhoneError');
  const phone = cleanPhone(event.target.elements.phone.value);
  if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
  const role = $('#view-forgot').dataset.mode === 'admin' ? 'admin' : (radioValue('resetRole') === 'nurse' ? 'nurse' : 'client');
  if (!sendResetCode(role, phone)) { error.textContent = t('e_wait'); return; }
  error.textContent = '';
  showCodeStep();
});
$('#resendCode').addEventListener('click', () => {
  if (!resetRequest) return;
  if (!sendResetCode(resetRequest.role, resetRequest.phone)) { $('#forgotCodeError').textContent = t('e_wait'); return; }
  $('#forgotCodeError').textContent = '';
  showCodeStep();
});
$('#forgotCodeForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    const form = event.target;
    const f = form.elements;
    const error = $('#forgotCodeError');
    const request = resetRequest;
    if (!request || Date.now() > request.expires) { resetRequest = null; error.textContent = t('e_codeInvalid'); return; }
    const lockKey = 'reset:' + request.role + ':' + request.phone;
    const wait = lockRemaining(lockKey);
    if (wait > 0) { error.textContent = lockMessage(wait); return; }
    request.tries += 1;
    if (!sameText(cleanText(f.code.value, 6), request.code)) {
      recordFailure(lockKey);
      if (request.tries >= RESET_MAX_TRIES) resetRequest = null;
      error.textContent = t('e_codeInvalid');
      return;
    }
    if (!checkNewPassword(form, error)) return;
    loadLatest();
    const account = findResetAccount(request.role, request.phone);
    if (!account) { resetRequest = null; error.textContent = t('e_codeInvalid'); return; }
    const newUsername = request.role === 'admin' ? cleanText(f.username.value, 32) : '';
    if (newUsername && !USERNAME_PATTERN.test(newUsername)) { error.textContent = t('e_username'); return; }
    if (newUsername && db.admins.some(a => a.id !== account.id && a.username.toLowerCase() === newUsername.toLowerCase())) { error.textContent = t('e_usernameTaken'); return; }
    let pass;
    try { pass = await makePassword(f.password.value); } catch (e) { error.textContent = t('e_crypto'); return; }
    loadLatest();
    const latest = findResetAccount(request.role, request.phone);
    if (!latest) { resetRequest = null; error.textContent = t('e_codeInvalid'); return; }
    const oldUsername = latest.username;
    latest.pass = pass;
    if (newUsername) latest.username = newUsername;
    saveDb();
    [lockKey, 'client:' + request.phone, 'nurse:' + request.phone, 'admin:' + request.phone,
      'admin:' + String(oldUsername || '').toLowerCase(), 'admin:' + String(latest.username || '').toLowerCase()].forEach(clearFailures);
    resetRequest = null;
    form.reset();
    refreshPasswordForms();
    toast(t('passwordReset'));
    go(request.role === 'admin' ? 'adminlogin' : 'login');
  });
});

function capturePosition(onSuccess, onFail) {
  if (!navigator.geolocation) { onFail(); return; }
  navigator.geolocation.getCurrentPosition(
    pos => onSuccess({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
    onFail,
    { enableHighAccuracy: true, timeout: 15000 }
  );
}
function mapEmbedUrl(point) {
  const lat = Number(point.lat), lng = Number(point.lng);
  const box = [lng - 0.0065, lat - 0.004, lng + 0.0065, lat + 0.004].map(n => n.toFixed(6)).join('%2C');
  return 'https://www.openstreetmap.org/export/embed.html?bbox=' + box + '&layer=mapnik&marker=' + lat.toFixed(6) + '%2C' + lng.toFixed(6);
}
function mapLinkUrl(point) {
  return 'https://www.openstreetmap.org/?mlat=' + Number(point.lat).toFixed(6) + '&mlon=' + Number(point.lng).toFixed(6) + '#map=17/' + Number(point.lat).toFixed(6) + '/' + Number(point.lng).toFixed(6);
}
function renderPlace(place) {
  const status = $(place.statusSel), map = $(place.mapSel);
  if (place.point) {
    const p = place.point;
    status.innerHTML = '<span class="ok-t">✓ ' + t('gpsOk') + '</span> <span dir="ltr">' + p.lat.toFixed(5) + ', ' + p.lng.toFixed(5) + ' (±' + Math.round(p.accuracy) + ' m)</span>';
    const url = mapEmbedUrl(p);
    if (map.dataset.url !== url) { map.src = url; map.dataset.url = url; }
    map.hidden = false;
  } else {
    status.textContent = place.message ? t(place.message) : '';
    map.hidden = true;
    map.removeAttribute('src');
    delete map.dataset.url;
  }
}
function resetPlace(place) { place.point = null; place.message = ''; renderPlace(place); }
function capturePlace(place) {
  place.message = 'gpsBusy';
  renderPlace(place);
  capturePosition(
    point => { place.point = point; place.message = ''; renderPlace(place); },
    () => { place.point = null; place.message = 'gpsErr'; renderPlace(place); }
  );
}
function askLocation(user, next) {
  if (user.location) { next(); return; }
  const dialog = $('#geoDialog');
  const finish = () => { dialog.close(); next(); };
  dialog.oncancel = event => { event.preventDefault(); finish(); };
  $('#geoSkip').onclick = finish;
  $('#geoAllow').onclick = () => {
    capturePosition(point => {
      const record = db.users.find(u => u.id === user.id);
      if (record) { record.location = point; saveDb(); }
      finish();
    }, finish);
  };
  dialog.showModal();
}

function saveNurseLocation(nurse, point) {
  loadLatest();
  const latest = db.nurses.find(n => n.id === nurse.id);
  if (!latest) return;
  const zoneInfo = window.TNNGeo ? window.TNNGeo.zoneForPoint(point) : null;
  latest.location = point;
  latest.zoneId = zoneInfo ? zoneInfo.zone.id : '';
  latest.governorateId = zoneInfo ? zoneInfo.zone.governorateId : '';
  latest.locationUpdatedAt = Date.now();
  saveDb();
  render();
}
function promptNurseLocation() {
  if (!session || session.role !== 'nurse') return;
  const nurse = currentProfile();
  if (!nurse) return;
  const dialog = $('#nurseGeoDialog');
  if (!dialog || dialog.open) return;
  const close = () => { if (dialog.open) dialog.close(); };
  $('#nurseGeoSkip').onclick = close;
  $('#nurseGeoAllow').onclick = () => {
    close();
    capturePosition(
      point => { saveNurseLocation(nurse, point); toast(t('gpsOk')); },
      () => toast(t('gpsErr'))
    );
  };
  dialog.showModal();
}

function openRequestForm() {
  const form = $('#requestForm');
  form.reset();
  resetPlace(requestPlace);
  form.elements.date.min = todayISO();
  form.elements.date.value = todayISO();
  $('#otherNeedText').hidden = true;
  $('#requestError').textContent = '';
  updatePriceBox();
}
$('#otherNeedBox').addEventListener('change', event => { $('#otherNeedText').hidden = !event.target.checked; });
$('#gpsButton').addEventListener('click', () => capturePlace(requestPlace));

$('#requestForm').addEventListener('submit', event => {
  event.preventDefault();
  if (!requireRole('client')) return;
  const f = event.target.elements;
  const error = $('#requestError');
  const needs = selectedNeeds();
  const patientName = cleanText(f.patientName.value, 80);
  const otherNeed = cleanText(f.otherNeed.value, 200);
  const urgency = radioValue('urgency');
  const method = radioValue('pay');
  const visitType = pick(f.visitType.value, VISIT_TYPES, 'v_home');

  if (!patientName || !f.age.value || !f.date.value) { error.textContent = t('e_req'); return; }
  if (patientName.length < 2) { error.textContent = t('e_name'); return; }
  if (!(Number(f.age.value) >= 0 && Number(f.age.value) <= 120) || !isVisitDate(f.date.value)) { error.textContent = t('e_date'); return; }
  if (!URGENCIES.includes(urgency) || !PAY_METHODS.includes(method) || !VISIT_TYPES.includes(visitType)) { error.textContent = t('e_req'); return; }
  if (!requestPlace.point) { error.textContent = t('e_gps'); return; }
  if (!needs.length || needs.some(key => !Object.keys(PRICES).includes(key)) || (needs.includes('n_other') && !otherNeed)) { error.textContent = t('e_need'); return; }

  const walletPhone = cleanPhone(f.walletPhone.value);
  if (method === 'wallet' && !PHONE_PATTERN.test(walletPhone)) { error.textContent = t('e_wallet'); return; }
  const payment = { method, status: 'unpaid' };
  if (method === 'wallet') payment.walletPhone = walletPhone;

  error.textContent = '';
  const request = {
    id: newId(), userId: session.id, patientName,
    age: Math.round(Number(f.age.value)), urgency, date: f.date.value, time: f.time.value, visitType,
    gps: requestPlace.point, addressNote: cleanText(f.addressNote.value, 200), needs, otherNeed,
    price: priceOf(needs, urgency), payment, status: 'review', nurseId: null, createdAt: Date.now()
  };
  if (method === 'cash') submitRequest(request);
  else askPayment(request);
});

function priceOf(needs, urgency) {
  const lines = needs.map(key => ({ key, amount: PRICES[key] }));
  if (needs.length && urgency === 'urgent') lines.push({ key: 'urgentFee', amount: URGENT_FEE });
  return { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
}
function formatEgp(amount) { return amount.toLocaleString(language === 'ar' ? 'ar-EG' : 'en-US') + ' ' + t('egp'); }
function selectedNeeds() { return $$('#requestForm input[name="need"]:checked').map(box => box.value); }
function updatePriceBox() {
  const price = priceOf(selectedNeeds(), radioValue('urgency'));
  $('#priceBox').hidden = price.lines.length === 0;
  $('#priceLines').innerHTML = price.lines.map(line => '<li><span>' + t(line.key) + '</span><span>' + formatEgp(line.amount) + '</span></li>').join('');
  $('#priceTotal').textContent = formatEgp(price.total);
  $('#payHint').textContent = t(radioValue('pay') === 'cash' ? 'payHintCash' : 'payHintOnline');
  $('#walletRow').hidden = radioValue('pay') !== 'wallet';
}
$('#requestForm').addEventListener('change', event => {
  if (['need', 'urgency', 'pay'].includes(event.target.name)) updatePriceBox();
});
function methodLabel(method) { return t({ cash: 'payCashDue', card: 'payCardShort', wallet: 'payWalletShort' }[method]); }
function paymentLabel(request) {
  const { method, status } = request.payment;
  if (status === 'refunded') return t('payRefunded');
  if (method === 'cash') return t(status === 'paid' ? 'payCashPaid' : 'payCashDue');
  return t('payPaid');
}
function askPayment(request) {
  const dialog = $('#payDialog');
  $('#payAmount').textContent = formatEgp(request.price.total);
  $('#payMethodLabel').textContent = methodLabel(request.payment.method) + (request.payment.walletPhone ? ' · ' + maskPhone(request.payment.walletPhone) : '');
  $('#payCancel').onclick = () => dialog.close();
  $('#payConfirm').onclick = () => {
    request.payment.status = 'paid';
    dialog.close();
    toast(t('payOk'));
    submitRequest(request);
  };
  dialog.showModal();
}

// NO auto-assignment: request stays open after approval so the nurse accepts manually.
function submitRequest(request) {
  loadLatest();
  if (window.TNNGeo) window.TNNGeo.classifyRequestLocation(request);
  db.requests.unshift(request);
  pushNotification({ role: 'nurse' }, 'nt_newRequest', { patient: request.patientName, urgency: request.urgency, zoneId: request.zoneId, requestId: request.id });
  notifyAdminOfStatus(request);
  saveDb();
  playSound('submit');
  toast(t('sent'));
  go('orders');
  showOrderDetails(request, true);
}

function localizedZoneName(zoneId) {
  if (!zoneId || !window.TNNGeo) return '—';
  const z = window.TNNGeo.zoneById(zoneId);
  if (!z) return '—';
  const g = window.TNNGeo.governorateById(z.governorateId);
  const zName = language === 'ar' ? z.name_ar : z.name_en;
  const gName = g ? (language === 'ar' ? g.name_ar : g.name_en) : '';
  return gName ? gName + ' – ' + zName : zName;
}

function orderRows(request) {
  const user = db.users.find(u => u.id === request.userId);
  const where = [request.addressNote, request.gps ? Number(request.gps.lat).toFixed(5) + ', ' + Number(request.gps.lng).toFixed(5) : ''].filter(Boolean).join(' – ');
  const payment = methodLabel(request.payment.method) + ' · ' + paymentLabel(request) + (request.payment.walletPhone ? ' (' + maskPhone(request.payment.walletPhone) + ')' : '');
  return [
    ['orderRef', '#' + request.id.slice(0, 6).toUpperCase()],
    ['colPatient', request.patientName + ' (' + request.age + ')'],
    ['visitDate', request.date + ' ' + request.time + ' · ' + t(request.urgency)],
    ['visitNature', t(request.visitType)],
    ['colNeeds', needsText(request)],
    ['zoneLabel', localizedZoneName(request.zoneId)],
    ['addressLabel', where || '—', request.gps ? mapLinkUrl(request.gps) : ''],
    ['dCost', formatEgp(request.price.total)],
    ['dPayment', payment],
    ['colStatus', t('s_' + request.status)],
    ['dClient', user ? user.name : '—']
  ];
}
function orderText(request) {
  return [t('brand'), t('orderDetailsTitle')].concat(orderRows(request).map(row => t(row[0]) + ': ' + row[1] + (row[2] ? ' ' + row[2] : ''))).join('\n');
}
let shownOrder = null;
function showOrderDetails(request, justSent) {
  if (!requireRole('client') || request.userId !== session.id) return;
  shownOrder = request;
  $('#orderIntro').hidden = !justSent;

  const ranked = (request.gps && window.TNNGeo)
    ? window.TNNGeo.rankNursesForPoint(db, request.gps, { zoneId: request.zoneId, governorateId: request.governorateId }).slice(0, 4)
    : [];
  const rankedHtml = ranked.length
    ? '<div class="ranked-box"><b>' + escapeHtml(t('nearbyNursesTitle')) + '</b><ul>' +
      ranked.map(item => {
        const tag = item.sameZone ? t('sameZoneBadge') : (item.sameGov ? t('sameGovBadge') : '');
        return '<li><span>' + escapeHtml(item.nurse.name) + (tag ? ' <small class="badge">' + escapeHtml(tag) + '</small>' : '') + '</span><span>' + escapeHtml(t('distanceKm').replace('{km}', item.distanceKm.toFixed(1))) + '</span></li>';
      }).join('') + '</ul></div>'
    : '';

  $('#orderBody').innerHTML = detailList(orderRows(request).slice(0, -1).map(row => [
    row[0],
    escapeHtml(row[1]) + (row[2] ? ' <a href="' + row[2] + '" target="_blank" rel="noopener noreferrer">📍 ' + t('map') + '</a>' : '')
  ])) + rankedHtml;

  const user = currentProfile();
  const sms = $('#orderSms');
  if (user && user.phone) sms.href = 'sms:' + user.phone + '?body=' + encodeURIComponent(orderText(request));
  else sms.removeAttribute('href');
  sms.hidden = !(user && user.phone);
  $('#orderShare').hidden = !navigator.share;
  $('#orderDialog').showModal();
}
$('#orderActions').addEventListener('click', event => {
  const action = event.target.dataset.orderAction;
  if (!action || !shownOrder) return;
  if (action === 'close') $('#orderDialog').close();
  if (action === 'copy' && navigator.clipboard) navigator.clipboard.writeText(orderText(shownOrder)).then(() => toast(t('copiedMsg')), () => {});
  if (action === 'share' && navigator.share) navigator.share({ title: t('brand'), text: orderText(shownOrder) }).catch(() => {});
});

function needsText(request) { return request.needs.map(key => (key === 'n_other' ? request.otherNeed : t(key))).join(', '); }
function nurseName(id) { const nurse = db.nurses.find(n => n.id === id); return nurse ? nurse.name : '—'; }
function mapLink(request) {
  if (!request.gps) return '';
  const note = request.addressNote ? ' · ' + escapeHtml(request.addressNote) : '';
  return '<p><a href="' + mapLinkUrl(request.gps) + '" target="_blank" rel="noopener noreferrer">📍 ' + t('map') + '</a>' + note + '</p>';
}
function timeline(request) {
  const approved = request.status !== 'review';
  const accepted = request.status === 'assigned' || request.status === 'done';
  const done = request.status === 'done';
  return '<ol class="tl"><li class="on">' + t('st_sent') + '</li><li class="' + (approved ? 'on' : '') + '">' + t('st_appr') + '</li><li class="' + (accepted ? 'on' : '') + '">' + t('st_acc') + '</li><li class="' + (done ? 'on' : '') + '">' + t('st_done') + '</li></ol>';
}
const CANCELLABLE = ['review', 'open', 'assigned'];
function orderCard(request) {
  const ended = request.status === 'cancelled' || request.status === 'rejected';
  let statusLine = '';
  if (request.status === 'review') statusLine = t('s_review');
  if (request.status === 'open') statusLine = t('waiting');
  if (request.status === 'assigned' || request.status === 'done') statusLine = t('acceptedBy') + ' ' + escapeHtml(nurseName(request.nurseId));

  return '<article class="item ' + request.urgency + (ended ? ' cancelled' : '') + '">' +
    (request.status === 'open' ? '<div class="radar"><i></i><i></i></div>' : '') +
    '<h4>' + escapeHtml(request.patientName) + ' <small>(' + escapeHtml(request.age) + ')</small></h4>' +
    '<p>' + t(request.visitType) + ' · ' + escapeHtml(needsText(request)) + '</p>' +
    '<p>' + t(request.urgency) + ' · ' + escapeHtml(request.date + ' ' + request.time) + ' · ' + escapeHtml(localizedZoneName(request.zoneId)) + '</p>' +
    '<p>💰 ' + formatEgp(request.price.total) + ' · ' + paymentLabel(request) + '</p>' +
    (ended ? '<span class="badge ' + escapeHtml(request.status) + '">' + t('s_' + request.status) + '</span>' : timeline(request)) +
    (statusLine ? '<p><b>' + statusLine + '</b></p>' : '') +
    '<button class="ghost" data-order="' + escapeHtml(request.id) + '">' + t('viewOrder') + '</button> ' +
    (CANCELLABLE.includes(request.status) ? '<button class="ghost danger" data-cancel="' + escapeHtml(request.id) + '">' + t('cancelReq') + '</button>' : '') +
    '</article>';
}
function renderOrders() {
  if (!session || session.role !== 'client') return;
  const mine = requestsOfClient(session.id);
  $('#orderList').innerHTML = mine.map(orderCard).join('') || '<p class="hint">' + t('none') + '</p>';
}
$('#orderList').addEventListener('click', event => {
  const open = event.target.closest('[data-order]');
  if (open && session && session.role === 'client') {
    const own = requestsOfClient(session.id).find(r => r.id === open.dataset.order);
    if (own) showOrderDetails(own, false);
    return;
  }
  const button = event.target.closest('[data-cancel]');
  if (!button || !requireRole('client') || !confirm(t('confirmCancel'))) return;
  loadLatest();
  const request = requestsOfClient(session.id).find(r => r.id === button.dataset.cancel);
  if (!request || !CANCELLABLE.includes(request.status)) { render(); return; }
  const before = request.status;
  request.status = 'cancelled';
  if (request.payment.status === 'paid') request.payment.status = 'refunded';
  const info = { patient: request.patientName };
  if (before === 'assigned') pushNotification({ role: 'nurse', id: request.nurseId }, 'nt_cancelled', info);
  if (before === 'open') pushNotification({ role: 'nurse' }, 'nt_cancelled', { patient: request.patientName, zoneId: request.zoneId });
  notifyAdminOfStatus(request);
  saveDb();
  playSound('cancel');
  toast(t('cancelledToast'));
  render();
});
$('#newRequestBtn').addEventListener('click', () => { openRequestForm(); go('request'); });

/* ============================== nurse registration + 15-day crim grace ============================== */
const NURSE_LAST_STEP = 4;
function startNurseRegistration(phone) {
  nurseStep = 1;
  nurseFiles = {};
  nurseDocPreviews = {};
  nurseCrimSkipped = false;
  $('#nurseForm').reset();
  $('#nurseForm').elements.phone.value = phone;
  $('#nurseError').textContent = '';
  $('#crimSkipNotice').hidden = true;
  $$('.drop').forEach(refreshDropLabel);
  showNurseStep();
  go('nreg');
}
function showNurseStep() {
  $$('#nurseSteps li').forEach((li, index) => li.classList.toggle('on', index < nurseStep));
  $$('.step').forEach(step => { step.hidden = Number(step.dataset.step) !== nurseStep; });
  $('#nurseNext').textContent = t(nurseStep === NURSE_LAST_STEP ? 'finish' : 'next');
  $('#nurseBack').style.visibility = nurseStep === 1 ? 'hidden' : 'visible';
}
function refreshDropLabel(drop) {
  const input = drop.querySelector('input');
  const fileName = nurseFiles[input.name];
  drop.classList.toggle('ok', Boolean(fileName));
  drop.querySelector('small').textContent = fileName ? '✓ ' + fileName : t('upload');
}
const ALLOWED_DOCS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_DOC_BYTES = 5 * 1024 * 1024;

function readFileAsPreview(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result.length < 900000) resolve({ name: cleanText(file.name, 100), type: file.type, dataUrl: result });
      else resolve({ name: cleanText(file.name, 100), type: file.type, dataUrl: '' });
    };
    reader.onerror = () => resolve({ name: cleanText(file.name, 100), type: file.type, dataUrl: '' });
    reader.readAsDataURL(file);
  });
}

$$('.drop input').forEach(input => {
  input.addEventListener('change', async () => {
    const file = input.files[0];
    const allowed = file && ALLOWED_DOCS.includes(file.type) && file.size > 0 && file.size <= MAX_DOC_BYTES;
    if (file && !allowed) {
      input.value = '';
      nurseFiles[input.name] = '';
      delete nurseDocPreviews[input.name];
      $('#nurseError').textContent = t('e_file');
    } else if (file) {
      nurseFiles[input.name] = cleanText(file.name, 100);
      nurseDocPreviews[input.name] = await readFileAsPreview(file);
      if (input.name === 'crim') {
        nurseCrimSkipped = false;
        $('#crimSkipNotice').hidden = true;
      }
      $('#nurseError').textContent = '';
    } else {
      nurseFiles[input.name] = '';
      delete nurseDocPreviews[input.name];
    }
    refreshDropLabel(input.parentNode);
  });
});

$('#skipCrimBtn').addEventListener('click', () => {
  nurseCrimSkipped = true;
  nurseFiles.crim = '';
  delete nurseDocPreviews.crim;
  const crimInput = $('#nurseForm').elements.crim;
  if (crimInput) {
    crimInput.value = '';
    refreshDropLabel(crimInput.parentNode);
  }
  $('#crimSkipNotice').hidden = false;
  $('#nurseError').textContent = '';
  toast(t('crimSkippedWarn'));
});

$('#nurseBack').addEventListener('click', () => { nurseStep--; showNurseStep(); });
$('#nurseForm').addEventListener('submit', event => {
  event.preventDefault();
  const f = event.target.elements;
  const error = $('#nurseError');
  error.textContent = '';
  const requiredFiles = { 2: ['idFront', 'idBack'], 3: ['license'] }[nurseStep];

  if (nurseStep === 1) {
    const name = cleanText(f.name.value, 80);
    const phone = cleanPhone(f.phone.value);
    if (!name || !phone) { error.textContent = t('e_req'); return; }
    if (name.length < 2) { error.textContent = t('e_name'); return; }
    if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
    if (db.nurses.some(n => n.phone === phone)) { error.textContent = t('e_dupPhone'); return; }
    if (!checkNewPassword(event.target, error)) return;
  }
  if (requiredFiles && requiredFiles.some(name => !nurseFiles[name])) { error.textContent = t('e_files'); return; }
  if (nurseStep === 4) {
    const hasCrimFile = Boolean(nurseFiles.crim);
    if (!hasCrimFile && !nurseCrimSkipped) { error.textContent = t('e_crim'); return; }
    if (hasCrimFile && f.crimDate.value) {
      const daysOld = (Date.now() - new Date(f.crimDate.value)) / 86400000;
      if (daysOld > 30 || daysOld < -1) { error.textContent = t('e_crim'); return; }
    }
  }
  if (nurseStep < NURSE_LAST_STEP) { nurseStep++; showNurseStep(); return; }
  runOnce(event.target, () => finishNurseRegistration(f, error));
});

async function finishNurseRegistration(f, error) {
  let pass;
  try { pass = await makePassword(f.password.value); } catch (e) { error.textContent = t('e_crypto'); return; }
  loadLatest();
  if (db.nurses.some(n => n.phone === cleanPhone(f.phone.value))) { error.textContent = t('e_dupNurse'); return; }
  const now = Date.now();
  const skipped = !nurseFiles.crim && nurseCrimSkipped;
  const nurse = {
    id: newId(),
    login: cleanText(pendingLogin, 254).toLowerCase(),
    name: cleanText(f.name.value, 80),
    phone: cleanPhone(f.phone.value),
    pass,
    files: Object.assign({}, nurseFiles),
    docPreviews: Object.assign({}, nurseDocPreviews),
    crimDate: f.crimDate.value || '',
    crimSkipped: skipped,
    crimSkippedAt: skipped ? now : 0,
    crimDeadline: skipped ? (now + CRIM_GRACE_MS) : 0,
    crimBlocked: false,
    createdAt: now,
    status: 'pending',
    paid: 0,
    availability: $$('input[name="avail"]:checked').map(b => b.value),
    location: null,
    zoneId: '',
    governorateId: '',
    locationUpdatedAt: 0
  };
  db.nurses.push(nurse);
  pushNotification({ role: 'admin' }, 'nt_newNurse', { nurse: nurse.name });
  saveDb();
  $('#nurseForm').reset();
  refreshPasswordForms();
  beginSession({ role: 'nurse', id: nurse.id, login: pendingLogin || nurse.phone });
  toast(t('registered'));
  go('inbox');
}

function nursePayLine(request) {
  if (request.status === 'cancelled') return '';
  if (request.payment.method === 'cash') return '<p>💵 ' + t('collectCash').replace('{amount}', formatEgp(request.price.total)) + '</p>';
  return '<p>✅ ' + t('payPaid') + ' · ' + formatEgp(request.price.total) + '</p>';
}
function inboxCard(item, actions) {
  const request = item.request || item;
  const distText = typeof item.distanceKm === 'number' && item.distanceKm < 9000
    ? ' · ' + t('distanceKm').replace('{km}', item.distanceKm.toFixed(1))
    : '';
  const scopeBadge = item.sameZone
    ? '<span class="badge">' + t('sameZoneBadge') + '</span> '
    : (item.sameGov ? '<span class="badge pending">' + t('sameGovBadge') + '</span> ' : '');

  return '<article class="item ' + request.urgency + (request.status === 'cancelled' ? ' cancelled' : '') + '">' +
    (request.status === 'open' ? '<div class="radar"><i></i><i></i></div>' : '') +
    '<h4>' + escapeHtml(request.patientName) + ' <small>(' + escapeHtml(request.age) + ')</small></h4>' +
    '<p>' + t(request.visitType) + ' · ' + escapeHtml(needsText(request)) + '</p>' +
    '<p>' + t(request.urgency) + ' · ' + escapeHtml(request.date + ' ' + request.time) + ' · ' + escapeHtml(localizedZoneName(request.zoneId)) + escapeHtml(distText) + '</p>' +
    mapLink(request) +
    nursePayLine(request) +
    scopeBadge +
    '<span class="badge ' + escapeHtml(request.status) + '">' + t('s_' + request.status) + '</span>' +
    (actions || '') + '</article>';
}

function renderInbox() {
  if (!session || session.role !== 'nurse') return;
  const nurse = currentProfile();
  if (!nurse) return;

  const banner = $('#nurseBanner');
  if (nurse.crimBlocked) {
    banner.hidden = false;
    banner.className = 'banner warn-banner';
    banner.textContent = t('crimBlockedBanner');
  } else if (nurse.status !== 'approved') {
    banner.hidden = false;
    banner.className = 'banner';
    banner.textContent = t('needApproval');
  } else if (nurse.crimSkipped && !nurse.files.crim && nurse.crimDeadline) {
    const daysLeft = Math.max(0, Math.ceil((nurse.crimDeadline - Date.now()) / 86400000));
    banner.hidden = false;
    banner.className = 'banner warn-banner';
    banner.textContent = t('crimDaysLeft').replace('{days}', daysLeft) + ' — ' + t('crimSkippedWarn');
  } else if (!nurse.zoneId) {
    banner.hidden = false;
    banner.className = 'banner';
    banner.textContent = t('enableGeoInZone');
  } else {
    banner.hidden = true;
  }

  const canAccept = nurse.status === 'approved' && !nurse.crimBlocked;
  const openRanked = (canAccept && window.TNNGeo) ? window.TNNGeo.rankOpenRequestsForNurse(db, nurse) : [];
  const mine = db.requests.filter(r => r.nurseId === nurse.id && r.status !== 'open');

  const cards = [
    ...openRanked.map((item, i) => (i && openRanked[i - 1].request.zoneId === item.request.zoneId ? '' : '<h3>' + escapeHtml(localizedZoneName(item.request.zoneId)) + '</h3>') + inboxCard(item, '<br><button class="btn" data-accept="' + escapeHtml(item.request.id) + '">' + t('accept') + '</button>')),
    ...mine.map(r => inboxCard(r, r.status === 'assigned' ? '<br><button class="btn" data-done="' + escapeHtml(r.id) + '">' + t('complete') + '</button>' : ''))
  ];
  $('#inboxList').innerHTML = cards.join('') || '<p class="hint">' + t('none') + '</p>';
}

$('#inboxList').addEventListener('click', event => {
  const acceptId = event.target.dataset.accept;
  const doneId = event.target.dataset.done;
  if (!acceptId && !doneId || !requireRole('nurse')) return;
  loadLatest();
  if (isSuspended()) { go('bank'); return; }

  loadLatest();
  const nurse = currentProfile();
  if (!nurse) return;

  if (acceptId) {
    if (nurse.status !== 'approved') { toast(t('notApproved')); return; }
    if (nurse.crimBlocked) { toast(t('crimBlockedBanner')); return; }
    const request = db.requests.find(r => r.id === acceptId);
    if (request && request.status === 'open' && window.TNNGeo.rankOpenRequestsForNurse(db, nurse).some(i => i.request.id === acceptId)) {
      request.status = 'assigned';
      request.nurseId = nurse.id;
      request.assignedAt = Date.now();
      pushNotification({ role: 'client', id: request.userId }, 'nt_accepted', { patient: request.patientName, nurse: nurse.name });
      playSound('accept');
      notifyAdminOfStatus(request);
    }
  }
  if (doneId) {
    const request = db.requests.find(r => r.id === doneId && r.nurseId === nurse.id);
    if (request && request.status === 'assigned') {
      request.status = 'done';
      if (request.payment.method === 'cash') request.payment.status = 'paid';
      pushNotification({ role: 'client', id: request.userId }, 'nt_done', { patient: request.patientName });
      notifyAdminOfStatus(request);
    }
  }
  saveDb();
  render();
});

/* ============================== admin ============================== */
function requestRow(r) {
  const buttons = '<button class="ghost" data-detail-req="' + escapeHtml(r.id) + '">' + t('details') + '</button>' +
    (r.status === 'review'
      ? '<button class="ghost" data-req-approve="' + escapeHtml(r.id) + '">' + t('approve') + '</button>' +
        '<button class="ghost" data-req-reject="' + escapeHtml(r.id) + '">' + t('reject') + '</button>'
      : '');
  return '<tr><td>' + escapeHtml(r.patientName) + '</td><td>' + escapeHtml(needsText(r)) + '</td><td>' +
    escapeHtml(r.date + ' ' + r.time) + ' · ' + t(r.urgency) + '</td><td>' + formatEgp(r.price.total) + '</td><td>' +
    methodLabel(r.payment.method) + ' · ' + paymentLabel(r) + '</td><td>' +
    (r.nurseId ? escapeHtml(nurseName(r.nurseId)) : '—') + '</td><td><span class="badge ' + escapeHtml(r.status) + '">' +
    t('s_' + r.status) + '</span></td><td>' + buttons + '</td></tr>';
}
function nurseRow(n) {
  const docs = Object.values(n.files).filter(Boolean).length + '/4' + (n.crimSkipped && !n.files.crim ? ' (' + t('skippedCrim') + ')' : '');
  const buttons = (isOwner() ? '' : '<span hidden>') + '<button class="ghost" data-topup="' + escapeHtml(n.id) + '">' + t('topup') + ' (' + formatEgp(commission(n).balance) + ')</button>' + (isOwner() ? '' : '</span>') + '<button class="ghost" data-detail-nurse="' + escapeHtml(n.id) + '">' + t('details') + '</button>' +
    (n.status !== 'approved' ? '<button class="ghost" data-nurse-approve="' + escapeHtml(n.id) + '">' + t('approve') + '</button>' : '') +
    (n.status === 'pending' ? '<button class="ghost" data-nurse-reject="' + escapeHtml(n.id) + '">' + t('reject') + '</button>' : '');
  return '<tr><td>' + escapeHtml(n.name) + '</td><td dir="ltr">' + escapeHtml(n.phone) + '</td><td>' + escapeHtml(docs) +
    '</td><td><span class="badge ' + escapeHtml(n.status) + '">' + t(n.status) + '</span></td><td>' + buttons + '</td></tr>';
}
function adminRow(a) {
  return '<tr><td>' + escapeHtml(a.name) + '</td><td dir="ltr">' + (a.phone ? escapeHtml(a.phone) : '—') + '</td><td dir="ltr">' +
    escapeHtml(a.username) + '</td><td>' + (a.createdAt ? formatTime(a.createdAt) : '—') + '</td><td>' + (a.role === 'admin' ? t('mainAdmin') : '<button class="ghost" data-admin-remove="' + escapeHtml(a.id) + '">' + t('remove') + '</button>') + '</td></tr>';
}
function renderAdmin() {
  if (!session || session.role !== 'admin') return;
  const count = status => db.requests.filter(r => r.status === status).length;
  const pendingNurses = db.nurses.filter(n => n.status === 'pending').length;
  const stats = [
    ['stTotal', db.requests.length], ['stReview', count('review')], ['stOpen', count('open')],
    ['stAssigned', count('assigned')], ['stDone', count('done')], ['stCancelled', count('cancelled')],
    ['stNurses', pendingNurses]
  ];
  $('#adminStats').innerHTML = stats.map(s => '<div class="stat"><b>' + s[1] + '</b><span>' + t(s[0]) + '</span></div>').join('');
  const head = keys => '<tr>' + keys.map(k => '<th>' + t(k) + '</th>').join('') + '</tr>';
  $('#goAddAdmin').hidden = !isOwner();
  $('input[name="adminTab"][value="admins"]').parentElement.hidden = !isOwner();
  if (!isOwner() && radioValue('adminTab') === 'admins') $('input[name="adminTab"][value="requests"]').checked = true;
  const tab = radioValue('adminTab');
  if (tab === 'nurses') {
    $('#adminTable').innerHTML = head(['colName', 'colPhone', 'colDocs', 'colStatus', 'colAct']) + db.nurses.map(nurseRow).join('');
  } else if (tab === 'admins') {
    $('#adminTable').innerHTML = head(['colName', 'colPhone', 'colUsername', 'colCreated', 'colAct']) + db.admins.map(adminRow).join('');
  } else {
    $('#adminTable').innerHTML = head(['colPatient', 'colNeeds', 'colDate', 'dCost', 'dPayment', 'colNurse', 'colStatus', 'colAct']) + db.requests.map(requestRow).join('');
  }
}
$$('input[name="adminTab"]').forEach(radio => radio.addEventListener('change', renderAdmin));

function detailList(rows) {
  return '<dl class="details">' + rows.map(row => '<dt>' + t(row[0]) + '</dt><dd>' + row[1] + '</dd>').join('') + '</dl>';
}
function showDetails(titleKey, rows, buttonsHtml) {
  $('#detailTitle').textContent = t(titleKey);
  $('#detailBody').innerHTML = detailList(rows);
  $('#detailActions').innerHTML = '<button class="ghost" data-close-detail="1">' + t('close') + '</button>' + buttonsHtml;
  $('#detailDialog').showModal();
}
function openRequestDetails(id) {
  if (!requireRole('admin')) return;
  const r = db.requests.find(x => x.id === id);
  if (!r) return;
  const client = db.users.find(u => u.id === r.userId);
  const costLines = r.price.lines.map(l => t(l.key) + ': ' + formatEgp(l.amount)).join('<br>') + '<br><b>' + t('total') + ': ' + formatEgp(r.price.total) + '</b>';
  const rows = [
    ['colPatient', escapeHtml(r.patientName) + ' (' + escapeHtml(r.age) + ')'],
    ['dUrgency', t(r.urgency)],
    ['visitDate', escapeHtml(r.date + ' ' + r.time)],
    ['visitNature', t(r.visitType)],
    ['colNeeds', escapeHtml(needsText(r))],
    ['colLoc', r.gps ? '<a href="' + mapLinkUrl(r.gps) + '" target="_blank" rel="noopener noreferrer">📍 ' + t('map') + '</a>' : '—'],
    ['zoneLabel', escapeHtml(localizedZoneName(r.zoneId))],
    ['dAddress', r.addressNote ? escapeHtml(r.addressNote) : '—'],
    ['dCost', costLines],
    ['dPayment', methodLabel(r.payment.method) + ' · ' + paymentLabel(r)],
    ['dClient', client ? escapeHtml(client.name) + ' · <span dir="ltr">' + escapeHtml(client.phone) + '</span>' : '—'],
    ['colNurse', r.nurseId ? escapeHtml(nurseName(r.nurseId)) : '—'],
    ['colStatus', '<span class="badge ' + escapeHtml(r.status) + '">' + t('s_' + r.status) + '</span>']
  ];
  const buttons = r.status === 'review'
    ? '<button class="ghost" data-req-reject="' + escapeHtml(r.id) + '">' + t('reject') + '</button><button class="btn" data-req-approve="' + escapeHtml(r.id) + '">' + t('approve') + '</button>'
    : '';
  showDetails('detailRequest', rows, buttons);
}

function renderNurseDocsGallery(n) {
  return '<div class="doc-grid">' + FILE_KEYS.map(key => {
    const fileName = n.files && n.files[key];
    const preview = n.docPreviews && n.docPreviews[key];
    let body = '<span class="hint">' + (key === 'crim' && n.crimSkipped ? escapeHtml(t('crimMissingDoc')) : '—') + '</span>';
    if (preview && preview.dataUrl && preview.type && preview.type.startsWith('image/')) {
      body = '<a href="' + preview.dataUrl + '" target="_blank" rel="noopener noreferrer"><img class="doc-thumb" src="' + preview.dataUrl + '" alt="' + escapeHtml(t(key)) + '"></a><small>' + escapeHtml(preview.name || fileName) + '</small>';
    } else if (preview && preview.dataUrl) {
      body = '<a href="' + preview.dataUrl + '" download="' + escapeHtml(preview.name || (key + '.pdf')) + '">' + escapeHtml(t('openDoc')) + '</a><small>' + escapeHtml(preview.name || fileName) + '</small>';
    } else if (fileName) {
      body = '<small>' + escapeHtml(fileName) + '</small>';
    }
    return '<div class="doc-card"><b>' + escapeHtml(t(key)) + '</b>' + body + '</div>';
  }).join('') + '</div>';
}

function openNurseDetails(id) {
  if (!requireRole('admin')) return;
  const n = db.nurses.find(x => x.id === id);
  if (!n) return;
  const crimStatus = n.crimBlocked
    ? '<span class="badge rejected">' + escapeHtml(t('crimBlockedBanner')) + '</span>'
    : (n.crimSkipped && !n.files.crim
      ? '<span class="badge pending">' + escapeHtml(t('crimDaysLeft').replace('{days}', Math.max(0, Math.ceil((n.crimDeadline - Date.now()) / 86400000)))) + '</span>'
      : '✓');
  const rows = [
    ['colName', escapeHtml(n.name)],
    ['colPhone', '<span dir="ltr">' + escapeHtml(n.phone) + '</span>'],
    ['crim', crimStatus],
    ['dCrim', n.crimDate ? escapeHtml(n.crimDate) : '—'],
    ['zoneLabel', escapeHtml(localizedZoneName(n.zoneId))],
    ['availability', n.availability.map(v => t(v)).join(', ') || '—'],
    ['commission', formatEgp(commission(n).balance)],
    ['dRegistered', n.createdAt ? formatTime(n.createdAt) : '—'],
    ['colStatus', '<span class="badge ' + escapeHtml(n.status) + '">' + t(n.status) + '</span>'],
    ['colDocs', renderNurseDocsGallery(n)]
  ];
  const buttons = (n.status === 'pending' ? '<button class="ghost" data-nurse-reject="' + escapeHtml(n.id) + '">' + t('reject') + '</button>' : '') +
    (n.status !== 'approved' ? '<button class="btn" data-nurse-approve="' + escapeHtml(n.id) + '">' + t('approve') + '</button>' : '');
  showDetails('detailNurse', rows, buttons);
}

function reviewRequest(id, approve) {
  if (!requireRole('admin')) return;
  loadLatest();
  const request = db.requests.find(r => r.id === id);
  if (!request || request.status !== 'review') { render(); return; }
  request.status = approve ? 'open' : 'rejected';
  if (!approve && request.payment.status === 'paid') request.payment.status = 'refunded';
  pushNotification({ role: 'client', id: request.userId }, approve ? 'nt_reqApproved' : 'nt_reqRejected', { patient: request.patientName });
  if (approve) {
    if (window.TNNGeo) window.TNNGeo.classifyRequestLocation(request);
    pushNotification({ role: 'nurse' }, 'nt_newRequest', { patient: request.patientName, urgency: request.urgency, zoneId: request.zoneId });
  }
  saveDb();
  toast(t(approve ? 'reqApproved' : 'reqRejected'));
  render();
}
function reviewNurse(id, approve) {
  if (!requireRole('admin')) return;
  loadLatest();
  const nurse = db.nurses.find(n => n.id === id);
  if (!nurse) return;
  nurse.status = approve ? 'approved' : 'rejected';
  pushNotification({ role: 'nurse', id: nurse.id }, approve ? 'nt_nurseApproved' : 'nt_nurseRejected', {});
  saveDb();
  toast(t('saved'));
  render();
}
function handleAdminAction(event) {
  const data = event.target.dataset;
  if (!requireRole('admin')) return;
  if (data.detailReq) { openRequestDetails(data.detailReq); return; }
  if (data.detailNurse) { openNurseDetails(data.detailNurse); return; }
  if (data.adminRemove) {
    loadLatest();
    if (isOwner() && confirm(t('confirmRemove'))) { db.admins = db.admins.filter(a => a.id !== data.adminRemove || a.role === 'admin'); saveDb(); renderAdmin(); }
    return;
  }
  if (data.topup) {
    if (!isOwner()) return;
    const amount = Number(prompt(t('topupAsk')));
    loadLatest();
    const n = db.nurses.find(x => x.id === data.topup);
    if (n && amount > 0) { n.paid += amount; saveDb(); renderAdmin(); }
    return;
  }
  const detail = $('#detailDialog');
  if (data.closeDetail) { detail.close(); return; }
  if (data.reqApprove) reviewRequest(data.reqApprove, true);
  else if (data.reqReject) reviewRequest(data.reqReject, false);
  else if (data.nurseApprove) reviewNurse(data.nurseApprove, true);
  else if (data.nurseReject) reviewNurse(data.nurseReject, false);
  else return;
  if (detail.open) detail.close();
}
$('#adminTable').addEventListener('click', handleAdminAction);
$('#detailActions').addEventListener('click', handleAdminAction);

function renderAdminAccount() {
  const admin = currentAdmin();
  $('#phoneForm').hidden = !isOwner();
  $('#currentUsername').textContent = admin ? admin.username : '';
  $('#currentPhone').textContent = admin && admin.phone ? admin.phone : t('noPhoneYet');
}
function openAdminPage(viewName, formIds) {
  if (!requireRole('admin') || (viewName === 'adminadd' && !isOwner())) return;
  formIds.forEach(id => $(id).reset());
  $$('#view-' + viewName + ' .err').forEach(el => { el.textContent = ''; });
  refreshPasswordForms();
  go(viewName);
}
$('#goAccount').addEventListener('click', () => openAdminPage('adminaccount', ['#usernameForm', '#passwordForm', '#phoneForm']));
$('#goAddAdmin').addEventListener('click', () => openAdminPage('adminadd', ['#adminAddForm']));

$('#usernameForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    if (!requireRole('admin')) return;
    const f = event.target.elements, error = $('#usernameError');
    const username = cleanText(f.username.value, 32), current = f.current.value;
    f.current.value = '';
    if (!USERNAME_PATTERN.test(username)) { error.textContent = t('e_username'); return; }
    loadLatest();
    const admin = currentAdmin();
    if (!admin || db.admins.some(a => a.id !== admin.id && a.username.toLowerCase() === username.toLowerCase())) { error.textContent = t('e_usernameTaken'); return; }
    if (!(await verifyLogin('admin-change:' + admin.id, current, admin.pass, error, 'e_current'))) return;
    loadLatest();
    const latest = currentAdmin();
    if (!latest) return;
    latest.username = username;
    saveDb();
    session.login = username;
    event.target.reset();
    renderAdminAccount();
    toast(t('usernameSaved'));
  });
});
$('#phoneForm').addEventListener('submit', event => {
  event.preventDefault();
  if (!isOwner()) return;
  runOnce(event.target, async () => {
    if (!requireRole('admin')) return;
    const f = event.target.elements, error = $('#phoneError');
    const phone = cleanPhone(f.phone.value), current = f.current.value;
    f.current.value = '';
    if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
    loadLatest();
    const admin = currentAdmin();
    if (!admin || db.admins.some(a => a.id !== admin.id && (a.phone === phone || a.username === phone))) { error.textContent = t('e_dupAdmin'); return; }
    if (!(await verifyLogin('admin-change:' + admin.id, current, admin.pass, error, 'e_current'))) return;
    loadLatest();
    const latest = currentAdmin();
    if (!latest) return;
    latest.phone = phone;
    saveDb();
    event.target.reset();
    renderAdminAccount();
    toast(t('phoneSaved'));
  });
});
$('#passwordForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    if (!requireRole('admin') || !isOwner()) return;
    const form = event.target, f = form.elements, error = $('#passwordError');
    const current = f.current.value, next = f.password.value;
    if (!checkNewPassword(form, error)) return;
    if (next === current) { error.textContent = t('e_samePw'); return; }
    loadLatest();
    const admin = currentAdmin();
    if (!admin || !(await verifyLogin('admin-change:' + admin.id, current, admin.pass, error, 'e_current'))) return;
    let pass;
    try { pass = await makePassword(next); } catch (e) { error.textContent = t('e_crypto'); return; }
    loadLatest();
    const latest = currentAdmin();
    if (!latest) return;
    latest.pass = pass;
    saveDb();
    form.reset();
    refreshPasswordForms();
    toast(t('passwordSaved'));
  });
});
$('#adminAddForm').addEventListener('submit', event => {
  event.preventDefault();
  runOnce(event.target, async () => {
    if (!requireRole('admin')) return;
    const form = event.target, f = form.elements, error = $('#adminAddError');
    const name = cleanText(f.fullName.value, 80), phone = cleanPhone(f.phone.value);
    if (!name || !phone || !f.dob.value) { error.textContent = t('e_req'); return; }
    if (name.length < 2) { error.textContent = t('e_name'); return; }
    if (!PHONE_PATTERN.test(phone)) { error.textContent = t('e_phone'); return; }
    if (!isBirthDate(f.dob.value, 0)) { error.textContent = t('e_date'); return; }
    if (!isBirthDate(f.dob.value, 18)) { error.textContent = t('e_adult'); return; }
    if (!checkNewPassword(form, error)) return;
    loadLatest();
    if (db.admins.some(a => a.phone === phone || a.username.toLowerCase() === phone)) { error.textContent = t('e_dupAdmin'); return; }
    let pass;
    try { pass = await makePassword(f.password.value); } catch (e) { error.textContent = t('e_crypto'); return; }
    db.admins.push({ id: newId(), role: 'supervisor', name, phone, dob: f.dob.value, username: phone, pass, createdAt: Date.now() });
    saveDb();
    form.reset();
    refreshPasswordForms();
    toast(t('adminAdded'));
    document.querySelector('input[name="adminTab"][value="admins"]').checked = true;
    go('admin');
  });
});

function openDrawer() {
  renderChrome();
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').classList.add('show');
  $('#drawerClose').focus();
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#scrim').classList.remove('show');
}
function renderDrawerRequests() {
  if (!session) return;
  const isNurse = session.role === 'nurse';
  $('#requestsTitle').textContent = t(isNurse ? 'newReqs' : 'requests');
  const profile = currentProfile();
  const rows = isNurse
    ? ((profile && profile.status === 'approved' && !profile.crimBlocked && window.TNNGeo)
        ? window.TNNGeo.rankOpenRequestsForNurse(db, profile).map(x => x.request)
        : [])
    : requestsOfClient(session.id);
  $('#drawerRequests').innerHTML = rows.slice(0, 3).map(r =>
    '<div class="mini"><span>' + escapeHtml(r.patientName) + '</span><span class="badge ' + escapeHtml(r.status) + '">' + t('s_' + r.status) + '</span></div>'
  ).join('') || '<p class="hint">' + t('none') + '</p>';
  const activeCount = isNurse ? rows.length : rows.filter(r => CANCELLABLE.includes(r.status)).length;
  const badge = $('#menuBadge');
  badge.hidden = !activeCount;
  badge.textContent = activeCount;
}
function togglePanel(buttonId, panelId) {
  const button = $(buttonId), panel = $(panelId);
  panel.hidden = !panel.hidden;
  button.classList.toggle('open', !panel.hidden);
  button.setAttribute('aria-expanded', String(!panel.hidden));
}
$('#drawerNav').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  if (button.dataset.action === 'layout') togglePanel('#layoutToggle', '#layoutPanel');
  if (button.dataset.action === 'settings') togglePanel('#settingsToggle', '#settingsPanel');
});
$('#drawerActions').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'orders') go('orders');
  if (action === 'newRequest') { openRequestForm(); go('request'); }
  if (action === 'inbox') go('inbox');
  if (action === 'bank') go('bank');
  if (action === 'shareLocation') {
    const nurse = currentProfile();
    if (nurse) capturePosition(point => { saveNurseLocation(nurse, point); toast(t('gpsOk')); }, () => toast(t('gpsErr')));
  }
});
$$('input[name="density"]').forEach(radio => radio.addEventListener('change', () => setDensity(radioValue('density'))));
$('#menuBtn').addEventListener('click', openDrawer);
$('#drawerClose').addEventListener('click', closeDrawer);
$('#scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', event => { if (event.key === 'Escape') { closeDrawer(); toggleNotifPanel(false); } });

$('#photoInput').addEventListener('change', event => {
  const file = event.target.files[0], profile = currentProfile();
  if (!file || !profile) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
    event.target.value = ''; toast(t('e_photo')); return;
  }
  const image = new Image(), url = URL.createObjectURL(file);
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    const side = Math.min(image.width, image.height);
    canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 160, 160);
    URL.revokeObjectURL(url);
    loadLatest();
    const owner = currentProfile();
    if (owner) { owner.photo = cleanPhoto(canvas.toDataURL('image/jpeg', 0.8)); saveDb(); renderChrome(); }
  };
  image.onerror = () => { URL.revokeObjectURL(url); toast(t('e_photo')); };
  image.src = url;
});

function logOut() {
  session = null; clearTimeout(idleTimer); resetRequest = null; pendingLogin = '';
  seenNotificationIds = null; lastUnreadCount = 0; nurseStep = 1; nurseFiles = {}; nurseDocPreviews = {}; nurseCrimSkipped = false;
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  $$('form').forEach(form => form.reset());
  [infoPlace, requestPlace].forEach(resetPlace);
  $$('.drop').forEach(refreshDropLabel);
  $$('.err').forEach(el => { el.textContent = ''; });
  ['orderList', 'inboxList', 'drawerRequests', 'adminTable', 'adminStats'].forEach(id => { $('#' + id).innerHTML = ''; });
  $('#otherNeedText').hidden = true; $('#priceBox').hidden = true; $('#crimSkipNotice').hidden = true;
  $('#notifList').innerHTML = ''; $('#notifPanel').hidden = true;
  $('#avatar').style.backgroundImage = ''; $('#profileName').textContent = ''; $('#profileLogin').textContent = '';
  ['#layoutPanel', '#settingsPanel'].forEach(sel => { $(sel).hidden = true; });
  ['#layoutToggle', '#settingsToggle'].forEach(sel => { $(sel).classList.remove('open'); });
  setDensity(readStore('tnn-density'));
  updateLoginForm(); refreshPasswordForms(); showNurseStep();
  $('#forgotPhoneForm').hidden = false; $('#forgotCodeForm').hidden = true; $('#currentUsername').textContent = '';
  go('login');
}
function manualLogOut() { playSound('logout'); logOut(); }
$('#drawerLogout').addEventListener('click', manualLogOut);
$('#logoutBtn').addEventListener('click', manualLogOut);

const NOTIFICATION_ICONS = {
  nt_accepted: '✅', nt_newRequest: '🩺', nt_cancelled: '❌', nt_newNurse: '👩‍⚕️', nt_status: '🔄',
  nt_reqApproved: '👍', nt_reqRejected: '🚫', nt_done: '🎉', nt_nurseApproved: '✅', nt_nurseRejected: '🚫'
};
function pushNotification(audience, type, params) {
  db.notifications.unshift({ id: newId(), audience, type, params: params || {}, createdAt: Date.now(), readBy: [] });
  if (db.notifications.length > 200) db.notifications.length = 200;
}
function notifyAdminOfStatus(request) { pushNotification({ role: 'admin' }, 'nt_status', { patient: request.patientName, status: request.status }); }
function sessionKey() { return session.role + ':' + (session.id || 'admin'); }
function myNotifications() {
  if (!session) return [];
  const profile = currentProfile();
  const hidePatientData = session.role === 'nurse' && !(profile && profile.status === 'approved' && !profile.crimBlocked);
  return db.notifications.filter(n => {
    if (n.audience.role !== session.role) return false;
    if (n.audience.id && n.audience.id !== session.id) return false;
    if (hidePatientData && PATIENT_NOTIFICATIONS.includes(n.type)) return false;
    if (session.role === 'nurse' && n.type === 'nt_newRequest' && !n.audience.id) {
      if (!profile || !window.TNNGeo.rankOpenRequestsForNurse(db, profile).some(i => i.request.id === n.params.requestId)) return false;
    }
    return true;
  });
}
function unreadNotifications() { const key = sessionKey(); return myNotifications().filter(n => !n.readBy.includes(key)); }
function notificationText(notification) {
  const params = Object.assign({}, notification.params);
  if (params.urgency) params.urgency = t(params.urgency);
  if (params.status) params.status = t('s_' + params.status);
  return t(notification.type).replace(/\{(\w+)\}/g, (match, name) => (name in params ? params[name] : match));
}
function formatTime(timestamp) {
  try { return new Date(timestamp).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' }); }
  catch (error) { return new Date(timestamp).toLocaleString(); }
}
function renderNotifications() {
  const bell = $('#bellBtn');
  bell.hidden = !session;
  if (!session) return;
  const unread = unreadNotifications().length;
  const badge = $('#bellBadge');
  badge.hidden = !unread;
  badge.textContent = unread > 9 ? '9+' : unread;
  if (unread > lastUnreadCount) { bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring'); }
  lastUnreadCount = unread;
  const key = sessionKey();
  $('#notifList').innerHTML = myNotifications().slice(0, 30).map(n =>
    '<button class="notif' + (n.readBy.includes(key) ? '' : ' unread') + '" data-notif="' + escapeHtml(n.id) + '">' +
    '<span class="ico">' + (Object.prototype.hasOwnProperty.call(NOTIFICATION_ICONS, n.type) ? NOTIFICATION_ICONS[n.type] : '🔔') + '</span>' +
    '<span class="body">' + escapeHtml(notificationText(n)) + '<small>' + formatTime(n.createdAt) + '</small></span></button>'
  ).join('') || '<p class="hint">' + t('noNotifs') + '</p>';
}
function markRead(list) { loadLatest(); const key = sessionKey(); list.forEach(n => { if (!n.readBy.includes(key)) n.readBy.push(key); }); saveDb(); renderNotifications(); }
function toggleNotifPanel(open) {
  const panel = $('#notifPanel'), show = open === undefined ? panel.hidden : open;
  panel.hidden = !show; $('#bellBtn').setAttribute('aria-expanded', String(show));
}
function openNotificationTarget(notification) {
  if (session.role === 'client') go('orders');
  else if (session.role === 'nurse') go('inbox');
  else {
    const tab = notification.type === 'nt_newNurse' ? 'nurses' : 'requests';
    document.querySelector('input[name="adminTab"][value="' + tab + '"]').checked = true;
    go('admin');
  }
}
$('#bellBtn').addEventListener('click', event => { event.stopPropagation(); toggleNotifPanel(); if (!$('#notifPanel').hidden) markRead(myNotifications()); });
document.addEventListener('click', event => { if (!$('#notifPanel').hidden && !event.target.closest('#notifPanel')) toggleNotifPanel(false); });
$('#notifReadAll').addEventListener('click', () => markRead(myNotifications()));
$('#notifList').addEventListener('click', event => {
  const item = event.target.closest('[data-notif]');
  if (!item) return;
  const notification = myNotifications().find(n => n.id === item.dataset.notif);
  if (!notification) return;
  markRead([notification]); toggleNotifPanel(false); openNotificationTarget(notification);
});
function askNotificationPermission() { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }
function showAlert(notification) {
  const text = notificationText(notification);
  toast('🔔 ' + text);
  if ('Notification' in window && Notification.permission === 'granted') new Notification(t('brand'), { body: text });
}
function announceNewNotifications() {
  if (!session) { seenNotificationIds = null; return; }
  const all = myNotifications();
  if (seenNotificationIds) all.filter(n => !seenNotificationIds.includes(n.id)).reverse().slice(-3).forEach(showAlert);
  seenNotificationIds = all.map(n => n.id);
}
function syncFromStorage() {
  const fresh = readStore(DB_KEY);
  if (!fresh || JSON.stringify(fresh) === JSON.stringify(db)) return;
  db = normalizeDb(fresh);
  announceNewNotifications();
  render();
}
window.addEventListener('storage', syncFromStorage);
setInterval(syncFromStorage, 3000);

document.addEventListener('click', event => {
  const button = event.target.closest('.btn');
  if (!button) return;
  const box = button.getBoundingClientRect(), size = Math.max(box.width, box.height);
  const ripple = document.createElement('i');
  ripple.className = 'rip';
  ripple.style.cssText = 'width:' + size + 'px;height:' + size + 'px;left:' + (event.clientX - box.left - size / 2) + 'px;top:' + (event.clientY - box.top - size / 2) + 'px';
  button.append(ripple);
  setTimeout(() => ripple.remove(), 600);
});
document.addEventListener('click', event => { const button = event.target.closest('[data-go]'); if (button) go(button.dataset.go); });
$('#homeBtn').addEventListener('click', () => {
  if (!session) go('login');
  else if (session.role === 'client') go('orders');
  else if (session.role === 'nurse') go('inbox');
  else go('admin');
});
$('#themeBtn').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#darkToggle').addEventListener('change', event => setTheme(event.target.checked ? 'dark' : 'light'));
$('#soundToggle').checked = soundEnabled();
$('#soundToggle').addEventListener('change', event => { writeStore('tnn-sound', event.target.checked); playSound('submit'); });
$('#langSelect').addEventListener('change', event => setLanguage(event.target.value));
$('#drawerLang').addEventListener('change', event => setLanguage(event.target.value));

fillLanguageMenus();
setTheme(readStore('tnn-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
setDensity(readStore('tnn-density'));

const IDLE_LIMIT_MS = 15 * 60 * 1000;
function resetIdleTimer() {
  clearTimeout(idleTimer);
  if (!session) return;
  idleTimer = setTimeout(() => { logOut(); toast(t('idleOut')); }, IDLE_LIMIT_MS);
}
['click', 'keydown', 'touchstart', 'scroll'].forEach(name => document.addEventListener(name, resetIdleTimer, { passive: true }));

(async () => {
  await ensureBootstrapAdmin();
  if (window.TNNBackend && typeof window.TNNBackend.pullState === 'function') {
    const remote = await window.TNNBackend.pullState();
    if (remote && typeof remote === 'object') {
      db = normalizeDb(remote);
      writeStore(DB_KEY, db);
    }
  }
  applyLanguage();
  go('login');
})();