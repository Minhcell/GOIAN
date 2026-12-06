'use strict';
/* =====================================================================
   GỌI ẨN — nhắn tin / gọi thoại / gọi video ẩn danh, P2P, không lưu dữ liệu
   - Số ảo = rút gọn từ băm SHA-256 của khóa công khai ECDSA P-256
   - Mỗi kết nối được xác thực bằng chữ ký (chống giả mạo số)
   - Dữ liệu đi thẳng giữa 2 máy qua WebRTC (DTLS-SRTP, mã hóa đầu-cuối)
   - Máy chủ PeerJS chỉ làm "tổng đài" giúp 2 máy tìm nhau, không thấy nội dung
   - Mọi tin nhắn/file chỉ nằm trong RAM
   ===================================================================== */

const PREFIX = 'goian-v1-';
const NA = window.Android || {
  isForeground: () => true, copy: t => navigator.clipboard && navigator.clipboard.writeText(t),
  notify() {}, cancelNotify() {}, vibrate() {}, setCallMode() {}, setSpeaker() {},
  saveFile: () => 'Chỉ lưu được trong app Android', clearWebStorage() {}, exitApp: () => location.reload()
};
const MAX_FILE = 50 * 1024 * 1024;

/* ---- Sửa lỗi cùng mạng Wi-Fi ----
   WebView giấu IP nội bộ dưới dạng tên "xxxx.local" (mDNS). Trên nhiều điện thoại/router,
   máy kia không giải được tên này nên 2 máy cùng Wi-Fi không nối thẳng được với nhau.
   Ở đây gửi thêm bản sao của mỗi ứng viên .local với IP LAN thật của máy. */
function lanIps() {
  try {
    const raw = NA.getLanIps ? NA.getLanIps() : '';
    return String(raw || '').split(',').map(x => x.trim())
      .filter(ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip));
  } catch (e) { return []; }
}
function extraCandidates(evt) {
  const c = evt && evt.candidate;
  if (!c || !c.candidate) return [];
  const parts = c.candidate.split(' ');
  if (parts.length < 8 || parts[7] !== 'host' || !/\.local$/i.test(parts[4])) return [];
  return lanIps().map(ip => {
    const q = parts.slice(); q[4] = ip;
    const obj = { candidate: q.join(' '), sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment };
    return { candidate: Object.assign({ toJSON() { return obj; } }, obj) };
  });
}
(function patchPeerConnection() {
  const PC = window.RTCPeerConnection; if (!PC) return;
  const d = Object.getOwnPropertyDescriptor(PC.prototype, 'onicecandidate');
  if (!d || !d.set) return;
  Object.defineProperty(PC.prototype, 'onicecandidate', {
    configurable: true, enumerable: d.enumerable,
    get() { return d.get.call(this); },
    set(h) {
      if (typeof h !== 'function') return d.set.call(this, h);
      d.set.call(this, function (evt) {
        h.call(this, evt);
        try { extraCandidates(evt).forEach(e => h.call(this, e)); } catch (er) { }
      });
    }
  });
})();

const S = {
  set: loadSettings(),
  keys: null, pubRaw: null, myNum: '', mySafety: '',
  peer: null, online: false,
  contacts: new Map(),
  cur: null,
  call: null,
  picking: false,
  reconnectTimer: null
};

/* ---------------- tiện ích ---------------- */
const $ = id => document.getElementById(id);
const enc = new TextEncoder();
function b64(buf) { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(s) { const b = atob(s); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
function rid(n = 16) { const a = crypto.getRandomValues(new Uint8Array(n)); return Array.from(a, x => x.toString(16).padStart(2, '0')).join(''); }
function fmtNum(n) { return n ? n.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3') : ''; }
function cleanNum(s) { return (s || '').replace(/\D/g, ''); }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function hhmm(t) { const d = new Date(t); return d.getHours().toString().padStart(2, '0') + ':' + d.getMinutes().toString().padStart(2, '0'); }
function fmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
let toastT;
function toast(t, ms = 2600) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => e.style.display = 'none', ms); }

function loadSettings() {
  const d = { keep: false, ttl: 0, panic: false, onlyKnown: false, turnUrl: '', turnUser: '', turnPass: '', turnApi: '' };
  try { return Object.assign(d, JSON.parse(localStorage.getItem('goian_set') || '{}')); } catch (e) { return d; }
}
function storeSettings() { try { localStorage.setItem('goian_set', JSON.stringify(S.set)); } catch (e) { } }

/* ---------------- danh tính & số ảo ---------------- */
async function hashBytes(raw) { return new Uint8Array(await crypto.subtle.digest('SHA-256', raw)); }
async function numFromPub(raw) {
  const h = await hashBytes(raw);
  let n = 0n;
  for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(h[i]);
  return '0' + (n % 1000000000n).toString().padStart(9, '0');
}
async function safetyFromPub(raw) {
  const h = await hashBytes(raw);
  const hex = Array.from(h.slice(8, 20), x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{4}/g).join(' ');
}
async function safetyPair(a, b) { // mã an toàn chung của 2 bên (giống nhau ở cả 2 máy)
  const [x, y] = [a, b].sort();
  const h = await hashBytes(enc.encode(x + '|' + y));
  return Array.from(h.slice(0, 6), v => (v % 100).toString().padStart(2, '0')).join(' ');
}

async function loadOrCreateIdentity(forceNew) {
  let kp = null;
  if (S.set.keep && !forceNew) {
    try {
      const st = JSON.parse(localStorage.getItem('goian_id') || 'null');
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
  S.myNum = await numFromPub(S.pubRaw);
  S.mySafety = await safetyFromPub(S.pubRaw);
  if (S.set.keep) await persistIdentity(); else { try { localStorage.removeItem('goian_id'); } catch (e) { } }
}
async function persistIdentity() {
  try {
    const priv = await crypto.subtle.exportKey('jwk', S.keys.privateKey);
    const pub = await crypto.subtle.exportKey('jwk', S.keys.publicKey);
    localStorage.setItem('goian_id', JSON.stringify({ priv, pub }));
  } catch (e) { }
}
async function signText(t) { return b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, S.keys.privateKey, enc.encode(t))); }

/* ---------------- máy chủ chuyển tiếp ---------------- */
// Link lấy TURN gắn sẵn trong app (người dùng không phải cài). Để trống = không có TURN riêng.
const BUILTIN_TURN_API = '';
async function fetchTurnList(url) {
  const r = await Promise.race([fetch(url, { cache: 'no-store' }), sleep(6000).then(() => { throw new Error('timeout'); })]);
  const arr = await r.json();
  return Array.isArray(arr) ? arr.filter(x => x && x.urls) : [];
}
async function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  if (S.set.turnUrl && S.set.turnUser) {
    const urls = S.set.turnUrl.split(/[\s,]+/).filter(Boolean);
    list.push({ urls, username: S.set.turnUser, credential: S.set.turnPass });
  }
  for (const u of [S.set.turnApi, BUILTIN_TURN_API]) {
    if (!u) continue;
    try { (await fetchTurnList(u)).forEach(x => list.push(x)); }
    catch (e) { if (u === S.set.turnApi) toast('Không lấy được TURN từ link đã nhập'); }
  }
  S.hasTurn = list.length > 1;
  return list;
}

/* ---------------- kết nối tổng đài ---------------- */
async function startPeer() {
  if (S.peer) { try { S.peer.destroy(); } catch (e) { } }
  setMyStatus('wait', 'Đang kết nối…');
  const ice = await iceServers();
  const p = new Peer(PREFIX + S.myNum, Object.assign({ debug: 0, config: { iceServers: ice, sdpSemantics: 'unified-plan' } }, window.GOIAN_SRV || {}));
  S.peer = p;
  hookRelay(p);
  p.on('open', () => { S.online = true; setMyStatus('on', 'Trực tuyến · sẵn sàng nghe gọi'); });
  p.on('connection', c => { if (S.peer === p) acceptIncomingConn(c); });
  p.on('call', mc => { if (S.peer === p) onIncomingCall(mc); });
  p.on('disconnected', () => {
    if (S.peer !== p || p.destroyed) return;
    S.online = false; setMyStatus('wait', 'Mất kết nối tổng đài, đang nối lại…');
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = setTimeout(() => { try { if (!p.destroyed) p.reconnect(); } catch (e) { } }, 2500);
  });
  p.on('error', async e => {
    if (S.peer !== p) return;
    const t = e.type;
    if (t === 'peer-unavailable') {
      const m = /goian-v1-(\d+)/.exec(e.message || '');
      const num = m ? m[1] : '';
      const c = num && S.contacts.get(num);
      if (c) {
        if (c.rl && !linkReady(c.rl)) dropRelay(c);
        if (!ready(c)) {
          c.connecting = false; c.waiters.splice(0).forEach(f => { clearTimeout(f.__t); f(false); });
          toast(fmtNum(num) + ' hiện không trực tuyến');
          if (S.call && S.call.c === c) endCall('Người kia không trực tuyến');
        }
      }
      render();
    } else if (t === 'unavailable-id') {
      if (S.set.keep) { setMyStatus('off', 'Số này đang mở ở máy khác. Thử lại sau…'); setTimeout(() => S.peer === p && startPeer(), 8000); }
      else { await loadOrCreateIdentity(true); showMyNum(); startPeer(); }
    } else if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') {
      S.online = false; setMyStatus('off', 'Không có mạng / không tới được tổng đài. Đang thử lại…');
      clearTimeout(S.reconnectTimer);
      S.reconnectTimer = setTimeout(() => { if (S.peer === p) { if (p.destroyed) startPeer(); else try { p.reconnect(); } catch (er) { startPeer(); } } }, 5000);
    } else if (t === 'browser-incompatible') {
      setMyStatus('off', 'WebView quá cũ, hãy cập nhật "Android System WebView" trên CH Play');
    }
  });
}
function setMyStatus(cls, t) { $('mydot').className = 'dot ' + cls; $('mystat').textContent = t; }
function showMyNum() { $('mynum').textContent = fmtNum(S.myNum); $('mySafety').textContent = S.mySafety; }
window.addEventListener('online', () => { if (S.peer && (S.peer.disconnected || S.peer.destroyed)) startPeer(); });

/* ---------------- đường chuyển tiếp qua tổng đài (khi 2 máy không nối thẳng được) ----------------
   Gói tin đi qua máy chủ tổng đài nhưng được mã hóa AES-256-GCM bằng khóa ECDH chỉ 2 máy biết.
   Máy chủ không đọc được, không lưu lại. */
const RELAY_CID = 'goian-relay';
const RELAY_CHUNK = 24 * 1024;
const RELAY_MAX_FILE = 8 * 1024 * 1024;
class RelayLink {
  constructor(num, out) { this.num = num; this.peer = PREFIX + num; this.relay = true; this.open = true; this._out = out; this.sid = rid(6); this.rsid = ''; this.h = {}; }
  on(e, f) { (this.h[e] = this.h[e] || []).push(f); }
  emit(e, a) { (this.h[e] || []).forEach(f => { try { f(a); } catch (er) { console.warn(er); } }); }
  send(o) { return relayWire(this.num, { s: this.sid, d: o }); }
  close() { if (!this.open) return; this.open = false; relayWire(this.num, { s: this.sid, bye: 1 }); this.emit('close'); }
}
function relayWire(num, env) {
  const p = S.peer;
  if (!p || !p.socket || !S.online) return false;
  try { p.socket.send({ type: 'CANDIDATE', dst: PREFIX + num, payload: { connectionId: RELAY_CID, type: 'data', gr: env } }); return true; }
  catch (e) { return false; }
}
function hookRelay(p) {
  if (!p.socket || !p.socket.on) return;
  p.socket.on('message', m => {
    if (S.peer !== p || !m || m.type !== 'CANDIDATE' || !m.payload || !m.payload.gr) return;
    try { p._lostMessages && p._lostMessages.delete(RELAY_CID); } catch (e) { }
    const src = String(m.src || '');
    if (!src.startsWith(PREFIX)) return;
    onRelayEnvelope(src.slice(PREFIX.length), m.payload.gr);
  });
}
function onRelayEnvelope(num, env) {
  if (!/^0\d{9}$/.test(num) || num === S.myNum || !env || typeof env !== 'object') return;
  let c = S.contacts.get(num);
  if (env.bye) { if (c && c.rl && c.rl.rsid === env.s) dropRelay(c); return; }
  if (!c || !c.rl) {
    if (S.set.onlyKnown && !(c && c.known)) return;
    c = contact(num);
    setupLink(c, new RelayLink(num, false));
  }
  const rl = c.rl;
  if (rl.rsid && env.s !== rl.rsid) {
    // máy kia vừa mở lại app → xác thực lại từ đầu
    rl.verified = rl.peerOk = false; rl.key = null; rl._chal = rid(16); rl.dh = null;
    rl.rsid = env.s; sendChal(rl); render();
  }
  rl.rsid = env.s;
  onData(c, rl, env.d).catch(er => console.warn(er));
}
function dropRelay(c) { const rl = c.rl; if (!rl) return; c.rl = null; rl.open = false; rl.emit('close'); }

async function encObj(link, o) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, link.key, enc.encode(JSON.stringify(o)));
  return { t: 'enc', iv: b64(iv), ct: b64(ct) };
}
async function decObj(link, d) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(d.iv) }, link.key, unb64(d.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

/* ---------------- danh bạ tạm (RAM) ---------------- */
function contact(num) {
  let c = S.contacts.get(num);
  if (!c) {
    c = { num, alias: '', conn: null, rl: null, pub: null, safety: '', msgs: [], unread: 0, queue: [], waiters: [], connecting: false, known: false, last: Date.now(), parts: {} };
    S.contacts.set(num, c);
  }
  return c;
}
const linkReady = l => !!(l && l.open && l.verified && l.peerOk && (!l.relay || l.key));
const ready = c => linkReady(c.conn) || linkReady(c.rl);
const direct = c => linkReady(c.conn);

function acceptIncomingConn(conn) {
  const num = conn.peer.startsWith(PREFIX) ? conn.peer.slice(PREFIX.length) : '';
  if (!/^0\d{9}$/.test(num) || num === S.myNum) { conn.close(); return; }
  const exist = S.contacts.get(num);
  if (S.set.onlyKnown && !(exist && exist.known)) { setTimeout(() => conn.close(), 300); return; }
  setupLink(contact(num), conn, false);
}

function sendChal(link) { try { link.send({ t: 'chal', n: link._chal }); } catch (e) { } }

function setupLink(c, link, outgoing) {
  link._out = outgoing;
  link._chal = rid(16);
  link.verified = false; link.peerOk = false;
  if (link.relay) {
    c.rl = link;
    link.on('close', () => { if (c.rl === link) c.rl = null; afterLinkLoss(c); });
    sendChal(link);
    render();
    return;
  }
  // Hai bên cùng nối nhau một lúc: giữ kết nối do số nhỏ hơn khởi tạo
  if (c.conn && c.conn !== link && c.conn.open) {
    const initOld = c.conn._out ? S.myNum : c.num;
    const initNew = outgoing ? S.myNum : c.num;
    if (!(initNew < initOld)) { setTimeout(() => { try { link.close(); } catch (e) { } }, 1500); return; }
    const old = c.conn; c.conn = null; setTimeout(() => { try { old.close(); } catch (e) { } }, 1500);
  }
  c.conn = link;
  link.on('open', () => sendChal(link));
  if (link.open) sendChal(link);
  link.on('data', d => onData(c, link, d).catch(err => console.warn(err)));
  link.on('close', () => { if (c.conn !== link) return; c.conn = null; afterLinkLoss(c); });
  link.on('error', () => { });
  render();
}
function afterLinkLoss(c) {
  if (!ready(c)) {
    c.connecting = false;
    if (S.call && S.call.c === c && S.call.state !== 'ended') endCall('Mất kết nối với người kia');
  }
  render();
}

function ensureConn(c, timeout = 20000) {
  return new Promise(resolve => {
    if (ready(c)) return resolve(true);
    if (!S.peer || !S.online) { toast('Chưa kết nối được tổng đài, kiểm tra mạng'); return resolve(false); }
    c.waiters.push(resolve);
    resolve.__t = setTimeout(() => {
      const i = c.waiters.indexOf(resolve);
      if (i >= 0) { c.waiters.splice(i, 1); resolve(false); }
      if (!ready(c)) { c.connecting = false; render(); toast('Không nối được với ' + fmtNum(c.num) + '. Người kia cần đang mở app.', 4000); }
    }, timeout);
    c.connecting = true;
    // đường chuyển tiếp qua tổng đài: luôn mở ngay để tin nhắn đi được trong vài giây
    if (!c.rl || !c.rl.open) setupLink(c, new RelayLink(c.num, true));
    else if (!linkReady(c.rl)) sendChal(c.rl);
    // đường đi thẳng (nhanh hơn, cần cho cuộc gọi)
    if (!c.conn || (!c.conn.open && !c.conn._pending)) {
      const conn = S.peer.connect(PREFIX + c.num, { reliable: true, serialization: 'binary' });
      if (conn) { conn._pending = true; conn.on('open', () => conn._pending = false); setTimeout(() => conn._pending = false, 20000); setupLink(c, conn, true); }
    }
    render();
  });
}
function flushReady(c) {
  if (!ready(c)) return;
  c.connecting = false;
  c.waiters.splice(0).forEach(f => { clearTimeout(f.__t); f(true); });
  const q = c.queue.splice(0);
  q.forEach(o => rawSend(c, o));
  render();
}
async function rawSend(c, o) {
  if (direct(c)) { try { c.conn.send(o); return true; } catch (e) { } }
  const rl = c.rl;
  if (!linkReady(rl)) return false;
  if (o.t === 'file') {
    if (o.size > RELAY_MAX_FILE) { toast('Mạng hai bên không nối thẳng được: chỉ gửi được file dưới 8 MB'); return false; }
    const bytes = new Uint8Array(o.data);
    const n = Math.max(1, Math.ceil(bytes.length / RELAY_CHUNK));
    for (let i = 0; i < n; i++) {
      const part = { t: 'fpart', id: o.id, i, n, name: o.name, mime: o.mime, size: o.size, ttl: o.ttl, b: b64(bytes.subarray(i * RELAY_CHUNK, (i + 1) * RELAY_CHUNK)) };
      if (!rl.send(await encObj(rl, part))) return false;
      if (i % 8 === 7) await sleep(40);
    }
    return true;
  }
  return rl.send(await encObj(rl, o));
}
async function sendTo(c, o) {
  if (ready(c)) return rawSend(c, o);
  c.queue.push(o);
  return ensureConn(c);
}

/* ---------------- xử lý dữ liệu đến ---------------- */
async function onData(c, link, d) {
  if (!d || typeof d !== 'object') return;
  if (link !== c.conn && link !== c.rl) return;
  switch (d.t) {
    case 'chal': {
      if (typeof d.n !== 'string' || d.n.length > 64) return;
      if (!link.dh) link.dh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
      const dh = b64(await crypto.subtle.exportKey('raw', link.dh.publicKey));
      const sig = await signText(d.n + '|' + S.myNum + '|' + c.num + '|' + dh);
      link.send({ t: 'auth', pub: b64(S.pubRaw), dh, sig });
      return;
    }
    case 'auth': {
      try {
        const raw = unb64(d.pub);
        if ((await numFromPub(raw)) !== c.num) throw new Error('num');
        const key = await crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(d.sig), enc.encode(link._chal + '|' + c.num + '|' + S.myNum + '|' + d.dh));
        if (!ok) throw new Error('sig');
        if (!link.dh) link.dh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
        const theirDh = await crypto.subtle.importKey('raw', unb64(d.dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
        link.key = await crypto.subtle.deriveKey({ name: 'ECDH', public: theirDh }, link.dh.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        if (c.pub && c.pub !== d.pub) sysMsg(c, '⚠️ Khóa của số này đã thay đổi (họ đã đổi máy hoặc cài lại app). Hãy so lại mã an toàn.');
        c.pub = d.pub; link.verified = true;
        c.safety = await safetyPair(b64(S.pubRaw), d.pub);
        link.send({ t: 'ok' });
        flushReady(c);
      } catch (e) {
        toast('⚠️ Kết nối từ ' + fmtNum(c.num) + ' không xác thực được — đã chặn');
        if (link.relay) dropRelay(c); else { try { link.close(); } catch (er) { } }
      }
      return;
    }
    case 'ok': link.peerOk = true; flushReady(c); return;
  }
  if (!link.verified) return; // chưa xác thực thì bỏ qua mọi thứ khác
  if (d.t === 'enc') {
    if (!link.key) return;
    try { d = await decObj(link, d); } catch (e) { return; }
    if (!d || typeof d !== 'object') return;
  } else if (link.relay) return; // qua tổng đài thì bắt buộc phải mã hóa
  c.last = Date.now();
  switch (d.t) {
    case 'msg': {
      if (typeof d.text !== 'string') return;
      if (c.msgs.some(x => x.id === String(d.id))) { rawSend(c, { t: 'ack', id: String(d.id) }); return; }
      const m = { id: String(d.id), from: 'them', text: d.text.slice(0, 20000), ts: Date.now(), ttl: +d.ttl || 0 };
      addMsg(c, m);
      rawSend(c, { t: 'ack', id: m.id });
      notifyMsg(c, d.text);
      return;
    }
    case 'file': {
      if (!(d.data instanceof ArrayBuffer) && !(d.data && d.data.byteLength !== undefined)) return;
      gotFile(c, d.id, d.name, d.mime, d.data, d.ttl);
      return;
    }
    case 'fpart': {
      const id = String(d.id), n = Math.min(+d.n || 0, 1000), i = +d.i;
      if (!(n > 0) || !(i >= 0 && i < n)) return;
      const P = c.parts[id] || (c.parts[id] = { got: 0, arr: new Array(n), t: setTimeout(() => delete c.parts[id], 120000) });
      if (!P.arr[i]) { P.arr[i] = unb64(String(d.b)); P.got++; }
      if (P.got === n) { clearTimeout(P.t); delete c.parts[id]; gotFile(c, id, d.name, d.mime, new Blob(P.arr), d.ttl); }
      return;
    }
    case 'ack': { const m = c.msgs.find(x => x.id === d.id); if (m) { m.ok = true; m.fail = false; if (S.cur === c) renderMsgs(); } return; }
    case 'del': delMsg(c, String(d.id)); return;
    case 'clear': clearChat(c, false); sysMsg(c, 'Người kia đã xóa cuộc trò chuyện ở cả hai máy'); return;
    case 'reject': if (S.call && S.call.c === c) endCall('Người kia từ chối cuộc gọi'); return;
    case 'busy': if (S.call && S.call.c === c) endCall('Người kia đang bận'); return;
    case 'hangup': if (S.call && S.call.c === c) endCall('Cuộc gọi đã kết thúc'); return;
    case 'cam': if (S.call && S.call.c === c) { S.call.remoteCam = !!d.on; updateCallUI(); } return;
  }
}
function gotFile(c, id, name, mime, data, ttl) {
  id = String(id);
  if (c.msgs.some(x => x.id === id)) return;
  const blob = data instanceof Blob ? new Blob([data], { type: String(mime || 'application/octet-stream') }) : new Blob([data], { type: String(mime || 'application/octet-stream') });
  const m = { id, from: 'them', file: { name: String(name || 'file'), mime: blob.type, size: blob.size, url: URL.createObjectURL(blob), blob }, ts: Date.now(), ttl: +ttl || 0 };
  addMsg(c, m);
  rawSend(c, { t: 'ack', id });
  notifyMsg(c, '📎 ' + m.file.name);
}

/* ---------------- tin nhắn ---------------- */
function addMsg(c, m) {
  c.msgs.push(m);
  if (c.msgs.length > 500) { const old = c.msgs.shift(); if (old.file && old.file.url) URL.revokeObjectURL(old.file.url); }
  if (m.ttl > 0) setTimeout(() => delMsg(c, m.id), m.ttl * 1000);
  if (S.cur !== c && m.from === 'them') c.unread++;
  if (S.cur === c) renderMsgs(); else render();
}
function sysMsg(c, text) { c.msgs.push({ id: rid(6), from: 'sys', text, ts: Date.now() }); if (S.cur === c) renderMsgs(); }
function delMsg(c, id) {
  const i = c.msgs.findIndex(x => x.id === id);
  if (i < 0) return;
  const m = c.msgs[i];
  if (m.file && m.file.url) URL.revokeObjectURL(m.file.url);
  if (m.file) m.file.blob = null;
  m.text = ''; c.msgs.splice(i, 1);
  if (S.cur === c) renderMsgs(); else render();
}
function clearChat(c, tellPeer) {
  c.msgs.forEach(m => { if (m.file && m.file.url) URL.revokeObjectURL(m.file.url); if (m.file) m.file.blob = null; m.text = ''; });
  c.msgs = []; c.unread = 0;
  if (tellPeer) sendTo(c, { t: 'clear' });
  if (S.cur === c) renderMsgs(); render();
}
function notifyMsg(c, text) {
  if (S.cur === c && NA.isForeground()) return;
  NA.vibrate(120);
  NA.notify('Gọi Ẩn', 'Tin nhắn mới từ ' + (c.alias || fmtNum(c.num)), false);
}

async function sendText() {
  const ta = $('txt'); const text = ta.value.trim();
  const c = S.cur; if (!text || !c) return;
  ta.value = ''; autoGrow();
  const m = { id: rid(8), from: 'me', text, ts: Date.now(), ttl: S.set.ttl };
  addMsg(c, m);
  const ok = await sendTo(c, { t: 'msg', id: m.id, text, ttl: S.set.ttl });
  if (!ok && !ready(c)) { m.fail = true; renderMsgs(); }
}
function pickFile() { S.picking = true; $('fileIn').value = ''; $('fileIn').click(); setTimeout(() => S.picking = false, 60000); }
$('fileIn').addEventListener('change', async e => {
  S.picking = false;
  const c = S.cur; if (!c) return;
  for (const f of Array.from(e.target.files || [])) {
    if (f.size > MAX_FILE) { toast(f.name + ' quá lớn (tối đa 50 MB)'); continue; }
    const buf = await f.arrayBuffer();
    const blob = new Blob([buf], { type: f.type || 'application/octet-stream' });
    const m = { id: rid(8), from: 'me', file: { name: f.name, mime: blob.type, size: f.size, url: URL.createObjectURL(blob), blob }, ts: Date.now(), ttl: S.set.ttl };
    addMsg(c, m);
    toast('Đang gửi ' + f.name + '…');
    const ok = await sendTo(c, { t: 'file', id: m.id, name: f.name, mime: blob.type, size: f.size, data: buf, ttl: S.set.ttl });
    if (!ok && !ready(c)) { m.fail = true; renderMsgs(); }
  }
  e.target.value = '';
});
async function saveFileOut(cnum, id) {
  const c = S.contacts.get(cnum); const m = c && c.msgs.find(x => x.id === id);
  if (!m || !m.file || !m.file.blob) return;
  ask('Lưu file ra máy?', 'File sẽ nằm trong thư mục Download/GoiAn của điện thoại và KHÔNG tự xóa khi thoát app. Chỉ lưu nếu thật cần.', [
    ['Hủy', ''], ['Lưu', 'g', async () => {
      const buf = await m.file.blob.arrayBuffer();
      toast(NA.saveFile(m.file.name, m.file.mime, b64(buf)), 4000);
    }]
  ]);
}
function viewImg(url) { const v = $('viewer'); v.innerHTML = '<img src="' + url + '">'; v.classList.add('on'); }

/* ---------------- giao diện ---------------- */
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id)); }
function render() {
  const list = $('list');
  const arr = Array.from(S.contacts.values()).filter(c => c.known || c.msgs.length).sort((a, b) => b.last - a.last);
  if (!arr.length) list.innerHTML = '<div class="empty">Chưa có cuộc trò chuyện nào.<br>Gửi số ảo của bạn cho người kia, hoặc nhập số của họ ở trên.</div>';
  else list.innerHTML = arr.map(c => {
    const last = c.msgs.filter(m => m.from !== 'sys').slice(-1)[0];
    const prev = last ? (last.from === 'me' ? 'Bạn: ' : '') + (last.file ? '📎 ' + last.file.name : last.text) : (ready(c) ? 'Đã kết nối' : '');
    return '<div class="item" onclick="openChat(\'' + c.num + '\')"><div class="av">' + (c.alias ? esc(c.alias[0].toUpperCase()) : '#') +
      '<span class="dot ' + (ready(c) ? 'on' : (c.connecting ? 'wait' : '')) + '"></span></div><div class="it"><b>' + esc(c.alias || fmtNum(c.num)) + '</b><small>' + esc(prev) + '</small></div>' +
      (c.unread ? '<span class="badge">' + c.unread + '</span>' : '') + '</div>';
  }).join('');
  if (S.cur) renderChatHead();
}
function renderChatHead() {
  const c = S.cur;
  $('cname').textContent = c.alias || fmtNum(c.num);
  const r = ready(c);
  $('cdot').className = 'dot ' + (r ? 'on' : (c.connecting ? 'wait' : ''));
  $('cstat').textContent = r ? (direct(c) ? '✅ Đã xác thực · mã hóa đầu-cuối · nối thẳng' : '✅ Đã xác thực · mã hóa đầu-cuối · qua tổng đài') : (c.connecting ? 'Đang kết nối…' : 'Chưa kết nối (sẽ kết nối khi gửi)');
}
function renderMsgs() {
  const c = S.cur; if (!c) return;
  const box = $('msgs');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  if (!c.msgs.length) box.innerHTML = '<div class="m sys">Tin nhắn chỉ lưu trong RAM của hai máy.<br>Thoát app là mất.' + (S.set.ttl ? '<br>⏱ Tự xóa sau ' + ttlText(S.set.ttl) : '') + '</div>';
  else box.innerHTML = c.msgs.map(m => {
    if (m.from === 'sys') return '<div class="m sys">' + esc(m.text) + '</div>';
    let inner;
    if (m.file) {
      const f = m.file;
      if (f.mime.startsWith('image/')) inner = '<img src="' + f.url + '" onclick="viewImg(\'' + f.url + '\')">';
      else if (f.mime.startsWith('video/')) inner = '<video src="' + f.url + '" controls playsinline></video>';
      else if (f.mime.startsWith('audio/')) inner = '<audio src="' + f.url + '" controls style="max-width:220px"></audio>';
      else inner = '<div class="fl">📄 <div style="flex:1;min-width:0"><div style="overflow:hidden;text-overflow:ellipsis">' + esc(f.name) + '</div><small>' + fmtSize(f.size) + '</small></div></div>';
      if (m.from === 'them') inner += '<div class="fl" style="margin-top:6px"><button onclick="saveFileOut(\'' + c.num + '\',\'' + m.id + '\')">💾 Lưu ra máy</button></div>';
    } else inner = esc(m.text);
    const st = m.from === 'me' ? (m.fail ? ' ❗' : (m.ok ? ' ✓✓' : ' ✓')) : '';
    return '<div class="m ' + m.from + '" oncontextmenu="msgMenu(\'' + m.id + '\');return false">' + inner + '<div class="meta">' + (m.ttl ? '⏱ ' : '') + hhmm(m.ts) + st + '</div></div>';
  }).join('');
  if (atBottom || true) box.scrollTop = box.scrollHeight;
}
function ttlText(s) { return s >= 3600 ? s / 3600 + ' giờ' : s >= 60 ? s / 60 + ' phút' : s + ' giây'; }

function openChat(num) {
  const c = contact(num); c.known = true; c.unread = 0; c.last = Date.now();
  S.cur = c; show('chat'); renderChatHead(); renderMsgs(); render();
  if (!ready(c)) ensureConn(c);
}
function goHome() { S.cur = null; show('home'); render(); }
function dialAction(kind) {
  const num = cleanNum($('dialIn').value);
  if (!/^0\d{9}$/.test(num)) { toast('Số ảo gồm 10 chữ số, bắt đầu bằng 0'); return; }
  if (num === S.myNum) { toast('Đây là số của chính bạn'); return; }
  $('dialIn').value = '';
  openChat(num);
  if (kind === 'voice') startCall(false);
  if (kind === 'video') startCall(true);
}
$('dialIn').addEventListener('input', e => { const v = cleanNum(e.target.value).slice(0, 10); e.target.value = fmtNum(v) || v; });
const ta = $('txt');
function autoGrow() { ta.style.height = 'auto'; ta.style.height = Math.min(110, ta.scrollHeight) + 'px'; }
ta.addEventListener('input', autoGrow);

function copyNum() { if (!S.myNum) return; NA.copy(S.myNum); toast('Đã sao chép số ' + fmtNum(S.myNum)); }

function msgMenu(id) {
  const c = S.cur; const m = c && c.msgs.find(x => x.id === id); if (!m) return;
  const btns = [['Đóng', '']];
  if (m.text) btns.push(['Sao chép', '', () => { NA.copy(m.text); toast('Đã sao chép'); }]);
  if (m.from === 'me') btns.push(['Thu hồi 2 bên', 'r', () => { delMsg(c, id); sendTo(c, { t: 'del', id }); }]);
  else btns.push(['Xóa', 'r', () => delMsg(c, id)]);
  ask('Tin nhắn', '', btns);
}
function chatMenu() {
  const c = S.cur; if (!c) return;
  ask('Tùy chọn', '', [
    ['Đặt tên tạm', '', () => {
      ask('Tên gợi nhớ', 'Chỉ lưu trong RAM, thoát app là mất.', [['Hủy', ''], ['Lưu', 'g', () => { c.alias = ($('askIn').value || '').trim().slice(0, 30); render(); }]], c.alias);
    }],
    ['Xóa chat 2 bên', 'r', () => ask('Xóa cuộc trò chuyện?', 'Toàn bộ tin nhắn và file sẽ bị xóa ở cả máy bạn và máy người kia.', [['Hủy', ''], ['Xóa', 'r', () => clearChat(c, true)]])],
    ['Đóng', '']
  ]);
}
function showPeerInfo() {
  const c = S.cur; if (!c) return;
  ask('Thông tin bảo mật', ready(c)
    ? 'Số: ' + fmtNum(c.num) + '\n\nMã an toàn của cuộc trò chuyện:\n' + c.safety + '\n\nGọi cho người kia và so mã này. Nếu hai máy hiện cùng một mã thì không có ai đứng giữa nghe lén.'
    : 'Chưa kết nối với ' + fmtNum(c.num) + '. Người kia cần đang mở app.', [['Đóng', '']]);
}

/* modal hỏi/đáp */
function ask(title, text, buttons, inputVal) {
  $('mt').textContent = title; $('mp').textContent = text; $('mp').style.display = text ? 'block' : 'none';
  $('mx').innerHTML = inputVal !== undefined ? '<input id="askIn" style="margin-bottom:12px">' : '';
  if (inputVal !== undefined) $('askIn').value = inputVal || '';
  const mb = $('mb'); mb.innerHTML = '';
  mb.style.flexWrap = buttons.length > 2 ? 'wrap' : 'nowrap';
  buttons.forEach(([label, cls, fn]) => {
    const b = document.createElement('button'); b.className = 'btn ' + (cls || ''); b.textContent = label;
    if (buttons.length > 2) b.style.flexBasis = '100%';
    b.onclick = () => { $('modal').classList.remove('on'); fn && fn(); };
    mb.appendChild(b);
  });
  $('modal').classList.add('on');
}

/* ---------------- cài đặt ---------------- */
function openSettings() {
  $('tgKeep').classList.toggle('on', S.set.keep);
  $('tgPanic').classList.toggle('on', S.set.panic);
  $('tgOnlyKnown').classList.toggle('on', S.set.onlyKnown);
  $('selTtl').value = String(S.set.ttl);
  $('turnApi').value = S.set.turnApi || ''; $('turnUrl').value = S.set.turnUrl; $('turnUser').value = S.set.turnUser; $('turnPass').value = S.set.turnPass;
  show('settings');
}
function closeSettings() { show(S.cur ? 'chat' : 'home'); if (S.cur) renderMsgs(); }
function saveSetting(k, v) { S.set[k] = v; storeSettings(); }
function toggleSetting(k) { S.set[k] = !S.set[k]; storeSettings(); openSettings(); }
async function toggleKeep() {
  S.set.keep = !S.set.keep; storeSettings();
  if (S.set.keep) { await persistIdentity(); toast('Số ' + fmtNum(S.myNum) + ' sẽ được giữ đến khi gỡ app'); }
  else { try { localStorage.removeItem('goian_id'); } catch (e) { } toast('Lần mở app sau sẽ có số mới'); }
  openSettings();
}
function saveTurn() {
  S.set.turnApi = $('turnApi').value.trim(); S.set.turnUrl = $('turnUrl').value.trim(); S.set.turnUser = $('turnUser').value.trim(); S.set.turnPass = $('turnPass').value.trim();
  storeSettings(); toast('Đã lưu, đang kết nối lại…');
  closeAllConns(); startPeer();
}

function closeAllConns() {
  S.contacts.forEach(c => {
    if (c.conn) { try { c.conn.close(); } catch (e) { } }
    if (c.rl) { try { c.rl.close(); } catch (e) { } }
    c.conn = null; c.rl = null;
  });
}
function confirmNewNumber() {
  if (S.call) { toast('Đang trong cuộc gọi'); return; }
  ask('Đổi sang số ảo mới?', 'Số hiện tại sẽ bị hủy vĩnh viễn, mọi cuộc trò chuyện trong phiên này bị xóa.', [['Hủy', ''], ['Đổi số', 'r', async () => {
    S.contacts.forEach(c => clearChat(c, false));
    closeAllConns(); S.contacts.clear(); S.cur = null;
    await loadOrCreateIdentity(true); showMyNum(); render(); startPeer();
    toast('Số mới: ' + fmtNum(S.myNum));
  }]]);
}
function wipeAll() {
  if (S.call) endCall('', true);
  S.contacts.forEach(c => { c.msgs.forEach(m => { if (m.file && m.file.url) URL.revokeObjectURL(m.file.url); m.text = ''; if (m.file) m.file.blob = null; }); c.msgs = []; c.queue = []; });
  closeAllConns(); S.contacts.clear();
  try { S.peer && S.peer.destroy(); } catch (e) { }
  if (!S.set.keep) { try { localStorage.removeItem('goian_id'); } catch (e) { } }
  S.keys = null; S.pubRaw = null;
  document.body.innerHTML = '';
  NA.exitApp();
}
function confirmExit() {
  ask('Thoát & xóa sạch?', 'Toàn bộ tin nhắn, file, cuộc gọi trong phiên sẽ bị xóa khỏi RAM và app tắt hẳn.' + (S.set.keep ? '' : '\nSố ảo hiện tại cũng bị hủy.'), [['Hủy', ''], ['Thoát & xóa', 'r', wipeAll]]);
}
window.handleBack = function () {
  if ($('viewer').classList.contains('on')) { $('viewer').classList.remove('on'); return true; }
  if ($('modal').classList.contains('on')) { $('modal').classList.remove('on'); return true; }
  if (S.call) return true;
  if ($('settings').classList.contains('on')) { closeSettings(); return true; }
  if (S.cur) { goHome(); return true; }
  return false;
};
window.onAppForeground = function () { if (S.cur) { S.cur.unread = 0; renderMsgs(); } render(); if (S.peer && S.peer.destroyed) startPeer(); };
window.onAppBackground = function () { if (S.set.panic && !S.picking && !S.call) wipeAll(); };

/* ---------------- cuộc gọi ---------------- */
let ringCtx = null, ringTimer = null;
function ring(kind) { // 'in' chuông đến, 'out' tút chờ
  stopRing();
  try {
    ringCtx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      if (!ringCtx) return;
      const o = ringCtx.createOscillator(), g = ringCtx.createGain();
      o.frequency.value = kind === 'in' ? 880 : 425; o.connect(g); g.connect(ringCtx.destination);
      const t = ringCtx.currentTime, len = kind === 'in' ? 0.9 : 1.2;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(kind === 'in' ? 0.5 : 0.15, t + 0.03);
      g.gain.setValueAtTime(kind === 'in' ? 0.5 : 0.15, t + len - 0.05); g.gain.linearRampToValueAtTime(0, t + len);
      o.start(t); o.stop(t + len);
      if (kind === 'in') NA.vibrate(700);
    };
    beep(); ringTimer = setInterval(beep, kind === 'in' ? 2000 : 4000);
  } catch (e) { }
}
function stopRing() { clearInterval(ringTimer); ringTimer = null; if (ringCtx) { try { ringCtx.close(); } catch (e) { } ringCtx = null; } }

async function getMedia(video, facing = 'user') {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: video ? { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : false
  });
}

async function startCall(video) {
  const c = S.cur; if (!c) return;
  if (S.call) { toast('Đang có cuộc gọi khác'); return; }
  S.call = { c, video, dir: 'out', state: 'connecting', muted: false, camOff: false, speaker: video, facing: 'user', remoteCam: video };
  showCall(); updateCallUI();
  let stream;
  try { stream = await getMedia(video); }
  catch (e) { endCall('Không mở được ' + (video ? 'camera/micro' : 'micro') + ' — hãy cấp quyền cho app'); return; }
  if (!S.call || S.call.c !== c) { stream.getTracks().forEach(t => t.stop()); return; }
  S.call.stream = stream; attachLocal();
  NA.setCallMode(true); NA.setSpeaker(video);
  const ok = await ensureConn(c, 20000);
  if (!S.call || S.call.c !== c) return;
  if (!ok) { endCall('Không kết nối được. Người kia cần đang mở app (hoặc app đang chạy nền).'); return; }
  // đợi thêm một chút cho đường đi thẳng (cuộc gọi cần đường này hoặc TURN)
  for (let i = 0; i < 16 && !direct(c) && S.call && S.call.c === c; i++) await sleep(500);
  if (!S.call || S.call.c !== c) return;
  S.call.state = 'ringing'; updateCallUI(); ring('out');
  const mc = S.peer.call(PREFIX + c.num, stream, { metadata: { video } });
  if (!mc) { endCall('Không gọi được'); return; }
  S.call.mc = mc; wireMedia(mc);
  S.call.noAnswer = setTimeout(() => { if (S.call && S.call.mc === mc && S.call.state === 'ringing') { sendTo(c, { t: 'hangup' }); endCall('Không có người nghe máy'); } }, 45000);
}

function noMediaMsg() {
  return S.hasTurn ? 'Hai máy không nối được đường truyền tiếng. Thử lại sau.'
    : 'Mạng hai bên chặn gọi trực tiếp (thường gặp khi 1 máy dùng 4G). Tin nhắn vẫn gửi được bình thường.';
}
function setCallActive() {
  const call = S.call; if (!call || call.state === 'active') return;
  clearTimeout(call.linkT);
  call.state = 'active'; call.start = Date.now();
  call.timer = setInterval(updateCallUI, 1000);
  NA.setSpeaker(call.speaker);
  updateCallUI();
}

function wireMedia(mc) {
  mc.on('stream', rs => {
    if (!S.call || S.call.mc !== mc) return;
    stopRing(); clearTimeout(S.call.noAnswer);
    S.call.remote = rs;
    const rv = $('rv'), ra = $('ra');
    if (S.call.video) { rv.srcObject = rs; rv.play().catch(() => { }); }
    else { ra.srcObject = rs; ra.play().catch(() => { }); }
    const pc = mc.peerConnection;
    const st = pc && pc.iceConnectionState;
    if (st === 'connected' || st === 'completed') setCallActive();
    else if (S.call.state !== 'active') {
      S.call.state = 'linking';
      clearTimeout(S.call.linkT);
      S.call.linkT = setTimeout(() => {
        if (S.call && S.call.mc === mc && S.call.state === 'linking') {
          sendTo(S.call.c, { t: 'hangup' });
          endCall(noMediaMsg());
        }
      }, 25000);
    }
    updateCallUI();
  });
  mc.on('close', () => { if (S.call && S.call.mc === mc) endCall('Cuộc gọi đã kết thúc'); });
  mc.on('error', () => { if (S.call && S.call.mc === mc) endCall('Lỗi kết nối cuộc gọi'); });
  const watchIce = () => {
    const pc = mc.peerConnection; if (!pc) return setTimeout(watchIce, 300);
    const onIce = () => {
      if (!S.call || S.call.mc !== mc) return;
      const st = pc.iceConnectionState;
      if (st === 'disconnected') { S.call.weak = true; updateCallUI(); }
      else if (st === 'connected' || st === 'completed') { S.call.weak = false; if (S.call.remote) setCallActive(); updateCallUI(); }
      else if (st === 'failed') endCall(noMediaMsg());
    };
    pc.addEventListener('iceconnectionstatechange', onIce);
    pc.addEventListener('connectionstatechange', onIce);
    onIce();
    const poll = setInterval(() => { if (!S.call || S.call.mc !== mc) return clearInterval(poll); onIce(); }, 1000);
  };
  watchIce();
}

async function onIncomingCall(mc) {
  const num = mc.peer.startsWith(PREFIX) ? mc.peer.slice(PREFIX.length) : '';
  if (!/^0\d{9}$/.test(num)) { mc.close(); return; }
  const exist = S.contacts.get(num);
  if (S.set.onlyKnown && !(exist && exist.known)) { mc.close(); return; }
  const c = contact(num);
  // chỉ nhận cuộc gọi từ kết nối đã xác thực chữ ký
  for (let i = 0; i < 40 && !ready(c); i++) await sleep(250);
  if (!ready(c)) { mc.close(); return; }
  if (S.call) { rawSend(c, { t: 'busy' }); setTimeout(() => mc.close(), 500); return; }
  c.known = true; c.last = Date.now();
  const video = !!(mc.metadata && mc.metadata.video);
  S.call = { c, mc, video, dir: 'in', state: 'incoming', muted: false, camOff: false, speaker: video, facing: 'user', remoteCam: video };
  wireMedia(mc);
  showCall(); updateCallUI(); ring('in');
  NA.notify(video ? 'Cuộc gọi video đến' : 'Cuộc gọi đến', c.alias || fmtNum(c.num), true);
  S.call.noAnswer = setTimeout(() => { if (S.call && S.call.mc === mc && S.call.state === 'incoming') { rawSend(c, { t: 'reject' }); endCall('Cuộc gọi nhỡ từ ' + fmtNum(c.num)); sysMsg(c, '📵 Cuộc gọi nhỡ lúc ' + hhmm(Date.now())); } }, 45000);
  render();
}

async function acceptCall() {
  const call = S.call; if (!call || call.state !== 'incoming') return;
  stopRing(); NA.cancelNotify();
  call.state = 'connecting'; updateCallUI();
  try { call.stream = await getMedia(call.video); }
  catch (e) {
    if (call.video) { try { call.stream = await getMedia(false); call.camOff = true; } catch (er) { } }
    if (!call.stream) { rawSend(call.c, { t: 'reject' }); endCall('Không mở được micro — hãy cấp quyền cho app'); return; }
  }
  if (S.call !== call) { call.stream.getTracks().forEach(t => t.stop()); return; }
  attachLocal();
  NA.setCallMode(true); NA.setSpeaker(call.video);
  call.mc.answer(call.stream);
}
function rejectCall() { const call = S.call; if (!call) return; rawSend(call.c, { t: 'reject' }); endCall(''); }
function hangup() { const call = S.call; if (!call) return; if (call.c) sendTo(call.c, { t: 'hangup' }); endCall(''); }

function endCall(reason, silent) {
  const call = S.call; if (!call) return;
  S.call = null;
  call.state = 'ended';
  stopRing(); clearTimeout(call.noAnswer); clearTimeout(call.linkT); clearInterval(call.timer);
  NA.cancelNotify(); NA.setCallMode(false);
  try { call.mc && call.mc.close(); } catch (e) { }
  if (call.stream) call.stream.getTracks().forEach(t => t.stop());
  ['rv', 'lv', 'ra'].forEach(id => { const v = $(id); v.srcObject = null; });
  $('call').classList.remove('on');
  if (call.start && call.c) sysMsg(call.c, (call.video ? '🎥' : '📞') + ' Cuộc gọi ' + dur(Date.now() - call.start));
  if (reason && !silent) toast(reason, 3500);
  render();
}
function dur(ms) { const s = Math.floor(ms / 1000); return Math.floor(s / 60).toString().padStart(2, '0') + ':' + (s % 60).toString().padStart(2, '0'); }

function attachLocal() {
  const call = S.call; if (!call || !call.stream) return;
  const lv = $('lv');
  if (call.video && call.stream.getVideoTracks().length) { lv.srcObject = call.stream; lv.play().catch(() => { }); }
  lv.style.transform = call.facing === 'user' ? 'scaleX(-1)' : 'none';
}
function showCall() { $('call').classList.add('on'); }

function updateCallUI() {
  const call = S.call; if (!call) return;
  const c = call.c;
  $('callName').textContent = c.alias || fmtNum(c.num);
  const st = {
    connecting: 'Đang kết nối…', ringing: 'Đang đổ chuông…', linking: 'Đang nối đường truyền…',
    incoming: call.video ? '🎥 Cuộc gọi video đến' : '📞 Cuộc gọi thoại đến',
    active: (call.weak ? '⚠️ Mạng yếu · ' : '🔒 ') + dur(Date.now() - (call.start || Date.now()))
  }[call.state] || '';
  $('callStat').textContent = st;
  const showVid = call.video && call.state === 'active';
  $('rv').style.display = showVid && call.remoteCam !== false ? 'block' : 'none';
  $('lv').style.display = call.video && !call.camOff && call.stream ? 'block' : 'none';
  $('cinfo').style.marginTop = showVid ? '4vh' : '14vh';
  $('cinfo').querySelector('.big').style.display = showVid ? 'none' : 'flex';
  const B = (icon, label, fn, cls = '') => '<button class="cb ' + cls + '" onclick="' + fn + '">' + icon + '<span>' + label + '</span></button>';
  let h = '';
  if (call.state === 'incoming') h = B('📵', 'Từ chối', 'rejectCall()', 'end') + B(call.video ? '🎥' : '📞', 'Nghe', 'acceptCall()', 'ans');
  else {
    h += B(call.muted ? '🔇' : '🎙️', call.muted ? 'Bật mic' : 'Tắt mic', 'toggleMute()', call.muted ? 'off' : '');
    h += B('🔊', 'Loa ngoài', 'toggleSpeaker()', call.speaker ? 'off' : '');
    if (call.video) {
      h += B(call.camOff ? '🚫' : '📷', call.camOff ? 'Bật cam' : 'Tắt cam', 'toggleCam()', call.camOff ? 'off' : '');
      h += B('🔄', 'Đổi cam', 'switchCam()');
    }
    h += B('📵', 'Kết thúc', 'hangup()', 'end');
  }
  $('cbtns').innerHTML = h;
}
function toggleMute() { const c = S.call; if (!c || !c.stream) return; c.muted = !c.muted; c.stream.getAudioTracks().forEach(t => t.enabled = !c.muted); updateCallUI(); }
function toggleSpeaker() { const c = S.call; if (!c) return; c.speaker = !c.speaker; NA.setSpeaker(c.speaker); updateCallUI(); }
function toggleCam() {
  const c = S.call; if (!c || !c.stream) return;
  c.camOff = !c.camOff; c.stream.getVideoTracks().forEach(t => t.enabled = !c.camOff);
  rawSend(c.c, { t: 'cam', on: !c.camOff }); updateCallUI();
}
async function switchCam() {
  const c = S.call; if (!c || !c.stream || !c.video) return;
  const facing = c.facing === 'user' ? 'environment' : 'user';
  try {
    const ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing }, width: { ideal: 640 }, height: { ideal: 480 } } });
    const nt = ns.getVideoTracks()[0];
    const old = c.stream.getVideoTracks()[0];
    const pc = c.mc && c.mc.peerConnection;
    const sender = pc && pc.getSenders().find(s => s.track && s.track.kind === 'video');
    if (sender) await sender.replaceTrack(nt);
    if (old) { c.stream.removeTrack(old); old.stop(); }
    c.stream.addTrack(nt); nt.enabled = !c.camOff;
    c.facing = facing; attachLocal();
  } catch (e) { toast('Máy không có camera còn lại'); }
}

/* ---------------- khởi động ---------------- */
(async function init() {
  if (!window.crypto || !crypto.subtle || !window.RTCPeerConnection || !window.Peer) {
    setMyStatus('off', 'WebView không hỗ trợ. Hãy cập nhật "Android System WebView" và "Chrome" trên CH Play.');
    return;
  }
  try {
    await loadOrCreateIdentity(false);
    showMyNum(); render();
    await startPeer();
  } catch (e) {
    setMyStatus('off', 'Lỗi khởi động: ' + e.message);
  }
  // giữ kết nối tổng đài sống
  setInterval(() => {
    const p = S.peer;
    if (!p) return;
    if (p.destroyed) startPeer();
    else if (p.disconnected) { try { p.reconnect(); } catch (e) { startPeer(); } }
  }, 15000);
})();
