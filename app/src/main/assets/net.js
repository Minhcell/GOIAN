'use strict';
/* ---- Cùng mạng Wi-Fi (chỉ dùng khi KHÔNG bật ẩn IP): gửi thêm IP LAN thay cho tên .local ---- */
function lanIps() {
  try {
    return String(NA.getLanIps() || '').split(',').map(x => x.trim())
      .filter(ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip));
  } catch (e) { return []; }
}
function extraCandidates(evt) {
  if (S.relayPolicy) return [];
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

/* ---------------- máy chủ chuyển tiếp TURN ---------------- */
async function fetchTurnList(url) {
  let r;
  try { r = await Promise.race([fetch(url, { cache: 'no-store' }), sleep(8000).then(() => { throw new Error('quá thời gian chờ (mạng chậm hoặc bị chặn)'); })]); }
  catch (e) { throw new Error(/thời gian/.test(e.message) ? e.message : 'không kết nối được tới máy chủ TURN'); }
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (e) { }
  const msg = j && !Array.isArray(j) && (j.message || j.error || j.msg);
  if (!r.ok) throw new Error('máy chủ báo lỗi ' + r.status + (msg ? ': ' + String(msg).slice(0, 120) : ''));
  if (!j) throw new Error('máy chủ không trả về dữ liệu TURN');
  const arr = Array.isArray(j) ? j : (Array.isArray(j.iceServers) ? j.iceServers : [j]);
  const list = arr.filter(x => x && x.urls);
  if (!list.length) throw new Error(msg ? 'máy chủ báo: ' + String(msg).slice(0, 120) : 'không có máy chủ TURN trong kết quả');
  return list;
}
/* sửa link dán vào: bỏ dấu cách/xuống dòng, chữ thường phần https */
function cleanLink(u) {
  u = String(u || '').replace(/[\s\u200b]+/g, '').replace(/^["'<]+|[>"']+$/g, '');
  return u.replace(/^h+t+p+s+:\/*/i, 'https://');
}
function serverBase() { return SERVER ? (SERVER.secure ? 'https://' : 'http://') + SERVER.host + (SERVER.port && SERVER.port !== 443 ? ':' + SERVER.port : '') : ''; }
async function iceServers() {
  const list = [];
  const turns = [];
  if (S.set.turnUrl && S.set.turnUser) turns.push({ urls: S.set.turnUrl.split(/[\s,]+/).filter(Boolean), username: S.set.turnUser, credential: S.set.turnPass });
  const mine = (S.set.turnApis || []).filter(x => x.on).map(x => x.u);
  const urls = mine.concat([S.set.defOff ? '' : TURN_API, SERVER ? serverBase() + '/turn' : '']).filter(Boolean);
  S.turnState = {};
  await Promise.all(urls.map(async u => {
    try { const l = await fetchTurnList(u); l.forEach(x => turns.push(x)); S.turnState[u] = l.length ? 'ok' : 'empty'; }
    catch (e) { S.turnState[u] = 'err'; }
  }));
  S.hasTurn = turns.some(t => [].concat(t.urls).some(x => /^turns?:/.test(x)));
  S.relayPolicy = !!(S.set.hideIp && S.hasTurn);
  // Ẩn IP: không dùng STUN công cộng (STUN làm lộ IP với máy chủ STUN)
  if (!S.relayPolicy) list.push({ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] });
  return list.concat(turns);
}

/* ---------------- kết nối tổng đài ---------------- */
async function startPeer() {
  if (S.peer) { try { S.peer.destroy(); } catch (e) { } }
  setMyStatus('wait', 'Đang kết nối…');
  const ice = await iceServers();
  const opts = { debug: 0, pingInterval: 25000, config: { iceServers: ice, iceTransportPolicy: S.relayPolicy ? 'relay' : 'all', sdpSemantics: 'unified-plan' } };
  if (SERVER) Object.assign(opts, { host: SERVER.host, port: SERVER.port || 443, secure: SERVER.secure !== false, path: '/', key: 'peerjs' });
  const p = new Peer(S.myRoute, opts);
  S.peer = p;
  hookRelay(p);
  p.on('open', () => { S.online = true; S.idRetry = 0; if (S.claiming) { toast('Đã đặt số ' + fmtNum(S.claiming.num)); S.claiming = null; } setMyStatus('on', S.relayPolicy ? 'Trực tuyến · đang ẩn IP' : 'Trực tuyến'); });
  p.on('connection', c => { if (S.peer === p) acceptIncomingConn(c); });
  p.on('call', mc => { if (S.peer === p) onIncomingCall(mc); });
  p.on('disconnected', () => {
    if (S.peer !== p || p.destroyed) return;
    S.online = false; setMyStatus('wait', 'Mất kết nối, đang nối lại…');
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = setTimeout(() => { try { if (!p.destroyed) p.reconnect(); } catch (e) { } }, 2500);
  });
  p.on('error', async e => {
    if (S.peer !== p) return;
    const t = e.type;
    if (t === 'peer-unavailable') {
      const m = /(g[0-9a-f]{40})/.exec(e.message || '');
      const c = m && S.byRoute.get(m[1]);
      if (c) {
        if (c.rl && !linkReady(c.rl)) dropRelay(c);
        if (!ready(c)) {
          c.connecting = false; c.waiters.splice(0).forEach(f => { clearTimeout(f.__t); f(false); });
          if (c.num && !c.quiet) toast(nameOf(c) + ' hiện không trực tuyến');
          if (S.call && S.call.c === c) endCall('Người kia không trực tuyến');
        }
      }
      render();
    } else if (t === 'unavailable-id') {
      if (S.claiming) { // vừa tự đặt số mà số đã có máy khác dùng → trả lại số cũ
        const back = S.claiming; S.claiming = null;
        NA.secureSet('customNum', back.prev || '');
        toast('Số ' + fmtNum(back.num) + ' đang có người dùng, hãy chọn số khác', 4500);
        // giữ nguyên khóa và số cũ
        S.custom = !!back.prev; S.myNum = back.prev || S.autoNum; S.myRoute = routeOf(S.myNum);
        if (!S.set.keep && !S.custom) NA.secureSet('identity', '');
        showMyNum(); startPeer(); return;
      }
      if (S.set.keep || S.custom) {
        // Tổng đài công cộng còn giữ ID cũ của chính mình vài giây — hủy kết nối cũ rồi giành lại ID nhanh
        S.idRetry = (S.idRetry || 0) + 1;
        const wait = S.idRetry <= 6 ? 3000 : 8000;
        setMyStatus('wait', 'Đang kết nối lại…');
        try { p.destroy(); } catch (er) { }
        setTimeout(() => { if (S.peer === p || S.peer === null || (S.peer && S.peer.destroyed)) startPeer(); }, wait);
      }
      else { await loadOrCreateIdentity(true); showMyNum(); startPeer(); }
    } else if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') {
      S.online = false; setMyStatus('off', 'Không có mạng. Đang thử lại…');
      clearTimeout(S.reconnectTimer);
      S.reconnectTimer = setTimeout(() => { if (S.peer === p) { if (p.destroyed) startPeer(); else try { p.reconnect(); } catch (er) { startPeer(); } } }, 5000);
    } else if (t === 'browser-incompatible') {
      setMyStatus('off', 'WebView quá cũ, hãy cập nhật "Android System WebView"');
    }
  });
}
window.addEventListener('online', () => { if (S.peer && (S.peer.disconnected || S.peer.destroyed)) startPeer(); });

/* ---------------- đường chuyển tiếp qua tổng đài (mã hóa AES-256-GCM / ECDH) ---------------- */
const RELAY_CID = 'r';
const RELAY_CHUNK = 24 * 1024;
const RELAY_MAX_FILE = 8 * 1024 * 1024;
class RelayLink {
  constructor(route, out) { this.route = route; this.peer = route; this.relay = true; this.open = true; this._out = out; this.sid = rid(6); this.rsid = ''; this.h = {}; }
  on(e, f) { (this.h[e] = this.h[e] || []).push(f); }
  emit(e, a) { (this.h[e] || []).forEach(f => { try { f(a); } catch (er) { console.warn(er); } }); }
  send(o) { return relayWire(this.route, { s: this.sid, d: o }); }
  close() { if (!this.open) return; this.open = false; relayWire(this.route, { s: this.sid, bye: 1 }); this.emit('close'); }
}
function relayWire(route, env) {
  const p = S.peer;
  if (!SERVER || !p || !p.socket || !S.online) return false;
  try { p.socket.send({ type: 'CANDIDATE', dst: route, payload: { connectionId: RELAY_CID, type: 'data', gr: env } }); return true; }
  catch (e) { return false; }
}
function hookRelay(p) {
  if (!p.socket || !p.socket.on) return;
  p.socket.on('message', m => {
    if (S.peer !== p || !m || m.type !== 'CANDIDATE' || !m.payload || !m.payload.gr) return;
    try { p._lostMessages && p._lostMessages.delete(RELAY_CID); } catch (e) { }
    onRelayEnvelope(String(m.src || ''), m.payload.gr);
  });
}
function onRelayEnvelope(route, env) {
  if (!/^g[0-9a-f]{40}$/.test(route) || route === S.myRoute || !env || typeof env !== 'object') return;
  let c = S.byRoute.get(route);
  if (env.bye) { if (c && c.rl && c.rl.rsid === env.s) dropRelay(c); return; }
  if (!c || !c.rl) {
    if (S.set.onlyKnown && !(c && c.saved)) return;
    c = contactByRoute(route);
    setupLink(c, new RelayLink(route, false));
  }
  const rl = c.rl;
  if (rl.rsid && env.s !== rl.rsid) {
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

/* ---------------- liên hệ ---------------- */
function newContact(route, num) {
  return { num, route, alias: '', conn: null, rl: null, pub: null, safety: '', msgs: [], unread: 0, queue: [], waiters: [], connecting: false, saved: false, last: Date.now(), parts: {} };
}
function contactByRoute(route) {
  let c = S.byRoute.get(route);
  if (!c) { c = newContact(route, null); S.byRoute.set(route, c); }
  return c;
}
function contactByNum(num) {
  const c = contactByRoute(routeOf(num));
  if (!c.num) c.num = num;
  S.contacts.set(num, c);
  return c;
}
const nameOf = c => c.alias || fmtNum(c.num);
const linkReady = l => !!(l && l.open && l.verified && l.peerOk && (!l.relay || l.key));
const ready = c => linkReady(c.conn) || linkReady(c.rl);
const direct = c => linkReady(c.conn);

function acceptIncomingConn(conn) {
  const route = String(conn.peer || '');
  if (!/^g[0-9a-f]{40}$/.test(route) || route === S.myRoute) { conn.close(); return; }
  const exist = S.byRoute.get(route);
  if (S.set.onlyKnown && !(exist && exist.saved)) { setTimeout(() => conn.close(), 300); return; }
  setupLink(contactByRoute(route), conn, false);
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
  if (c.conn && c.conn !== link && c.conn.open) {
    const initOld = c.conn._out ? S.myRoute : c.route;
    const initNew = outgoing ? S.myRoute : c.route;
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
    if (!S.peer || !S.online) { toast('Chưa kết nối được, kiểm tra mạng'); return resolve(false); }
    c.waiters.push(resolve);
    resolve.__t = setTimeout(() => {
      const i = c.waiters.indexOf(resolve);
      if (i >= 0) { c.waiters.splice(i, 1); resolve(false); }
      if (!ready(c)) { c.connecting = false; render(); if (!c.quiet) toast('Không nối được với ' + nameOf(c) + '. Người kia cần đang mở app.', 4000); }
    }, timeout);
    c.connecting = true;
    // Đường chuyển tiếp qua tổng đài chỉ dùng với máy chủ riêng (tổng đài công cộng PeerJS ngắt kết nối nếu gửi gói lạ)
    if (SERVER) {
      if (!c.rl || !c.rl.open) setupLink(c, new RelayLink(c.route, true));
      else if (!linkReady(c.rl)) sendChal(c.rl);
    }
    if (c.conn && !c.conn.open && c.conn._pending && Date.now() - (c.conn._t0 || 0) > 12000) { try { c.conn.close(); } catch (e) { } c.conn = null; }
    if (!c.conn || (!c.conn.open && !c.conn._pending)) {
      const conn = S.peer.connect(c.route, { reliable: true, serialization: 'binary' });
      if (conn) { conn._pending = true; conn._t0 = Date.now(); conn.on('open', () => conn._pending = false); setTimeout(() => conn._pending = false, 20000); setupLink(c, conn, true); }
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
  if (c.pend && c.pend.length) setTimeout(() => (c.pend || []).forEach(o => rawSend(c, o)), 500);
  render();
}
async function rawSend(c, o) {
  if (direct(c)) { try { c.conn.send(o); return true; } catch (e) { } }
  const rl = c.rl;
  if (!linkReady(rl)) return false;
  if (o.t === 'file') {
    if (o.size > RELAY_MAX_FILE) { toast('Đang đi qua tổng đài: chỉ gửi được file dưới 8 MB'); return false; }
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

/* ---------------- dữ liệu đến ---------------- */
async function onData(c, link, d) {
  if (!d || typeof d !== 'object') return;
  if (link !== c.conn && link !== c.rl) return;
  switch (d.t) {
    case 'chal': {
      if (typeof d.n !== 'string' || d.n.length > 64) return;
      if (!link.dh) link.dh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
      const dh = b64(await crypto.subtle.exportKey('raw', link.dh.publicKey));
      const sig = await signText(d.n + '|' + S.myRoute + '|' + c.route + '|' + dh + '|' + S.myNum);
      link.send({ t: 'auth', pub: b64(S.pubRaw), dh, sig, num: S.myNum });
      return;
    }
    case 'auth': {
      try {
        const raw = unb64(d.pub);
        // Số tự tạo = băm của khóa (xác thực chặt). Số tự đặt = chấp nhận theo khóa ghim lần đầu.
        const auto = await numFromPub(raw);
        const num = String(d.num || auto);
        if (!NUM_RE.test(num) || routeOf(num) !== c.route) throw new Error('route');
        if (c.num && c.num !== num) throw new Error('num');
        const key = await crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(d.sig), enc.encode(link._chal + '|' + c.route + '|' + S.myRoute + '|' + d.dh + '|' + num));
        c.customNum = num !== auto;
        if (!ok) throw new Error('sig');
        if (!link.dh) link.dh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
        const theirDh = await crypto.subtle.importKey('raw', unb64(d.dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
        link.key = await crypto.subtle.deriveKey({ name: 'ECDH', public: theirDh }, link.dh.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        // Ghim khóa: số đã lưu mà khóa khác = có người giả mạo số này
        if (c.pinned && c.pinned !== d.pub) {
          toast('⚠️ Phát hiện máy lạ giả mạo số ' + fmtNum(num) + ' — đã chặn', 5000);
          throw new Error('pin');
        }
        if (!c.num) { c.num = num; S.contacts.set(num, c); }
        if (c.pub && c.pub !== d.pub) sysMsg(c, '⚠️ Khóa của số này đã thay đổi. Hãy so lại mã an toàn.');
        if (!c.pinned) { c.pinned = d.pub; if (c.saved) storeSaved(); }
        c.pub = d.pub; link.verified = true;
        c.safety = await safetyPair(b64(S.pubRaw), d.pub);
        link.send({ t: 'ok' });
        flushReady(c);
      } catch (e) {
        if (link.relay) dropRelay(c); else { try { link.close(); } catch (er) { } }
      }
      return;
    }
    case 'ok': link.peerOk = true; flushReady(c); return;
  }
  if (!link.verified) return;
  if (d.t === 'enc') {
    if (!link.key) return;
    try { d = await decObj(link, d); } catch (e) { return; }
    if (!d || typeof d !== 'object') return;
  } else if (link.relay) return;
  c.last = Date.now();
  if (typeof d.t === 'string' && d.t[0] === 'g' && onGroupData(c, d)) return;
  switch (d.t) {
    case 'msg': {
      if (typeof d.text !== 'string') return;
      const id = String(d.id);
      if (c.msgs.some(x => x.id === id)) { rawSend(c, { t: 'ack', id }); return; }
      addMsg(c, { id, from: 'them', text: d.text.slice(0, 20000), ts: Date.now(), ttl: +d.ttl || 0 });
      rawSend(c, { t: 'ack', id });
      notifyMsg(c);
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
    case 'del': delMsg(c, String(d.id)); opAck(c, d); return;
    case 'clear': clearChat(c, false); if (c.ch) { c.ch = false; storeSaved(); } opAck(c, d); return;
    case 'dellog': delLog(String(d.id), false); opAck(c, d); return;
    case 'clearlog': clearLogWith(c, d.kind === 'video' ? 'video' : 'voice', false); opAck(c, d); return;
    case 'opok': opDone(c, String(d.oid)); return;
    case 'reject': if (S.call && S.call.c === c) endCall('Người kia từ chối cuộc gọi'); return;
    case 'busy': if (S.call && S.call.c === c) endCall('Người kia đang bận'); return;
    case 'hangup': if (S.call && S.call.c === c) endCall('Cuộc gọi đã kết thúc'); return;
    case 'cam': if (S.call && S.call.c === c) { S.call.remoteCam = !!d.on; updateCallUI(); } return;
    case 'vidreq': if (typeof onVidReq === 'function') onVidReq(c, d); return;
    case 'vidok': if (S.call && S.call.c === c && !S.call.video) toast('Người kia đồng ý, đang chuyển video…'); return;
    case 'vidno': if (S.call && S.call.c === c) { S.call.vreq = false; if (typeof updateCallUI === 'function') updateCallUI(); toast('Người kia từ chối chuyển video'); } return;
  }
}
function opAck(c, d) { if (d.oid) rawSend(c, { t: 'opok', oid: String(d.oid) }); }
function gotFile(c, id, name, mime, data, ttl) {
  id = String(id);
  if (c.msgs.some(x => x.id === id)) return;
  const blob = new Blob([data], { type: String(mime || 'application/octet-stream') });
  addMsg(c, { id, from: 'them', file: { name: String(name || 'file'), mime: blob.type, size: blob.size, url: URL.createObjectURL(blob), blob }, ts: Date.now(), ttl: +ttl || 0 });
  rawSend(c, { t: 'ack', id });
  notifyMsg(c);
}

/* Gọi định kỳ từ Android khi app chạy nền: giữ kết nối tổng đài sống */
window.keepAlive = function () {
  const p = S.peer;
  if (!p || p.destroyed) { startPeer(); return; }
  if (p.disconnected) { try { p.reconnect(); } catch (e) { startPeer(); } return; }
  try { p.socket.send({ type: 'HEARTBEAT' }); } catch (e) { }
};
