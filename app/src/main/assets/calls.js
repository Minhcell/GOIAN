'use strict';
/* ---------------- cuộc gọi ---------------- */
/* ---- chuông: 'in' = cuộc gọi đến (nhạc chuông đã chọn), 'out' = tiếng tút chờ người kia nghe máy ---- */
let ringAudio = null;
function ringSrc(id) {
  if (!id || id === 'sys') return 'tones/codien.wav';
  if (id.startsWith('t:')) return 'tones/' + id.slice(2) + '.wav';
  if (id.startsWith('f:')) return IS_APP ? '/rt/' + id.slice(2) : 'tones/codien.wav';
  return 'tones/codien.wav';
}
function ring(kind) {
  stopRing();
  if (IS_APP && NA.playRing) {
    if (kind === 'in') NA.playRing(S.set.ring || 'sys'); else NA.playRingback();
    return;
  }
  try {
    ringAudio = new Audio(kind === 'in' ? ringSrc(S.set.ring) : 'tones/ringback.wav');
    ringAudio.loop = true; ringAudio.play().catch(() => { });
    if (kind === 'in') NA.vibrate(700);
  } catch (e) { }
}
function stopRing() {
  if (IS_APP && NA.stopRing) NA.stopRing();
  if (ringAudio) { try { ringAudio.pause(); } catch (e) { } ringAudio = null; }
}

async function getVideoOnly(facing = 'user') {
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } });
}
async function getMedia(video, facing = 'user') {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: video ? { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : false
  });
}

async function startCall(video) {
  if (S.curG) return gStartCall(video);
  if (S.gcall) { toast('Đang có cuộc gọi nhóm'); return; }
  const c = S.cur; if (!c) return;
  if (S.call) { toast('Đang có cuộc gọi khác'); return; }
  saveContact(c); c.last = Date.now();
  S.call = { c, video, dir: 'out', cid: rid(8), t0: Date.now(), state: 'connecting', muted: false, camOff: false, speaker: video, facing: 'user', remoteCam: video };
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
  for (let i = 0; i < 6 && !direct(c) && S.call && S.call.c === c; i++) await sleep(500);
  if (!S.call || S.call.c !== c) return;
  S.call.state = 'ringing'; updateCallUI(); ring('out');
  const mc = S.peer.call(c.route, stream, { metadata: { video, cid: S.call.cid } });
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
  setVideoEls();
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
  if (mc.metadata && mc.metadata.gcid) { onGroupMedia(mc); return; }
  if (mc.metadata && mc.metadata.up) { // chân video nâng cấp của cuộc gọi đang diễn ra
    const call = S.call;
    if (call && call.cid === String(mc.metadata.cid)) {
      if (!call.video) { await startVideoLeg(false); }
      if (!S.call || S.call !== call) { try { mc.close(); } catch (e) {} return; }
      try { mc.answer(call.vstream || null); } catch (e) { }
      call.mcV = mc; wireVideoLeg(mc);
    } else { try { mc.close(); } catch (e) { } }
    return;
  }
  const route = String(mc.peer || '');
  if (!/^g[0-9a-f]{40}$/.test(route)) { mc.close(); return; }
  const exist = S.byRoute.get(route);
  if (S.set.onlyKnown && !(exist && exist.saved)) { mc.close(); return; }
  const c = contactByRoute(route);
  // chỉ nhận cuộc gọi từ kết nối đã xác thực chữ ký
  for (let i = 0; i < 40 && !ready(c); i++) await sleep(250);
  if (!ready(c)) { mc.close(); return; }
  if (S.call) { rawSend(c, { t: 'busy' }); setTimeout(() => mc.close(), 500); return; }
  c.last = Date.now(); saveContact(c);
  const video = !!(mc.metadata && mc.metadata.video);
  const cid = String((mc.metadata && mc.metadata.cid) || rid(8)).slice(0, 32);
  S.call = { c, mc, video, dir: 'in', cid, t0: Date.now(), state: 'incoming', muted: false, camOff: false, speaker: video, facing: 'user', remoteCam: video };
  wireMedia(mc);
  showCall(); updateCallUI();
  incomingAlert(nameOf(c), video);
  S.call.noAnswer = setTimeout(() => { if (S.call && S.call.mc === mc && S.call.state === 'incoming') { rawSend(c, { t: 'reject' }); endCall('Cuộc gọi nhỡ từ ' + nameOf(c)); } }, 45000);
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
/* Báo cuộc gọi đến: app đang mở thì đổ chuông trong app; chạy nền / khóa máy thì dùng giao diện cuộc gọi của Android */
function incomingAlert(name, video) {
  if (IS_APP && NA.notifyCall && !NA.isForeground()) NA.notifyCall(name, !!video, S.set.ring || 'sys');
  else { ring('in'); if (!IS_APP) NA.notify(video ? 'Cuộc gọi video đến' : 'Cuộc gọi đến', name, true); }
}
window.acceptIncoming = function () { if (S.call && S.call.state === 'incoming') acceptCall(); else if (S.gcall && !S.gcall.joined) gAccept(); };
window.rejectIncoming = function () { if (S.call && S.call.state === 'incoming') rejectCall(); else if (S.gcall && !S.gcall.joined) gEnd(false); };
window.onCallUiShown = function () { if ((S.call && S.call.state === 'incoming') || (S.gcall && !S.gcall.joined)) ring('in'); };
function rejectCall() { const call = S.call; if (!call) return; call.rejected = true; rawSend(call.c, { t: 'reject' }); endCall(''); }
function hangup() { const call = S.call; if (!call) return; if (call.c) sendTo(call.c, { t: 'hangup' }); endCall(''); }

function endCall(reason, silent) {
  const call = S.call; if (!call) return;
  S.call = null;
  call.state = 'ended';
  stopRing(); clearTimeout(call.noAnswer); clearTimeout(call.linkT); clearInterval(call.timer);
  NA.cancelNotify(); NA.setCallMode(false); if (NA.callEnded) NA.callEnded();
  try { call.mc && call.mc.close(); } catch (e) { }
  try { call.mcV && call.mcV.close(); } catch (e) { }
  if (call.stream) call.stream.getTracks().forEach(t => t.stop());
  if (call.vstream) call.vstream.getTracks().forEach(t => t.stop());
  ['rv', 'lv', 'ra'].forEach(id => { const v = $(id); v.srcObject = null; });
  $('call').classList.remove('on');
  $('callpill').classList.remove('on');
  if (call.c && call.c.num && call.cid) {
    const kind = call.video ? 'video' : 'voice';
    addLog({ id: call.cid, num: call.c.num, kind, dir: call.dir === 'out' ? 'out' : (call.start ? 'in' : (call.rejected ? 'rej' : 'missed')), ts: call.t0 || Date.now(), dur: call.start ? Date.now() - call.start : 0 });
  }
  if (reason && !silent) toast(reason, 3500);
  if (!silent && call.c && call.c.num && !call.c.alias && NA.isForeground()) setTimeout(() => askSaveName(call.c), 600);
  render();
}
function dur(ms) { const s = Math.floor(ms / 1000); return Math.floor(s / 60).toString().padStart(2, '0') + ':' + (s % 60).toString().padStart(2, '0'); }

function attachLocal() {
  const call = S.call; if (!call) return;
  const lv = $('lv');
  const vs = call.vstream || call.stream;
  if (call.video && vs && vs.getVideoTracks().length) { lv.srcObject = vs; lv.play().catch(() => { }); }
  lv.style.transform = call.facing === 'user' ? 'scaleX(-1)' : 'none';
}
function setVideoEls() {
  const call = S.call; if (!call) return;
  const rv = $('rv'), lv = $('lv');
  const vr = call.vremote || (call.video && !call.upgraded ? call.remote : null);
  const vl = call.vstream || (call.video && !call.upgraded ? call.stream : null);
  if (vr && rv.srcObject !== vr) { rv.srcObject = vr; rv.play().catch(() => { }); }
  if (vl && lv.srcObject !== vl) { lv.srcObject = vl; lv.play().catch(() => { }); }
}

/* ---------- chuyển cuộc gọi thường sang video (không ngắt tiếng) ---------- */
async function reqVideo() {
  const call = S.call; if (!call || call.state !== 'active' || call.video) return;
  if (call.vreq) { toast('Đang chờ người kia đồng ý…'); return; }
  call.vreq = true; updateCallUI();
  sendTo(call.c, { t: 'vidreq', cid: call.cid });
  toast('Đã gửi yêu cầu chuyển video, chờ người kia đồng ý…', 4000);
  setTimeout(() => { if (S.call === call && call.vreq && !call.video) { call.vreq = false; updateCallUI(); } }, 30000);
}
function onVidReq(c, d) {
  const call = S.call;
  if (!call || call.state !== 'active' || call.video) return;
  if (d && d.cid && call.cid !== String(d.cid)) return;
  ask('Chuyển sang gọi video?', nameOf(call.c) + ' muốn chuyển sang gọi video.', [
    ['Từ chối', 'r', () => sendTo(c, { t: 'vidno', cid: call.cid })],
    ['Chấp nhận', 'g', () => startVideoLeg(true)]
  ]);
}
// Mở luồng video song song: bên chấp nhận gọi video-only, bên kia tự nhận
async function startVideoLeg(isAnswerer) {
  const call = S.call; if (!call || call.video) return;
  let vs;
  try { vs = await getVideoOnly(call.facing); }
  catch (e) { toast('Không mở được camera'); if (isAnswerer) sendTo(call.c, { t: 'vidno', cid: call.cid }); return; }
  if (!S.call || S.call !== call) { vs.getTracks().forEach(t => t.stop()); return; }
  call.vstream = vs; call.video = true; call.upgraded = true; call.vreq = false; call.camOff = false;
  attachLocal(); setVideoEls(); updateCallUI();
  if (isAnswerer) {
    sendTo(call.c, { t: 'vidok', cid: call.cid });
    const mcV = S.peer.call(call.c.route, vs, { metadata: { cid: call.cid, up: 1 } });
    if (mcV) { call.mcV = mcV; wireVideoLeg(mcV); }
  }
}
function wireVideoLeg(mc) {
  mc.on('stream', rs => { if (S.call && (S.call.mcV === mc || !S.call.mcV)) { S.call.mcV = mc; S.call.vremote = rs; setVideoEls(); updateCallUI(); } });
  mc.on('close', () => { if (S.call && S.call.mcV === mc) { S.call.vremote = null; setVideoEls(); } });
  mc.on('error', () => { });
}

/* ---------- thu nhỏ màn hình gọi để vừa gọi vừa nhắn tin (không ngắt cuộc gọi) ---------- */
function minimizeCall() {
  if (!S.call) return;
  S.call.min = true;
  $('call').classList.remove('on');
  $('callpill').classList.add('on');
  updateCallUI();
}
function restoreCall() {
  if (!S.call) return;
  S.call.min = false;
  $('callpill').classList.remove('on');
  $('call').classList.add('on');
  updateCallUI();
}
function showCall() { $('call').classList.add('on'); }

function updateCallUI() {
  const call = S.call; if (!call) return;
  const c = call.c;
  $('callName').textContent = nameOf(c);
  const st = {
    connecting: 'Đang kết nối…', ringing: 'Đang đổ chuông, chờ người nghe máy…', linking: 'Đang nối đường truyền…',
    incoming: call.video ? '🎥 Cuộc gọi video đến' : '📞 Cuộc gọi thoại đến',
    active: (call.weak ? '⚠️ Mạng yếu · ' : '🔒 ') + dur(Date.now() - (call.start || Date.now()))
  }[call.state] || '';
  $('callStat').textContent = st;
  // cập nhật thanh thu nhỏ
  if (call.min) { const pt = $('callpillText'); if (pt) pt.textContent = (call.video ? '🎥 ' : '📞 ') + (call.state === 'active' ? dur(Date.now() - (call.start || Date.now())) : '…'); }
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
    } else if (call.state === 'active') {
      h += B('🎥', call.vreq ? 'Đang chờ…' : 'Chuyển video', 'reqVideo()', call.vreq ? 'off' : '');
    }
    if (call.state === 'active') h += B('➖', 'Thu nhỏ', 'minimizeCall()');
    h += B('📵', 'Kết thúc', 'hangup()', 'end');
  }
  $('cbtns').innerHTML = h;
}
function toggleMute() { const c = S.call; if (!c || !c.stream) return; c.muted = !c.muted; c.stream.getAudioTracks().forEach(t => t.enabled = !c.muted); updateCallUI(); }
function toggleSpeaker() { const c = S.call; if (!c) return; c.speaker = !c.speaker; NA.setSpeaker(c.speaker); updateCallUI(); }
function toggleCam() {
  const c = S.call; if (!c) return;
  const vs = c.vstream || c.stream; if (!vs) return;
  c.camOff = !c.camOff; vs.getVideoTracks().forEach(t => t.enabled = !c.camOff);
  rawSend(c.c, { t: 'cam', on: !c.camOff }); updateCallUI();
}
async function switchCam() {
  const c = S.call; if (!c || !c.video) return;
  const vs = c.vstream || c.stream; if (!vs) return;
  const facing = c.facing === 'user' ? 'environment' : 'user';
  try {
    const ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing }, width: { ideal: 640 }, height: { ideal: 480 } } });
    const nt = ns.getVideoTracks()[0];
    const old = vs.getVideoTracks()[0];
    const pc = (c.mcV || c.mc) && (c.mcV || c.mc).peerConnection;
    const sender = pc && pc.getSenders().find(s => s.track && s.track.kind === 'video');
    if (sender) await sender.replaceTrack(nt);
    if (old) { vs.removeTrack(old); old.stop(); }
    vs.addTrack(nt); nt.enabled = !c.camOff;
    c.facing = facing; attachLocal();
  } catch (e) { toast('Máy không có camera còn lại'); }
}


/* ---------------- khởi động ---------------- */
async function startApp() {
  try {
    await loadOrCreateIdentity(false);
    showMyNum(); loadSaved(); loadGroups(); render(); if (NA.setRing) NA.setRing(S.set.ring || 'sys');
    await startPeer();
    setTimeout(checkPermsFirstRun, 2500);
  } catch (e) {
    setMyStatus('off', 'Lỗi khởi động: ' + e.message);
  }
  setInterval(() => {
    const p = S.peer;
    if (!p) return;
    if (p.destroyed) startPeer();
    else if (p.disconnected) { try { p.reconnect(); } catch (e) { startPeer(); } }
    // lệnh xóa chưa được máy kia xác nhận → gửi lại
    S.contacts.forEach(c => { if (c.pend && c.pend.length) { if (ready(c)) c.pend.forEach(o => rawSend(c, o)); else if (!c.connecting) { c.quiet = true; ensureConn(c, 12000).then(() => setTimeout(() => c.quiet = false, 8000)); } } });
  }, 20000);
  // dò xem danh bạ ai đang trực tuyến (im lặng)
  setTimeout(() => S.contacts.forEach(c => { if (c.saved && !ready(c)) { c.quiet = true; ensureConn(c, 15000).then(() => setTimeout(() => c.quiet = false, 8000)); } }), 3000);
}
window.startApp = startApp;
(async function init() {
  if (NA.ready) await NA.ready;
  if (!window.crypto || !crypto.subtle || !window.RTCPeerConnection || !window.Peer) {
    setMyStatus('off', IS_APP ? 'WebView không hỗ trợ. Hãy cập nhật "Android System WebView" và "Chrome".' : 'Trình duyệt không hỗ trợ. Trên iPhone hãy dùng Safari (iOS 15 trở lên).');
    return;
  }
  if (!(await isActivated())) { showLock(); return; }
  await startApp();
  maybeLock();
})();
