'use strict';
/* ---------------- danh bạ số ảo (mã hóa Android Keystore, không vào danh bạ điện thoại) ---------------- */
function loadSaved() {
  try {
    const arr = JSON.parse(NA.secureGet('contacts') || '[]');
    arr.forEach(x => { if (x && NUM_RE.test(x.n) && x.n !== S.myNum) { const c = contactByNum(x.n); c.saved = true; c.alias = String(x.a || '').slice(0, 30); c.last = +x.t || 0; } });
  } catch (e) { }
}
function storeSaved() {
  const arr = [];
  S.contacts.forEach(c => { if (c.saved && c.num) arr.push({ n: c.num, a: c.alias || '', t: c.last || 0 }); });
  NA.secureSet('contacts', JSON.stringify(arr));
}
function saveContact(c) { if (!c.num || c.saved) return; c.saved = true; storeSaved(); }

/* ---------------- tin nhắn ---------------- */
function addMsg(c, m) {
  c.msgs.push(m);
  if (c.msgs.length > 500) { const old = c.msgs.shift(); if (old.file && old.file.url) URL.revokeObjectURL(old.file.url); }
  if (m.ttl > 0) setTimeout(() => delMsg(c, m.id), m.ttl * 1000);
  if (S.cur !== c && m.from === 'them') c.unread++;
  if (m.from !== 'sys') { c.last = Date.now(); saveContact(c); }
  if (S.cur === c) renderMsgs(); else render();
}
function sysMsg(c, text) { c.msgs.push({ id: rid(6), from: 'sys', text, ts: Date.now() }); if (S.cur === c) renderMsgs(); }
function wipeMsg(m) { if (m.file && m.file.url) URL.revokeObjectURL(m.file.url); if (m.file) m.file.blob = null; m.text = ''; }
function delMsg(c, id) {
  const i = c.msgs.findIndex(x => x.id === id);
  if (i < 0) return;
  wipeMsg(c.msgs[i]); c.msgs.splice(i, 1);
  if (S.cur === c) renderMsgs(); else render();
}
function clearChat(c, tellPeer) {
  c.msgs.forEach(wipeMsg); c.msgs = []; c.unread = 0;
  if (tellPeer) sendTo(c, { t: 'clear' });
  if (S.cur === c) renderMsgs(); render();
}
function notifyMsg(c) {
  if (S.cur === c && NA.isForeground()) return;
  NA.vibrate(120);
  NA.notify('Gọi Ẩn', 'Bạn có tin nhắn mới', false);
}
async function sendText() {
  const t = $('txt'); const text = t.value.trim();
  const c = S.cur; if (!text || !c) return;
  t.value = ''; autoGrow();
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
function saveFileOut(id) {
  const c = S.cur; const m = c && c.msgs.find(x => x.id === id);
  if (!m || !m.file || !m.file.blob) return;
  ask('Lưu file ra máy?', 'File sẽ nằm trong Download/GoiAn và KHÔNG tự xóa khi thoát app.', [
    ['Hủy', ''], ['Lưu', 'g', async () => { toast(NA.saveFile(m.file.name, m.file.mime, b64(await m.file.blob.arrayBuffer())), 4000); }]
  ]);
}
function viewImg(url) { const v = $('viewer'); v.innerHTML = '<img src="' + url + '">'; v.classList.add('on'); }

/* ---------------- giao diện ---------------- */
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id)); }
function setMyStatus(cls, t) { $('mydot').className = 'dot ' + cls; $('mydot').title = t; $('mystat').textContent = t; }
function showMyNum() { $('mynum').textContent = fmtNum(S.myNum); $('mySafety').textContent = S.mySafety; }
function render() {
  const list = $('list');
  const arr = Array.from(S.contacts.values()).filter(c => c.num && (c.saved || c.msgs.length)).sort((a, b) => b.last - a.last);
  if (!arr.length) list.innerHTML = '<div class="empty">Chưa có liên hệ.<br>Nhập số ảo của người kia ở trên để bắt đầu.<br><small>Số ảo của bạn xem trong ⚙️ Cài đặt.</small></div>';
  else list.innerHTML = arr.map(c => {
    const last = c.msgs.filter(m => m.from !== 'sys').slice(-1)[0];
    const prev = last ? (last.from === 'me' ? 'Bạn: ' : '') + (last.file ? '📎 ' + last.file.name : last.text) : (ready(c) ? 'Đang trực tuyến' : '');
    return '<div class="item" onclick="openChat(\'' + c.num + '\')" oncontextmenu="contactMenu(\'' + c.num + '\');return false">' +
      '<div class="av">' + esc((c.alias || c.num)[0].toUpperCase()) + '<span class="dot ' + (ready(c) ? 'on' : (c.connecting ? 'wait' : '')) + '"></span></div>' +
      '<div class="it"><b>' + esc(nameOf(c)) + '</b><small>' + esc(prev) + '</small></div>' +
      (c.unread ? '<span class="badge">' + c.unread + '</span>' : '') +
      '<button class="ib sm" onclick="event.stopPropagation();contactMenu(\'' + c.num + '\')">⋮</button></div>';
  }).join('');
  if (S.cur) renderChatHead();
}
function linkLabel(c) {
  if (direct(c)) return S.relayPolicy ? '🔒 Mã hóa · đang ẩn IP' : '🔒 Mã hóa · nối thẳng';
  return '🔒 Mã hóa · qua tổng đài';
}
function renderChatHead() {
  const c = S.cur;
  $('cname').textContent = nameOf(c);
  const r = ready(c);
  $('cdot').className = 'dot ' + (r ? 'on' : (c.connecting ? 'wait' : ''));
  $('cstat').textContent = r ? linkLabel(c) : (c.connecting ? 'Đang kết nối…' : 'Ngoại tuyến');
}
function ttlText(s) { return s >= 3600 ? s / 3600 + ' giờ' : s >= 60 ? s / 60 + ' phút' : s + ' giây'; }
function renderMsgs() {
  const c = S.cur; if (!c) return;
  const box = $('msgs');
  if (!c.msgs.length) box.innerHTML = '<div class="m sys">Tin nhắn chỉ nằm trong RAM, thoát app là mất.<br>Nhấn giữ tin để xóa ở cả hai máy.' + (S.set.ttl ? '<br>⏱ Tự xóa sau ' + ttlText(S.set.ttl) : '') + '</div>';
  else box.innerHTML = c.msgs.map(m => {
    if (m.from === 'sys') return '<div class="m sys">' + esc(m.text) + '</div>';
    let inner;
    if (m.file) {
      const f = m.file;
      if (f.mime.startsWith('image/')) inner = '<img src="' + f.url + '" onclick="viewImg(\'' + f.url + '\')">';
      else if (f.mime.startsWith('video/')) inner = '<video src="' + f.url + '" controls playsinline></video>';
      else if (f.mime.startsWith('audio/')) inner = '<audio src="' + f.url + '" controls style="max-width:220px"></audio>';
      else inner = '<div class="fl">📄 <div style="flex:1;min-width:0"><div style="overflow:hidden;text-overflow:ellipsis">' + esc(f.name) + '</div><small>' + fmtSize(f.size) + '</small></div></div>';
      if (m.from === 'them') inner += '<div class="fl" style="margin-top:6px"><button onclick="saveFileOut(\'' + m.id + '\')">💾 Lưu ra máy</button></div>';
    } else inner = esc(m.text);
    const st = m.from === 'me' ? (m.fail ? ' ❗' : (m.ok ? ' ✓✓' : ' ✓')) : '';
    return '<div class="m ' + m.from + '" oncontextmenu="msgMenu(\'' + m.id + '\');return false">' + inner + '<div class="meta">' + (m.ttl ? '⏱ ' : '') + hhmm(m.ts) + st + '</div></div>';
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function openChat(num) {
  const c = contactByNum(num); c.unread = 0;
  S.cur = c; show('chat'); renderChatHead(); renderMsgs(); render();
  if (!ready(c)) ensureConn(c);
}
function goHome() { S.cur = null; show('home'); render(); }
function dialAction(kind) {
  const num = cleanNum($('dialIn').value);
  if (!NUM_RE.test(num)) { toast('Số ảo gồm 16 ký tự (0-9, A-F)'); return; }
  if (num === S.myNum) { toast('Đây là số của chính bạn'); return; }
  $('dialIn').value = '';
  const c = contactByNum(num); saveContact(c); c.last = Date.now(); storeSaved();
  openChat(num);
  if (kind === 'voice') startCall(false);
  if (kind === 'video') startCall(true);
}
$('dialIn').addEventListener('input', e => { const v = cleanNum(e.target.value).slice(0, 16); e.target.value = fmtNum(v); });
const ta = $('txt');
function autoGrow() { ta.style.height = 'auto'; ta.style.height = Math.min(110, ta.scrollHeight) + 'px'; }
ta.addEventListener('input', autoGrow);
function copyNum() { if (!S.myNum) return; NA.copy(fmtNum(S.myNum)); toast('Đã sao chép số ảo'); }

function msgMenu(id) {
  const c = S.cur; const m = c && c.msgs.find(x => x.id === id); if (!m) return;
  const btns = [['Xóa ở cả hai máy', 'r', () => { delMsg(c, id); sendTo(c, { t: 'del', id }); }]];
  if (m.text) btns.unshift(['Sao chép', '', () => { NA.copy(m.text); toast('Đã sao chép'); }]);
  btns.push(['Đóng', '']);
  ask('Tin nhắn', '', btns);
}
function renameContact(c) {
  ask('Tên gợi nhớ', 'Chỉ lưu trong app (mã hóa), không vào danh bạ điện thoại.', [['Hủy', ''], ['Lưu', 'g', () => { c.alias = ($('askIn').value || '').trim().slice(0, 30); saveContact(c); storeSaved(); render(); }]], c.alias);
}
function deleteContact(c) {
  ask('Xóa liên hệ?', 'Xóa số này khỏi app và xóa toàn bộ tin nhắn ở CẢ HAI máy.', [['Hủy', ''], ['Xóa', 'r', () => {
    clearChat(c, true); c.saved = false; c.alias = ''; storeSaved();
    if (S.cur === c) goHome(); render();
  }]]);
}
function contactMenu(num) {
  const c = S.contacts.get(num); if (!c) return;
  ask(nameOf(c), fmtNum(c.num), [
    ['💬 Nhắn tin', '', () => openChat(num)],
    ['📞 Gọi thoại', '', () => { openChat(num); startCall(false); }],
    ['🎥 Gọi video', '', () => { openChat(num); startCall(true); }],
    ['✏️ Đặt tên', '', () => renameContact(c)],
    ['🗑 Xóa liên hệ + chat 2 bên', 'r', () => deleteContact(c)],
    ['Đóng', '']
  ]);
}
function chatMenu() {
  const c = S.cur; if (!c) return;
  ask('Tùy chọn', '', [
    ['✏️ Đặt tên', '', () => renameContact(c)],
    ['🔐 Mã an toàn', '', showPeerInfo],
    ['🧹 Xóa chat ở cả hai máy', 'r', () => ask('Xóa cuộc trò chuyện?', 'Toàn bộ tin nhắn và file bị xóa ở cả hai máy.', [['Hủy', ''], ['Xóa', 'r', () => clearChat(c, true)]])],
    ['🗑 Xóa liên hệ', 'r', () => deleteContact(c)],
    ['Đóng', '']
  ]);
}
function showPeerInfo() {
  const c = S.cur; if (!c) return;
  ask('Mã an toàn', ready(c)
    ? 'Số: ' + fmtNum(c.num) + '\n\nMã an toàn:\n' + c.safety + '\n\nGọi cho người kia và so mã này. Hai máy cùng một mã = không ai nghe lén ở giữa.'
    : 'Chưa kết nối. Người kia cần đang mở app.', [['Đóng', '']]);
}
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
  ['keep', 'panic', 'onlyKnown', 'hideIp'].forEach(k => $('tg_' + k).classList.toggle('on', !!S.set[k]));
  $('selTtl').value = String(S.set.ttl);
  $('turnApi').value = S.set.turnApi || ''; $('turnUrl').value = S.set.turnUrl; $('turnUser').value = S.set.turnUser; $('turnPass').value = S.set.turnPass;
  $('hideNote').textContent = S.set.hideIp ? (S.hasTurn ? 'Đang ẩn IP: người kia và nhà mạng của họ không thấy IP của bạn.' : 'Chưa có máy chủ chuyển tiếp nên chưa ẩn được IP.') : 'Đang tắt: kết nối thẳng 2 máy (nhanh hơn nhưng lộ IP với người kia).';
  show('settings');
}
function closeSettings() { show(S.cur ? 'chat' : 'home'); if (S.cur) renderMsgs(); }
function saveSetting(k, v) { S.set[k] = v; storeSettings(); }
async function toggleSetting(k) {
  S.set[k] = !S.set[k]; storeSettings();
  if (k === 'keep') {
    if (S.set.keep) { await persistIdentity(); toast('Số ảo được giữ đến khi gỡ app'); }
    else { NA.secureSet('identity', ''); toast('Lần mở app sau sẽ có số mới'); }
  }
  if (k === 'hideIp') { closeAllConns(); startPeer(); }
  openSettings();
}
function saveTurn() {
  S.set.turnApi = $('turnApi').value.trim(); S.set.turnUrl = $('turnUrl').value.trim(); S.set.turnUser = $('turnUser').value.trim(); S.set.turnPass = $('turnPass').value.trim();
  storeSettings(); toast('Đã lưu, đang kết nối lại…');
  closeAllConns(); startPeer();
}
function closeAllConns() {
  S.byRoute.forEach(c => {
    if (c.conn) { try { c.conn.close(); } catch (e) { } }
    if (c.rl) { try { c.rl.close(); } catch (e) { } }
    c.conn = null; c.rl = null;
  });
}
function confirmNewNumber() {
  if (S.call) { toast('Đang trong cuộc gọi'); return; }
  ask('Đổi sang số ảo mới?', 'Số hiện tại bị hủy vĩnh viễn, tin nhắn trong phiên bị xóa. Danh bạ vẫn giữ.', [['Hủy', ''], ['Đổi số', 'r', async () => {
    S.byRoute.forEach(c => clearChat(c, false));
    closeAllConns(); S.cur = null;
    await loadOrCreateIdentity(true); showMyNum(); render(); startPeer();
    toast('Số mới: ' + fmtNum(S.myNum));
  }]]);
}
function clearSaved() {
  ask('Xóa toàn bộ danh bạ?', 'Xóa tất cả số ảo đã lưu trong app.', [['Hủy', ''], ['Xóa', 'r', () => { S.contacts.forEach(c => { c.saved = false; c.alias = ''; }); storeSaved(); render(); toast('Đã xóa danh bạ'); }]]);
}
function wipeAll() {
  if (S.call) endCall('', true);
  S.byRoute.forEach(c => { c.msgs.forEach(wipeMsg); c.msgs = []; c.queue = []; });
  closeAllConns();
  try { S.peer && S.peer.destroy(); } catch (e) { }
  if (!S.set.keep) NA.secureSet('identity', '');
  S.keys = null; S.pubRaw = null;
  document.body.innerHTML = '';
  NA.exitApp();
}
function confirmExit() {
  ask('Thoát & xóa sạch?', 'Toàn bộ tin nhắn, file, cuộc gọi trong phiên bị xóa khỏi RAM, app tắt hẳn.' + (S.set.keep ? '' : '\nSố ảo hiện tại cũng bị hủy.'), [['Hủy', ''], ['Thoát & xóa', 'r', wipeAll]]);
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
