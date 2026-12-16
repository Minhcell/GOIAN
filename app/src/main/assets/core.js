'use strict';
/* =====================================================================
   GỌI MÃ HÓA v3 — nhắn tin / gọi thoại / gọi video ẩn danh
   - Số ảo 10 số theo đầu số 4 nhà mạng = băm SHA-256 của khóa ECDSA; khóa được ghim sau lần đầu
   - Máy chủ chỉ thấy MÃ ĐỊNH TUYẾN (băm 160 bit của số ảo), không thấy số ảo
   - Chế độ ẩn IP: mọi đường truyền đi qua máy chủ chuyển tiếp TURN,
     người bên kia không bao giờ biết IP của bạn
   - Mã hóa đầu-cuối: DTLS-SRTP (WebRTC) + AES-256-GCM/ECDH (đường tổng đài)
   - Tin nhắn chỉ nằm trong RAM; danh bạ số ảo mã hóa bằng Android Keystore
   ===================================================================== */

// Máy chủ riêng (Cloudflare) — được GitHub Actions điền khi build. Trống = dùng tổng đài PeerJS công cộng.
const BUILT_SERVER = '__SRV__';
// Link lấy TURN (Metered) gắn sẵn khi build. Trống = không có.
const BUILT_TURN = '__TRN__';
const TURN_DEFAULT = 'mhjNhFjMwQmZmJTM1UWNjNjN5YjNiZWN2QjNlhDM5IWZkFTY9kXZLlGch9zcsFWa05WZkVmcj9ibyVHdvEjdvkGch9SZ2lGbuQWZyVGdl1mLuF2bz9yL6MHc0RHa';
const TURN_API = BUILT_TURN.startsWith('__') ? atob(TURN_DEFAULT.split('').reverse().join('')) : BUILT_TURN;

// Kích hoạt bằng chữ ký số: app chỉ có KHÓA CÔNG KHAI → chỉ kiểm tra, không tạo được mã.
// (GitHub chèn khóa công khai khi build; để trống = không yêu cầu kích hoạt)
const UNLOCK_PUBKEY = '__UNLOCKPUB__';
const B32A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function b32(bytes) { let bits = 0, val = 0, o = ''; for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { o += B32A[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) o += B32A[(val << (5 - bits)) & 31]; return o; }
function b64urlToBytes(s) {
  s = String(s || '').trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return unb64(s);
}
function gateOn() { return UNLOCK_PUBKEY && !UNLOCK_PUBKEY.startsWith('__'); }
function hexToBytes(x) { x = String(x || '').toUpperCase().replace(/[^0-9A-F]/g, ''); if (x.length % 2) x = x.slice(0, -1); const a = new Uint8Array(x.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(x.substr(i * 2, 2), 16); return a; }
function deviceId16() {
  let did = '';
  try { did = (NA.getDeviceId ? NA.getDeviceId() : '') || ''; } catch (e) { }
  did = String(did).toUpperCase().replace(/[^0-9A-F]/g, '');
  if (did.length < 16) { // web / không lấy được: dùng mã ổn định lưu riêng
    let w = NA.secureGet('devId16');
    if (!w || w.length < 16) { w = rid(8).toUpperCase(); NA.secureSet('devId16', w); }
    did = w;
  }
  return (did + '0000000000000000').slice(0, 16);
}
async function deviceCodeRaw() {
  let id = NA.secureGet('installId');
  if (!id || id.length < 16) { id = rid(16); NA.secureSet('installId', id); }
  const gen = parseInt(NA.secureGet('actGen') || '0', 10) || 0; // tăng mỗi lần hết hạn → mã máy mới để gia hạn
  const h = await hashBytes(enc.encode(gen > 0 ? 'dev2|' + id + '|' + gen : 'dev2|' + id));
  // 12 hex ngẫu nhiên theo lần cài + 16 hex mã thiết bị (ANDROID_ID) ở cuối
  return hexOf(h.slice(0, 6)).toUpperCase() + deviceId16();
}
async function deviceCodeShow() { return (await deviceCodeRaw()).match(/.{1,4}/g).join('-'); }
/* ---------- kích hoạt có thời hạn (giống Đo Sóng CGI) ----------
   Mã vĩnh viễn: 64 byte chữ ký "unlock2|MÃMÁY" (kiểu cũ).
   Mã có hạn : 64 byte chữ ký "unlock3|MÃMÁY|SỐPHÚT" + 4 byte số phút; tính giờ từ lúc nhập mã. */
function actNow() { // không lùi được: lấy lớn nhất giữa đồng hồ máy và mốc đã thấy (chống chỉnh lùi giờ)
  const seen = parseInt(NA.secureGet('maxSeen') || '0', 10) || 0;
  const n = Math.max(Date.now(), seen);
  if (n - seen > 30000) NA.secureSet('maxSeen', String(n));
  return n;
}
function actInfo() { try { return JSON.parse(NA.secureGet('actInfo') || 'null'); } catch (e) { return null; } }
async function isActivated() {
  if (!gateOn()) return true;
  if (NA.secureGet('activated') === '1') return true; // mã vĩnh viễn (kể cả máy đã kích hoạt từ bản cũ)
  const a = actInfo();
  if (!a || !(a.mins > 0)) return false;
  if (actNow() < a.start + a.mins * 60000) return true;
  // hết hạn: khóa lại, đổi sang mã máy mới để xin gia hạn
  NA.secureSet('actInfo', '');
  NA.secureSet('actGen', String((parseInt(NA.secureGet('actGen') || '0', 10) || 0) + 1));
  NA.secureSet('actExpired', '1');
  return false;
}
function actRemainingMs() { // -1 = vĩnh viễn
  if (!gateOn() || NA.secureGet('activated') === '1') return -1;
  const a = actInfo(); if (!a || !(a.mins > 0)) return 0;
  return Math.max(0, a.start + a.mins * 60000 - actNow());
}
function actDurText(ms) {
  if (ms < 0) return 'Vĩnh viễn';
  const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return ((d ? d + ' ngày ' : '') + (h ? h + ' giờ ' : '') + (d ? '' : mm + ' phút')).trim();
}

/* ---------- mật khẩu mở app (tùy người dùng đặt) ---------- */
async function hashPass(pw) { return hexOf(await hashBytes(enc.encode('app|' + pw))); }
function appPassSet() { return !!NA.secureGet('appPassH'); }
async function setAppPass(pw) { if (!pw) { NA.secureSet('appPassH', ''); return; } NA.secureSet('appPassH', await hashPass(pw)); }
async function checkAppPass(pw) { return appPassSet() && (await hashPass(pw)) === NA.secureGet('appPassH'); }

/* Trả về số phút của mã (0 = vĩnh viễn), false = mã sai */
async function tryActivate(input) {
  try {
    const all = hexToBytes(input);
    if (all.length !== 64 && all.length !== 68) return false;
    const key = await crypto.subtle.importKey('raw', b64urlToBytes(UNLOCK_PUBKEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const dev = await deviceCodeRaw();
    if (all.length === 64) {
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, all, enc.encode('unlock2|' + dev));
      if (ok) { NA.secureSet('activated', '1'); NA.secureSet('actExpired', ''); return 0; }
    } else {
      const mins = ((all[64] << 24) >>> 0) + (all[65] << 16) + (all[66] << 8) + all[67];
      if (mins > 0) {
        const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, all.slice(0, 64), enc.encode('unlock3|' + dev + '|' + mins));
        if (ok) {
          NA.secureSet('activated', '');
          NA.secureSet('actInfo', JSON.stringify({ mins: mins, start: actNow() }));
          NA.secureSet('actExpired', '');
          return mins;
        }
      }
    }
  } catch (e) { }
  return false;
}

const SERVER = window.APP_SERVER || (BUILT_SERVER.startsWith('__') ? null : { host: BUILT_SERVER, port: 443, secure: true });

/* Bản web / iPhone: kho bí mật mã hóa AES-256-GCM, khóa không xuất được, cất trong IndexedDB của trình duyệt */
const WebStore = {
  cache: {}, key: null,
  async open() {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('gmh', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const get = k => new Promise(res => { const q = db.transaction('k').objectStore('k').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
    let key = await get('main');
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await new Promise(res => { const t = db.transaction('k', 'readwrite'); t.objectStore('k').put(key, 'main'); t.oncomplete = res; t.onerror = res; });
    }
    this.key = key;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('enc_')) continue;
      try {
        const all = unb64(localStorage.getItem(k));
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12));
        this.cache[k.slice(4)] = new TextDecoder().decode(pt);
      } catch (e) { }
    }
  },
  get(k) { return this.cache[k] || ''; },
  set(k, v) {
    if (!v) { delete this.cache[k]; try { localStorage.removeItem('enc_' + k); } catch (e) { } return true; }
    this.cache[k] = v;
    if (!this.key) return true;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(v)).then(ct => {
      const all = new Uint8Array(12 + ct.byteLength); all.set(iv); all.set(new Uint8Array(ct), 12);
      try { localStorage.setItem('enc_' + k, b64(all)); } catch (e) { }
    });
    return true;
  }
};
const IS_APP = !!window.Android;
const NA = window.Android || {
  ready: (async () => { try { await WebStore.open(); } catch (e) { } })(),
  isForeground: () => document.visibilityState === 'visible',
  copy: t => { try { navigator.clipboard.writeText(t); } catch (e) { } },
  notify(title, text) { try { if (document.visibilityState !== 'visible' && window.Notification && Notification.permission === 'granted') new Notification(title, { body: text }); } catch (e) { } },
  cancelNotify() {}, vibrate(ms) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { } }, setCallMode() {}, setSpeaker() {},
  saveFile(name, mime, data64) {
    try {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([unb64(data64)], { type: mime || 'application/octet-stream' }));
      a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      return 'Đang tải file về máy';
    } catch (e) { return 'Lỗi: ' + e.message; }
  },
  clearWebStorage() {}, exitApp: () => location.reload(),
  getLanIps: () => '',
  secureGet: k => WebStore.get(k),
  secureSet: (k, v) => WebStore.set(k, v)
};
const MAX_FILE = 50 * 1024 * 1024;

/* ---------------- tiện ích ---------------- */
const $ = id => document.getElementById(id);
const enc = new TextEncoder();
function b64(buf) { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s) { const b = atob(s); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
function hexOf(a) { return Array.from(a, x => x.toString(16).padStart(2, '0')).join(''); }
function rid(n = 16) { return hexOf(crypto.getRandomValues(new Uint8Array(n))); }
/* Số điện thoại ảo 10 số theo đầu số 4 nhà mạng (Viettel, Vinaphone, MobiFone, Vietnamobile) */
const CARRIERS = [
  ['Viettel', ['086', '096', '097', '098', '032', '033', '034', '035', '036', '037', '038', '039']],
  ['Vinaphone', ['088', '091', '094', '081', '082', '083', '084', '085']],
  ['MobiFone', ['089', '090', '093', '070', '076', '077', '078', '079']],
  ['Vietnamobile', ['092', '056', '058']]
];
const PREFIXES = CARRIERS.flatMap(([, p]) => p);
function carrierOf(n) { const c = CARRIERS.find(([, p]) => p.includes(String(n).slice(0, 3))); return c ? c[0] : ''; }
function fmtNum(n) { return n ? String(n).replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3') : ''; }
function cleanNum(s) { return (s || '').replace(/\D/g, ''); }
const NUM_RE = /^\d{10}$/;
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function hhmm(t) { const d = new Date(t); return d.getHours().toString().padStart(2, '0') + ':' + d.getMinutes().toString().padStart(2, '0'); }
function fmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
let toastT;
function toast(t, ms = 2600) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => e.style.display = 'none', ms); }

/* SHA-256 đồng bộ (dùng cho mã định tuyến) */
function sha256hex(str) {
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  const bytes = enc.encode(str), l = bytes.length;
  const n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(bytes); m[l] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map(x => x.toString(16).padStart(8, '0')).join('');
}
const routeCache = new Map();
function routeOf(num) { let r = routeCache.get(num); if (!r) { r = 'g' + sha256hex('r3|' + num).slice(0, 40); routeCache.set(num, r); } return r; }

/* ---------------- cài đặt ---------------- */
function loadSettings() {
  const d = { keep: false, ttl: 0, panic: false, onlyKnown: false, hideIp: true, turnUrl: '', turnUser: '', turnPass: '', turnApi: '', turnApis: [] };
  let o; try { o = Object.assign(d, JSON.parse(localStorage.getItem('s1') || '{}')); } catch (e) { o = d; }
  o.turnApis = (o.turnApis || []).map(x => typeof x === 'string' ? { u: x, on: true } : x).filter(x => x && x.u);
  if (o.turnApi && !o.turnApis.some(x => x.u === o.turnApi)) o.turnApis.push({ u: o.turnApi, on: true });
  o.turnApi = '';
  if (o.defOff === undefined) o.defOff = false;
  if (!o.ring) o.ring = 'sys';
  o.rings = Array.isArray(o.rings) ? o.rings : [];
  return o;
}
const S = {
  set: loadSettings(),
  keys: null, pubRaw: null, myNum: '', myRoute: '', mySafety: '', idRetry: 0,
  peer: null, online: false, hasTurn: false, relayPolicy: false,
  byRoute: new Map(), contacts: new Map(),
  cur: null, call: null, picking: false, reconnectTimer: null,
  calls: [], tab: 'msg', missed: {}
};
function storeSettings() { try { localStorage.setItem('s1', JSON.stringify(S.set)); } catch (e) { } }

/* ---------------- danh tính & số ảo ---------------- */
async function hashBytes(raw) { return new Uint8Array(await crypto.subtle.digest('SHA-256', raw)); }
async function numFromPub(raw) {
  const h = await hashBytes(raw);
  const pre = PREFIXES[((h[0] << 8) | h[1]) % PREFIXES.length];
  let n = 0n; for (let i = 2; i < 10; i++) n = (n << 8n) | BigInt(h[i]);
  return pre + (n % 10000000n).toString().padStart(7, '0');
}
async function safetyFromPub(raw) { return hexOf((await hashBytes(raw)).slice(8, 20)).toUpperCase().match(/.{4}/g).join(' '); }
async function safetyPair(a, b) {
  const [x, y] = [a, b].sort();
  const h = await hashBytes(enc.encode(x + '|' + y));
  return Array.from(h.slice(0, 6), v => (v % 100).toString().padStart(2, '0')).join(' ');
}
async function loadOrCreateIdentity(forceNew) {
  let kp = null;
  const custom = forceNew ? '' : NA.secureGet('customNum');
  if ((S.set.keep || custom) && !forceNew) {
    try {
      const st = JSON.parse(NA.secureGet('identity') || 'null');
      if (st) {
        const priv = await crypto.subtle.importKey('jwk', st.priv, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
        const pub = await crypto.subtle.importKey('jwk', st.pub, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
        kp = { privateKey: priv, publicKey: pub };
      }
    } catch (e) { kp = null; }
  }
  if (!kp) kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  S.keys = kp;
  S.pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  S.autoNum = await numFromPub(S.pubRaw);
  S.custom = NUM_RE.test(custom || '');
  S.myNum = S.custom ? custom : S.autoNum;
  S.myRoute = routeOf(S.myNum);
  S.mySafety = await safetyFromPub(S.pubRaw);
  // số tự đặt cần giữ nguyên khóa để người khác nhận ra (ghim khóa)
  if (S.set.keep || S.custom) await persistIdentity(); else NA.secureSet('identity', '');
}
async function persistIdentity() {
  try {
    const priv = await crypto.subtle.exportKey('jwk', S.keys.privateKey);
    const pub = await crypto.subtle.exportKey('jwk', S.keys.publicKey);
    NA.secureSet('identity', JSON.stringify({ priv, pub }));
  } catch (e) { }
}
async function signText(t) { return b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, S.keys.privateKey, enc.encode(t))); }
