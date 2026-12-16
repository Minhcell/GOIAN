'use strict';
/* ---------------- danh bạ số ảo (mã hóa Android Keystore, không vào danh bạ điện thoại) ---------------- */
function loadSaved() {
  try {
    const arr = JSON.parse(NA.secureGet('contacts') || '[]');
    arr.forEach(x => {
      if (!x || !NUM_RE.test(x.n) || x.n === S.myNum) return;
      const c = contactByNum(x.n);
      c.saved = true; c.alias = String(x.a || '').slice(0, 30); c.last = +x.t || 0;
      c.pinned = x.p || null; c.ch = !!x.ch; c.pend = Array.isArray(x.d) ? x.d.slice(0, 50) : [];
    });
  } catch (e) { }
  try { S.calls = JSON.parse(NA.secureGet('calllog') || '[]').filter(x => x && NUM_RE.test(x.num)).slice(0, 300); } catch (e) { S.calls = []; }
}
function storeSaved() {
  const arr = [];
  S.contacts.forEach(c => { if ((c.saved || (c.pend && c.pend.length)) && c.num) arr.push({ n: c.num, a: c.alias || '', t: c.last || 0, p: c.pinned || '', ch: c.ch ? 1 : 0, d: c.pend || [] }); });
  NA.secureSet('contacts', JSON.stringify(arr));
}
function storeCalls() { NA.secureSet('calllog', JSON.stringify((S.calls || []).slice(0, 300))); }
function saveContact(c) { if (!c.num || c.saved) return; c.saved = true; storeSaved(); }

/* gửi lệnh xóa: nếu người kia đang ngoại tuyến thì giữ lại (mã hóa) và gửi khi gặp lại */
function sendOrPend(c, o) {
  o.oid = rid(6);
  c.pend = (c.pend || []);
  if (o.t === 'clear' || o.t === 'clearlog') c.pend = c.pend.filter(x => !(x.t === o.t && x.kind === o.kind));
  c.pend.push(o); storeSaved();
  if (ready(c)) rawSend(c, o);
  else { c.quiet = true; ensureConn(c, 15000).then(() => setTimeout(() => c.quiet = false, 8000)); }
}
function opDone(c, oid) {
  if (!c.pend || !c.pend.length) return;
  const n = c.pend.length;
  c.pend = c.pend.filter(x => x.oid !== oid);
  if (c.pend.length !== n) storeSaved();
}

/* ---------------- lịch sử cuộc gọi (mã hóa Keystore) ---------------- */
function addLog(e) {
  S.calls = (S.calls || []).filter(x => x.id !== e.id);
  S.calls.unshift(e); storeCalls();
  const c = contactByNum(e.num); saveContact(c);
  if (e.dir === 'missed' && S.tab !== e.kind) S.missed[e.kind] = (S.missed[e.kind] || 0) + 1;
  render();
}
function delLog(id, tell) {
  const e = (S.calls || []).find(x => x.id === id); if (!e) return;
  S.calls = S.calls.filter(x => x.id !== id); storeCalls();
  if (tell) sendOrPend(contactByNum(e.num), { t: 'dellog', id });
  render();
}
function clearLogWith(c, kind, tell) {
  S.calls = (S.calls || []).filter(x => !(x.num === c.num && x.kind === kind)); storeCalls();
  if (tell) sendOrPend(c, { t: 'clearlog', kind });
  render();
}
function clearTab(kind) {
  if (kind === 'msg') {
    Array.from(S.contacts.values()).filter(c => c.ch || c.msgs.length).forEach(c => { clearChat(c, true); c.ch = false; });
    storeSaved();
    S.groups.forEach(g => { gClear(g); if (canDelete(g)) gSendAll(g, { t: 'gclear', gid: g.gid }, true); });
  } else {
    const nums = new Set(S.calls.filter(x => x.kind === kind).map(x => x.num));
    nums.forEach(n => clearLogWith(contactByNum(n), kind, true));
    S.missed[kind] = 0;
  }
  render();
}
function trashMenu() {
  if (S.tab === 'book') return ask('Xóa danh bạ?', 'Xóa toàn bộ tên đã lưu (chỉ trên máy này).', [['Hủy', ''], ['Xóa', 'r', () => { S.contacts.forEach(c => c.alias = ''); storeSaved(); render(); }]]);
  wipeDialog(S.tab);
}
/* Chọn mục cần xóa — xóa trên máy mình và máy người kia */
function wipeDialog(pre) {
  const nMsg = Array.from(S.contacts.values()).filter(c => c.ch || c.msgs.length).length + S.groups.size;
  const nVoice = (S.calls || []).filter(x => x.kind === 'voice').length;
  const nVideo = (S.calls || []).filter(x => x.kind === 'video').length;
  const row = (k, label, n) => '<label class="gchk"><input type="checkbox" class="wsel" value="' + k + '"' + (pre === k || pre === 'all' ? ' checked' : '') + '> ' + label + ' <small style="color:var(--mut);margin-left:auto">' + n + '</small></label>';
  $('mt').textContent = 'Xóa cả hai phía';
  $('mp').textContent = 'Chọn mục cần xóa. Xóa trên máy bạn và máy người kia (nhóm: chỉ trưởng/phó nhóm xóa được cho mọi người).';
  $('mp').style.display = 'block';
  $('mx').innerHTML = '<label class="gchk"><input type="checkbox" id="wAll"' + (pre === 'all' ? ' checked' : '') + '> <b>Chọn tất cả</b></label>' +
    row('msg', '💬 Tin nhắn', nMsg) + row('voice', '📞 Cuộc gọi', nVoice) + row('video', '🎥 Cuộc gọi video', nVideo);
  const sel = () => Array.from(document.querySelectorAll('.wsel'));
  $('wAll').onchange = e => sel().forEach(x => x.checked = e.target.checked);
  sel().forEach(x => x.onchange = () => { $('wAll').checked = sel().every(y => y.checked); });
  $('wAll').checked = sel().every(y => y.checked);
  const mb = $('mb'); mb.innerHTML = ''; mb.style.flexWrap = 'nowrap';
  const bc = document.createElement('button'); bc.className = 'btn'; bc.textContent = 'Hủy'; bc.onclick = () => $('modal').classList.remove('on');
  const bo = document.createElement('button'); bo.className = 'btn r'; bo.textContent = 'Xóa cả hai phía'; bo.onclick = () => {
    const ks = sel().filter(x => x.checked).map(x => x.value);
    if (!ks.length) { toast('Chưa chọn mục nào'); return; }
    $('modal').classList.remove('on');
    ks.forEach(k => clearTab(k));
    toast('Đã xóa ' + ks.map(k => ({ msg: 'tin nhắn', voice: 'cuộc gọi', video: 'cuộc gọi video' })[k]).join(', ') + ' ở cả hai phía');
  };
  mb.appendChild(bc); mb.appendChild(bo);
  $('modal').classList.add('on');
}
function setTab(t) { S.tab = t; if (t !== 'msg') S.missed[t] = 0; render(); }

/* ---------------- tin nhắn ---------------- */
function addMsg(c, m) {
  c.msgs.push(m);
  if (c.msgs.length > 500) { const old = c.msgs.shift(); if (old.file && old.file.url) URL.revokeObjectURL(old.file.url); }
  if (m.ttl > 0) setTimeout(() => delMsg(c, m.id), m.ttl * 1000);
  if (S.cur !== c && m.from === 'them') c.unread++;
  if (m.from !== 'sys') { c.last = Date.now(); if (!c.ch) { c.ch = true; c.saved = true; storeSaved(); } else saveContact(c); }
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
  if (tellPeer) sendOrPend(c, { t: 'clear' });
  if (S.cur === c) renderMsgs(); render();
}
function notifyMsg(c) {
  if (S.cur === c && NA.isForeground()) return;
  NA.vibrate(120);
  NA.notify('Gọi Mã Hóa', 'Bạn có tin nhắn mới', false);
}
async function sendText() {
  if (S.curG) return gSendText();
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
  if (S.curG) { await gSendFiles(Array.from(e.target.files || [])); e.target.value = ''; return; }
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
  const c = S.cur || S.curG; const m = c && c.msgs.find(x => x.id === id);
  if (!m || !m.file || !m.file.blob) return;
  ask('Lưu file ra máy?', 'File sẽ nằm trong Download/GoiMaHoa và KHÔNG tự xóa khi thoát app.', [
    ['Hủy', ''], ['Lưu', 'g', async () => { toast(NA.saveFile(m.file.name, m.file.mime, b64(await m.file.blob.arrayBuffer())), 4000); }]
  ]);
}
function viewImg(url) { const v = $('viewer'); v.innerHTML = '<img src="' + url + '">'; v.classList.add('on'); }

/* ---------------- giao diện ---------------- */
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id)); }
function setMyStatus(cls, t) { $('mydot').className = 'dot ' + cls; $('mydot').title = t; $('mystat').textContent = t; }
function showMyNum() { $('mynum').textContent = fmtNum(S.myNum); $('mycarrier').textContent = S.custom ? 'Số tự đặt' : carrierOf(S.myNum); $('mySafety').textContent = S.mySafety; }
function ago(t) {
  const d = new Date(t), now = new Date();
  return d.toDateString() === now.toDateString() ? hhmm(t) : d.getDate() + '/' + (d.getMonth() + 1) + ' ' + hhmm(t);
}
function render() {
  const list = $('list');
  S.tab = S.tab || 'msg';
  const unread = Array.from(S.contacts.values()).reduce((n, c) => n + (c.unread || 0), 0) + Array.from(S.groups.values()).reduce((n, g) => n + (g.unread || 0), 0);
  [['msg', unread], ['voice', S.missed.voice || 0], ['video', S.missed.video || 0], ['book', 0]].forEach(([t, n]) => {
    const el = $('tab_' + t); if (!el) return;
    el.classList.toggle('on', S.tab === t);
    el.querySelector('i').textContent = n ? n : '';
  });
  let html = '';
  if (S.tab === 'book') html = bookHtml();
  else if (S.tab === 'msg') {
    const arr = Array.from(S.contacts.values()).filter(c => c.num && (c.ch || c.msgs.length)).sort((a, b) => b.last - a.last);
    html = gListHtml() + arr.map(c => {
      const last = c.msgs.filter(m => m.from !== 'sys').slice(-1)[0];
      const prev = last ? (last.from === 'me' ? 'Bạn: ' : '') + (last.file ? '📎 ' + last.file.name : last.text) : '';
      return '<div class="item" onclick="openChat(\'' + c.num + '\')" oncontextmenu="contactMenu(\'' + c.num + '\');return false">' +
        '<div class="av">' + esc((c.alias || '#')[0].toUpperCase()) + '<span class="dot ' + (ready(c) ? 'on' : (c.connecting ? 'wait' : '')) + '"></span></div>' +
        '<div class="it"><b>' + esc(nameOf(c)) + '</b><small>' + esc(prev) + '</small></div>' +
        (c.unread ? '<span class="badge">' + c.unread + '</span>' : '') +
        '<button class="ib sm" onclick="event.stopPropagation();contactMenu(\'' + c.num + '\')">⋮</button></div>';
    }).join('');
  } else {
    const arr = (S.calls || []).filter(x => x.kind === S.tab);
    html = arr.map(e => {
      const c = contactByNum(e.num);
      const icon = e.dir === 'out' ? '<span class="cd out">↗</span>' : e.dir === 'in' ? '<span class="cd in">↙</span>' : '<span class="cd miss">↙</span>';
      const info = e.dur ? dur(e.dur) : ({ missed: 'Gọi nhỡ', rej: 'Đã từ chối', out: 'Không trả lời' }[e.dir] || '');
      return '<div class="item" onclick="redial(\'' + e.id + '\')">' +
        '<div class="av">' + (e.kind === 'video' ? '🎥' : '📞') + '</div>' +
        '<div class="it"><b' + (e.dir === 'missed' ? ' style="color:var(--red)"' : '') + '>' + esc(nameOf(c)) + '</b><small>' + icon + ' ' + ago(e.ts) + (info ? ' · ' + info : '') + '</small></div>' +
        '<button class="ib sm" onclick="event.stopPropagation();logMenu(\'' + e.id + '\')">⋮</button></div>';
    }).join('');
  }
  list.innerHTML = html;
  if (S.cur || S.curG) renderChatHead();
}
function redial(id) {
  const e = (S.calls || []).find(x => x.id === id); if (!e) return;
  openChat(e.num); startCall(e.kind === 'video');
}
function logMenu(id) {
  const e = (S.calls || []).find(x => x.id === id); if (!e) return;
  const c = contactByNum(e.num);
  ask(nameOf(c), fmtNum(e.num), [
    ['📞 Gọi thoại', '', () => { openChat(e.num); startCall(false); }],
    ['🎥 Gọi video', '', () => { openChat(e.num); startCall(true); }],
    ['💬 Nhắn tin', '', () => openChat(e.num)],
    [c.alias ? '✏️ Đổi tên' : '💾 Lưu vào danh bạ', '', () => renameContact(c)],
    ['🗑 Xóa mục này (2 bên)', 'r', () => delLog(id, true)],
    ['Đóng', '']
  ]);
}
function linkLabel(c) {
  if (direct(c)) return S.relayPolicy ? '🔒 Mã hóa · đang ẩn IP' : '🔒 Mã hóa · nối thẳng';
  return '🔒 Mã hóa · qua tổng đài';
}
function renderChatHead() {
  if (S.curG) return gRenderHead();
  const c = S.cur;
  $('cname').textContent = nameOf(c);
  const r = ready(c);
  $('cdot').className = 'dot ' + (r ? 'on' : (c.connecting ? 'wait' : ''));
  $('cstat').textContent = r ? linkLabel(c) : (c.connecting ? 'Đang kết nối…' : 'Ngoại tuyến');
}
function ttlText(s) { return s >= 3600 ? s / 3600 + ' giờ' : s >= 60 ? s / 60 + ' phút' : s + ' giây'; }
function renderMsgs() {
  const g = S.curG, c = S.cur;
  if (!g && !c) return;
  const msgs = g ? g.msgs : c.msgs;
  const box = $('msgs');
  if (!msgs.length) box.innerHTML = S.set.ttl ? '<div class="m sys">⏱ ' + ttlText(S.set.ttl) + '</div>' : '';
  else box.innerHTML = msgs.map(m => {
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
    const who = g && m.from === 'them' ? '<div class="who">' + esc(gName(m.who)) + '</div>' : '';
    const st = !g && m.from === 'me' ? (m.fail ? ' ❗' : (m.ok ? ' ✓✓' : ' ✓')) : '';
    return '<div class="m ' + m.from + '" oncontextmenu="' + (g ? 'gMsgMenu' : 'msgMenu') + '(\'' + m.id + '\');return false">' + who + inner + '<div class="meta">' + (m.ttl ? '⏱ ' : '') + hhmm(m.ts) + st + '</div></div>';
  }).join('');
  box.scrollTop = box.scrollHeight;
}
function openChat(num) {
  S.curG = null;
  const c = contactByNum(num); c.unread = 0;
  S.cur = c; show('chat'); renderChatHead(); renderMsgs(); render();
  if (!ready(c)) ensureConn(c);
}
function goHome() { S.cur = null; S.curG = null; show('home'); render(); }
function dialAction(kind) {
  if (!IS_APP && window.Notification && Notification.permission === 'default') { try { Notification.requestPermission(); } catch (e) { } }
  const num = cleanNum($('dialIn').value);
  if (!NUM_RE.test(num)) { toast('Số điện thoại gồm 10 số'); return; }
  if (num === S.myNum) { toast('Đây là số của chính bạn'); return; }
  $('dialIn').value = '';
  const c = contactByNum(num); saveContact(c); c.last = Date.now(); storeSaved();
  openChat(num);
  if (kind === 'voice') startCall(false);
  if (kind === 'video') startCall(true);
}
$('dialIn').addEventListener('input', e => { const v = cleanNum(e.target.value).slice(0, 10); e.target.value = v.length === 10 ? fmtNum(v) : v; });
const ta = $('txt');
function autoGrow() { ta.style.height = 'auto'; ta.style.height = Math.min(110, ta.scrollHeight) + 'px'; }
ta.addEventListener('input', autoGrow);
function copyNum() { if (!S.myNum) return; NA.copy(S.myNum); toast('Đã sao chép số'); }

function msgMenu(id) {
  const c = S.cur; const m = c && c.msgs.find(x => x.id === id); if (!m) return;
  const btns = [['Xóa ở cả hai máy', 'r', () => { delMsg(c, id); sendOrPend(c, { t: 'del', id }); }]];
  if (m.text) btns.unshift(['Sao chép', '', () => { NA.copy(m.text); toast('Đã sao chép'); }]);
  btns.push(['Đóng', '']);
  ask('Tin nhắn', '', btns);
}
function askSaveName(c) {
  if ($('modal').classList.contains('on') || S.call || S.gcall) return;
  ask('Lưu số ' + fmtNum(c.num) + '?', 'Đặt tên để lần sau gọi cho dễ.', [['Bỏ qua', ''], ['Lưu', 'g', () => {
    const v = ($('askIn').value || '').trim().slice(0, 30); if (!v) return;
    c.alias = v; c.saved = true; storeSaved(); render();
  }]], '');
}
function addContactDialog() {
  $('mt').textContent = 'Thêm vào danh bạ'; $('mp').style.display = 'none';
  $('mx').innerHTML = '<input id="nNum" inputmode="numeric" placeholder="Số điện thoại" style="margin-bottom:8px"><input id="nName" placeholder="Tên" maxlength="30" style="margin-bottom:12px">';
  const mb = $('mb'); mb.innerHTML = ''; mb.style.flexWrap = 'nowrap';
  const bc = document.createElement('button'); bc.className = 'btn'; bc.textContent = 'Hủy'; bc.onclick = () => $('modal').classList.remove('on');
  const bo = document.createElement('button'); bo.className = 'btn g'; bo.textContent = 'Lưu'; bo.onclick = () => {
    const n = cleanNum($('nNum').value), name = ($('nName').value || '').trim().slice(0, 30);
    if (!NUM_RE.test(n)) { toast('Số điện thoại gồm 10 số'); return; }
    if (n === S.myNum) { toast('Đây là số của bạn'); return; }
    if (!name) { toast('Nhập tên'); return; }
    $('modal').classList.remove('on');
    const c = contactByNum(n); c.alias = name; c.saved = true; c.last = c.last || Date.now(); storeSaved(); render();
  };
  mb.appendChild(bc); mb.appendChild(bo);
  $('modal').classList.add('on');
}
function bookHtml() {
  const arr = Array.from(S.contacts.values()).filter(c => c.num && c.saved && c.alias).sort((a, b) => a.alias.localeCompare(b.alias, 'vi'));
  return '<button class="btn g addbook" onclick="addContactDialog()">➕ Thêm số vào danh bạ</button>' + arr.map(c =>
    '<div class="item" onclick="contactMenu(\'' + c.num + '\')">' +
    '<div class="av">' + esc(c.alias[0].toUpperCase()) + '<span class="dot ' + (ready(c) ? 'on' : '') + '"></span></div>' +
    '<div class="it"><b>' + esc(c.alias) + '</b><small>' + fmtNum(c.num) + '</small></div>' +
    '<button class="ib sm" onclick="event.stopPropagation();openChat(\'' + c.num + '\')">💬</button>' +
    '<button class="ib sm" onclick="event.stopPropagation();openChat(\'' + c.num + '\');startCall(false)">📞</button>' +
    '<button class="ib sm" onclick="event.stopPropagation();renameContactNum(\'' + c.num + '\')">✏️</button></div>').join('');
}
function renameContactNum(num) { const c = S.contacts.get(num) || contactByNum(num); renameContact(c); }
function renameContact(c) {
  ask(c.alias ? 'Đổi tên' : 'Lưu vào danh bạ', fmtNum(c.num), [['Hủy', ''], ['Lưu', 'g', () => { c.alias = ($('askIn').value || '').trim().slice(0, 30); saveContact(c); storeSaved(); render(); }]], c.alias);
}
// Xóa lịch sử (tin nhắn + cuộc gọi) cả hai máy — GIỮ NGUYÊN số trong danh bạ
function clearHistoryBoth(c) {
  ask('Xóa lịch sử trò chuyện?', 'Xóa tin nhắn và lịch sử cuộc gọi với liên hệ này ở cả hai máy. Số đã lưu trong danh bạ vẫn được giữ.', [['Hủy', ''], ['Xóa', 'r', () => {
    clearChat(c, true); clearLogWith(c, 'voice', true); clearLogWith(c, 'video', true);
    c.ch = false;
    storeSaved(); render(); toast('Đã xóa lịch sử (giữ danh bạ)');
  }]]);
}
// Chỉ xóa số khỏi danh bạ — KHÔNG đụng tin nhắn/cuộc gọi
function removeFromBook(c) {
  ask('Xóa khỏi danh bạ?', 'Chỉ xóa số này khỏi danh bạ (trên máy bạn). Tin nhắn và cuộc gọi không bị ảnh hưởng.', [['Hủy', ''], ['Xóa', 'r', () => {
    c.saved = false; c.alias = ''; c.pinned = null; storeSaved(); render(); toast('Đã xóa khỏi danh bạ');
  }]]);
}
// Giữ tương thích: deleteContact = xóa lịch sử (không xóa danh bạ nữa)
function deleteContact(c) { clearHistoryBoth(c); }
function contactMenu(num) {
  const c = S.contacts.get(num); if (!c) return;
  const items = [
    ['💬 Nhắn tin', '', () => openChat(num)],
    ['📞 Gọi thoại', '', () => { openChat(num); startCall(false); }],
    ['🎥 Gọi video', '', () => { openChat(num); startCall(true); }],
    [c.alias ? '✏️ Đổi tên' : '💾 Lưu vào danh bạ', '', () => renameContact(c)],
    ['🧹 Xóa lịch sử (2 bên)', 'r', () => clearHistoryBoth(c)]
  ];
  if (c.saved && c.alias) items.push(['🗑 Xóa khỏi danh bạ', 'r', () => removeFromBook(c)]);
  items.push(['Đóng', '']);
  ask(nameOf(c), fmtNum(c.num), items);
}
function chatMenu() {
  if (S.curG) return gChatMenu();
  const c = S.cur; if (!c) return;
  const items = [
    ['✏️ Đặt tên', '', () => renameContact(c)],
    ['🔐 Mã an toàn', '', showPeerInfo],
    ['🧹 Xóa lịch sử trò chuyện (2 bên)', 'r', () => clearHistoryBoth(c)]
  ];
  if (c.saved && c.alias) items.push(['🗑 Xóa khỏi danh bạ', 'r', () => removeFromBook(c)]);
  items.push(['Đóng', '']);
  ask('Tùy chọn', '', items);
}
function showPeerInfo() {
  if (S.curG) return gMembersDialog();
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
/* ---------- quyền nhận cuộc gọi (Android) ---------- */
function permState() { try { return JSON.parse(NA.permStatus()); } catch (e) { return null; } }
function permRows(st) {
  const vendorName = /vivo|iqoo/.test(st.brand) ? 'Vivo' : /xiaomi|redmi|poco/.test(st.brand) ? 'Xiaomi' : /oppo|realme|oneplus/.test(st.brand) ? 'Oppo/Realme' : /huawei|honor/.test(st.brand) ? 'Huawei' : /samsung/.test(st.brand) ? 'Samsung' : '';
  return [
    ['overlay', st.overlay, 'Hiển thị trên ứng dụng khác', 'Để tự bật màn hình cuộc gọi khi app chạy nền / khóa máy'],
    ['ring', st.ring && st.notif, 'Thông báo cuộc gọi', 'Bật Thông báo, Biểu ngữ / Thông báo nổi, Hiện trên màn hình khóa, Âm thanh'],
    ['fullscreen', st.fullscreen, 'Thông báo toàn màn hình', 'Hiện cuộc gọi đè lên màn hình khóa'],
    ['battery', st.battery, 'Pin không hạn chế', 'Không bị Android cắt mạng khi tắt màn hình'],
    ['vendor', null, 'Quyền riêng của máy' + (vendorName ? ' ' + vendorName : ''), 'Bật: Hiện trên màn hình khóa, Bật cửa sổ khi chạy nền (pop-up nền), Tự khởi chạy']
  ];
}
function renderPerms() {
  if (!IS_APP || !NA.permStatus) return;
  const st = permState(); if (!st) return;
  $('permCard').style.display = 'block';
  $('permList').innerHTML = permRows(st).map(([k, ok, t, d]) =>
    '<div class="prow"><span>' + (ok === null ? '⚙️' : ok ? '✅' : '⚠️') + '</span><div><b>' + t + '</b><small>' + d + '</small></div>' +
    '<button class="btn ' + (ok === false ? 'g' : '') + '" onclick="NA.openPerm(\'' + k + '\')">' + (ok ? 'Xem' : 'Mở') + '</button></div>').join('');
}
function checkPermsFirstRun() {
  if (!IS_APP || !NA.permStatus) return;
  const st = permState(); if (!st) return;
  const missing = permRows(st).filter(r => r[1] === false);
  let shown = 0; try { shown = +localStorage.getItem('pm1') || 0; } catch (e) { }
  if (!missing.length || shown >= 2) return;
  try { localStorage.setItem('pm1', String(shown + 1)); } catch (e) { }
  ask('Cần bật quyền nhận cuộc gọi', 'Để cuộc gọi đến hiện màn hình nghe khi khóa máy hoặc app chạy ngầm, hãy bật ' + missing.length + ' quyền còn thiếu' + (/vivo|iqoo|xiaomi|redmi|poco|oppo|realme/.test(st.brand) ? ' và quyền riêng của máy' : '') + '.', [['Để sau', ''], ['Bật ngay', 'g', openSettings]]);
}
function openSettings() {
  ['keep', 'panic', 'onlyKnown', 'hideIp'].forEach(k => $('tg_' + k).classList.toggle('on', !!S.set[k]));
  $('selTtl').value = String(S.set.ttl);
  renderTurnList(); $('turnUrl').value = S.set.turnUrl; $('turnUser').value = S.set.turnUser; $('turnPass').value = S.set.turnPass;
  $('hideNote').textContent = S.set.hideIp ? (S.hasTurn ? 'Đang ẩn IP: người kia và nhà mạng của họ không thấy IP của bạn.' : 'Chưa có máy chủ chuyển tiếp nên chưa ẩn được IP.') : 'Đang tắt: kết nối thẳng 2 máy (nhanh hơn nhưng lộ IP với người kia).';
  renderPerms(); renderRing(); renderAppPass();
  show('settings');
}
function closeSettings() { show(S.cur ? 'chat' : 'home'); if (S.cur) renderMsgs(); }
function saveSetting(k, v) { S.set[k] = v; storeSettings(); }
async function toggleSetting(k) {
  S.set[k] = !S.set[k]; storeSettings();
  if (k === 'keep') {
    if (S.set.keep) { await persistIdentity(); toast('Số được giữ đến khi gỡ app'); }
    else { NA.secureSet('identity', ''); toast('Lần mở app sau sẽ có số mới'); }
  }
  if (k === 'hideIp') { closeAllConns(); startPeer(); }
  openSettings();
}
function saveTurn() {
  S.set.turnUrl = $('turnUrl').value.trim(); S.set.turnUser = $('turnUser').value.trim(); S.set.turnPass = $('turnPass').value.trim();
  storeSettings(); toast('Đã lưu, đang kết nối lại…');
  closeAllConns(); startPeer();
}
/* ---------- API TURN do người dùng thêm ---------- */
function turnLabel(u) { try { const x = new URL(u); return x.hostname; } catch (e) { return u.slice(0, 40); } }
function renderTurnList() {
  const arr = S.set.turnApis || [];
  const st = S.turnState || {};
  const icon = u => st[u] === 'ok' ? '✅' : st[u] === 'err' ? '⚠️' : st[u] === 'empty' ? '⚠️' : '⏺';
  const onCount = arr.filter(x => x.on).length + (TURN_API && !S.set.defOff ? 1 : 0);
  let h = '<details class="tlist"' + (S.turnOpen ? ' open' : '') + ' ontoggle="S.turnOpen=this.open"><summary>Danh sách API TURN (' + (arr.length + (TURN_API ? 1 : 0)) + ') · đang bật ' + onCount + '</summary>';
  if (TURN_API) h += '<div class="prow"><span>' + (S.set.defOff ? '⏸' : icon(TURN_API)) + '</span><div><b>API trong app</b><small>Mặc định' + (S.set.defOff ? ' · đang tắt' : ' · đang dùng') + '</small></div><button class="tg' + (S.set.defOff ? '' : ' on') + '" onclick="toggleTurn(-1)"></button></div>';
  arr.forEach((x, i) => {
    h += '<div class="prow"><span>' + (x.on ? icon(x.u) : '⏸') + '</span><div><b>API ' + (i + 1) + '</b><small>' + esc(turnLabel(x.u)) + (x.on ? (st[x.u] === 'err' ? ' · không lấy được' : ' · đang dùng') : ' · đang tắt') + '</small></div>' +
      '<button class="tg' + (x.on ? ' on' : '') + '" onclick="toggleTurn(' + i + ')"></button>' +
      '<button class="ib sm" onclick="removeTurn(' + i + ')" title="Xóa">🗑</button></div>';
  });
  if (!arr.length && !TURN_API) h += '<small style="color:var(--mut)">Chưa có</small>';
  h += '</details>';
  if (!onCount) h += '<div class="note" style="text-align:left;color:#f59e0b">⚠️ Đang tắt hết TURN: không ẩn được IP, Wi-Fi ↔ 4G có thể không nối được.</div>';
  $('turnList').innerHTML = h;
}
async function toggleTurn(i) {
  if (S.call || S.gcall) { toast('Đang trong cuộc gọi, hãy đổi sau'); return; }
  if (i < 0) S.set.defOff = !S.set.defOff;
  else { const x = S.set.turnApis[i]; if (!x) return; x.on = !x.on; }
  storeSettings(); S.turnOpen = true; renderTurnList();
  closeAllConns(); await startPeer(); renderTurnList();
}
function addTurnDialog() {
  ask('Thêm API TURN', 'Dán link lấy TURN (dạng https://…/api/v1/turn/credentials?apiKey=…)', [['Hủy', ''], ['Thêm', 'g', async () => {
    const u = cleanLink($('askIn').value);
    if (!/^https:\/\/[^\/\s]+\.[^\/\s]+\/\S*$/.test(u)) { toast('Link không hợp lệ (phải bắt đầu bằng https://)', 4000); return; }
    S.set.turnApis = S.set.turnApis || [];
    if (S.set.turnApis.some(x => x.u === u) || u === TURN_API) { toast('Link này đã có'); return; }
    toast('Đang kiểm tra link…', 9000);
    try { await fetchTurnList(u); }
    catch (e) {
      ask('Link chưa dùng được', 'Lỗi: ' + e.message + '\n\nKiểm tra lại:\n• Đã bấm Create Credential trên Metered chưa\n• Key là API Key của credential (Get credential → Show API Key), không phải Secret Key\n• Tên app đúng (phần trước .metered.live)', [['Đóng', '']]);
      return;
    }
    S.set.turnApis.push({ u, on: false }); storeSettings();
    S.turnState = S.turnState || {}; S.turnState[u] = 'ok';
    S.turnOpen = true; renderTurnList();
    toast('Link hợp lệ ✅ — bật công tắc để sử dụng', 3500);
  }]], '');
  const inp = $('askIn');
  ['autocapitalize', 'autocorrect', 'autocomplete'].forEach(a => inp.setAttribute(a, 'off'));
  inp.setAttribute('spellcheck', 'false'); inp.setAttribute('inputmode', 'url'); inp.placeholder = 'https://…';
}
function removeTurn(i) {
  const x = (S.set.turnApis || [])[i]; if (!x) return;
  ask('Xóa API ' + (i + 1) + '?', turnLabel(x.u), [['Hủy', ''], ['Xóa', 'r', async () => {
    const wasOn = x.on;
    S.set.turnApis.splice(i, 1); storeSettings(); S.turnOpen = true; renderTurnList();
    if (wasOn) { closeAllConns(); await startPeer(); renderTurnList(); }
  }]]);
}

/* ---------- mật khẩu mở app ---------- */
function showPasscode() {
  const el = document.getElementById('passlock');
  el.classList.add('on');
  setTimeout(() => { const i = document.getElementById('passInput'); if (i) { i.value = ''; i.focus(); } }, 100);
}
async function doPassUnlock() {
  const v = document.getElementById('passInput').value;
  if (await checkAppPass(v)) {
    S.unlocked = true;
    document.getElementById('passlock').classList.remove('on');
    document.getElementById('passInput').value = '';
  } else {
    toast('Mật khẩu không đúng', 2500);
    document.getElementById('passInput').value = '';
  }
}
function maybeLock() { if (appPassSet() && !S.unlocked) showPasscode(); }
function appPassDialog() {
  if (appPassSet()) {
    ask('Mật khẩu mở app', 'Bạn đã đặt mật khẩu.', [
      ['Đổi mật khẩu', '', () => setPassFlow()],
      ['Bỏ mật khẩu', 'r', () => ask('Bỏ mật khẩu mở app?', '', [['Hủy', ''], ['Bỏ', 'r', async () => { await setAppPass(''); renderAppPass(); toast('Đã bỏ mật khẩu'); }]])],
      ['Đóng', '']
    ]);
  } else setPassFlow();
}
function setPassFlow() {
  ask('Đặt mật khẩu mở app', 'Nhập mật khẩu (4 ký tự trở lên). Mỗi lần mở app sẽ phải nhập. Cuộc gọi đến vẫn hiện khi app chạy nền.', [['Hủy', ''], ['Tiếp', 'g', () => {
    const p1 = document.getElementById('askIn').value;
    if (!p1 || p1.length < 4) { toast('Mật khẩu ít nhất 4 ký tự'); return; }
    ask('Nhập lại mật khẩu', 'Nhập lại để xác nhận.', [['Hủy', ''], ['Lưu', 'g', async () => {
      if (document.getElementById('askIn').value !== p1) { toast('Hai lần nhập không khớp'); return; }
      await setAppPass(p1); S.unlocked = true; renderAppPass(); toast('Đã đặt mật khẩu mở app');
    }]], '');
    const i = document.getElementById('askIn'); i.type = 'password'; i.setAttribute('inputmode', 'numeric');
  }]], '');
  const i = document.getElementById('askIn'); i.type = 'password'; i.setAttribute('inputmode', 'numeric');
}
function renderAppPass() { const el = document.getElementById('appPassState'); if (el) el.textContent = appPassSet() ? 'Đang bật' : 'Chưa đặt'; }
window.showPasscode = showPasscode; window.maybeLock = maybeLock;

/* ---------- màn hình kích hoạt (app người dùng: chỉ kiểm tra, không tạo mã) ---------- */
async function showLock() {
  const code = await deviceCodeShow();
  const el = document.getElementById('lock');
  const exp = NA.secureGet('actExpired') === '1';
  const t = document.getElementById('lkTitle'), d = document.getElementById('lkDesc');
  if (t) t.textContent = exp ? '⏰ Hết hạn sử dụng' : '🔒 Kích hoạt ứng dụng';
  if (d) d.innerHTML = exp
    ? 'Thời hạn dùng app đã hết. Gửi <b>mã máy mới</b> bên dưới cho người quản lý để nhận <b>mã gia hạn</b>. Dữ liệu trong app vẫn giữ nguyên.'
    : 'Ứng dụng cần được kích hoạt trước khi dùng. Gửi <b>mã máy</b> bên dưới cho người quản lý để nhận <b>mã mở khóa</b>.';
  el.querySelector('#lkCode').textContent = code;
  el.classList.add('on');
}
function copyDevCode() { const t = document.getElementById('lkCode').textContent; NA.copy(t.replace(/-/g, '')); toast('Đã sao chép mã máy'); }
async function doActivate() {
  const v = document.getElementById('lkInput').value;
  if (!v.trim()) { toast('Nhập mã mở khóa'); return; }
  const r = await tryActivate(v);
  if (r !== false) {
    document.getElementById('lock').classList.remove('on');
    document.getElementById('lkInput').value = '';
    toast(r === 0 ? 'Mở khóa thành công • Vĩnh viễn' : 'Mở khóa thành công • Thời hạn ' + actDurText(r * 60000) + ', tính từ bây giờ', 4000);
    if (!(window.S && S.peer)) startApp().then(maybeLock); // gia hạn khi app đang chạy: không khởi động lại
  } else {
    toast('Mã mở khóa không đúng hoặc không phải của máy này', 4000);
  }
}
window.showLock = showLock;
// kiểm tra hạn dùng khi app đang mở và mỗi khi quay lại app
async function checkExpiry() {
  if (!gateOn()) return;
  const l = document.getElementById('lock');
  if (l && l.classList.contains('on')) return;
  if (!(await isActivated())) showLock();
}
setInterval(checkExpiry, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkExpiry(); });

/* ---------- nhạc chuông ---------- */
const BUILTIN_RINGS = [['sys', 'Mặc định của máy'], ['t:codien', 'Cổ điển'], ['t:nhenhang', 'Nhẹ nhàng'], ['t:dientu', 'Điện tử'], ['t:giaidieu', 'Giai điệu']];
function ringName(id) {
  const b = BUILTIN_RINGS.find(x => x[0] === id); if (b) return b[1];
  const c = (S.set.rings || []).find(x => x.id === id); return c ? c.name : 'Mặc định của máy';
}
function renderRing() { const el = $('ringName'); if (el) el.textContent = ringName(S.set.ring); if (NA.setRing) NA.setRing(S.set.ring || 'sys'); }
function previewRing(id) {
  if (IS_APP && NA.previewRing) { NA.previewRing(id); return; }
  stopRing(); try { ringAudio = new Audio(ringSrc(id)); ringAudio.play().catch(() => { }); setTimeout(stopRing, 8000); } catch (e) { }
}
function ringDialog() {
  const all = BUILTIN_RINGS.map(x => ({ id: x[0], name: x[1], mine: false })).concat((S.set.rings || []).map(x => ({ id: x.id, name: x.name, mine: true })));
  $('mt').textContent = '🔔 Nhạc chuông';
  $('mp').textContent = 'Chuông reo khi có cuộc gọi đến. Thêm bài nhạc trong máy (có lời hoặc không lời).'; $('mp').style.display = 'block';
  $('mx').innerHTML = '<div class="glist">' + all.map(r =>
    '<label class="gchk"><input type="radio" name="rsel" value="' + esc(r.id) + '"' + (r.id === (S.set.ring || 'sys') ? ' checked' : '') + '> <span style="flex:1">' + esc(r.name) + (r.mine ? ' <small style="color:var(--mut)">(đã thêm)</small>' : '') + '</span>' +
    '<button class="ib sm" type="button" onclick="event.preventDefault();previewRing(\'' + esc(r.id) + '\')">▶</button>' +
    (r.mine ? '<button class="ib sm" type="button" onclick="event.preventDefault();removeRing(\'' + esc(r.id) + '\')">🗑</button>' : '') + '</label>').join('') + '</div>' +
    (IS_APP ? '<button class="btn" style="width:100%;margin-top:10px" onclick="pickRing()">➕ Thêm nhạc chuông từ máy</button>' : '');
  const mb = $('mb'); mb.innerHTML = ''; mb.style.flexWrap = 'nowrap';
  const bc = document.createElement('button'); bc.className = 'btn'; bc.textContent = 'Đóng'; bc.onclick = () => { stopRing(); $('modal').classList.remove('on'); };
  const bo = document.createElement('button'); bo.className = 'btn g'; bo.textContent = 'Chọn'; bo.onclick = () => {
    const v = (document.querySelector('input[name=rsel]:checked') || {}).value || 'sys';
    S.set.ring = v; storeSettings(); renderRing(); stopRing(); $('modal').classList.remove('on'); toast('Đã chọn nhạc chuông: ' + ringName(v));
  };
  mb.appendChild(bc); mb.appendChild(bo);
  $('modal').classList.add('on');
}
function pickRing() {
  let inp = $('ringIn');
  if (!inp) { inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'audio/*'; inp.id = 'ringIn'; inp.style.display = 'none'; document.body.appendChild(inp); }
  S.picking = true; inp.value = '';
  inp.onchange = async () => {
    S.picking = false;
    const f = inp.files && inp.files[0]; if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast('File quá lớn (tối đa 20 MB)'); return; }
    toast('Đang thêm nhạc chuông…');
    const id = NA.addRingtone(f.name, b64(await f.arrayBuffer()));
    if (!id) { toast('Không thêm được file này'); return; }
    S.set.rings = S.set.rings || [];
    S.set.rings.push({ id: 'f:' + id, name: f.name.replace(/\.[^.]+$/, '').slice(0, 40) });
    S.set.ring = 'f:' + id; storeSettings(); renderRing();
    toast('Đã thêm và chọn: ' + ringName(S.set.ring)); ringDialog();
  };
  inp.click();
  setTimeout(() => S.picking = false, 60000);
}
function removeRing(id) {
  S.set.rings = (S.set.rings || []).filter(x => x.id !== id);
  if (NA.delRingtone && id.startsWith('f:')) NA.delRingtone(id.slice(2));
  if (S.set.ring === id) S.set.ring = 'sys';
  storeSettings(); renderRing(); ringDialog();
}

/* ---------- tự đặt số ---------- */
function customNumDialog() {
  if (S.call || S.gcall) { toast('Đang trong cuộc gọi'); return; }
  ask('Tự đặt số', 'Nhập đủ 10 số. Người đã lưu số cũ của bạn sẽ không liên lạc được qua số cũ nữa.', [['Hủy', ''], ['Đặt số', 'g', async () => {
    const n = cleanNum($('askIn').value);
    if (!NUM_RE.test(n)) { toast('Số phải đủ 10 chữ số'); return; }
    if (n === S.myNum) { toast('Đây đang là số của bạn'); return; }
    if (S.contacts.has(n)) { toast('Số này đang có trong danh bạ của bạn'); return; }
    const prev = NA.secureGet('customNum') || '';
    await persistIdentity();            // giữ nguyên khóa hiện tại
    NA.secureSet('customNum', n);
    S.claiming = { num: n, prev };
    closeAllConns(); S.cur = null; S.curG = null;
    await loadOrCreateIdentity(false); showMyNum(); render();
    startPeer();
  }]], '');
  const inp = $('askIn'); inp.setAttribute('inputmode', 'numeric'); inp.maxLength = 12; inp.placeholder = '0xxx xxx xxx';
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
  ask('Đổi sang số mới?', 'Số hiện tại bị hủy vĩnh viễn, tin nhắn trong phiên bị xóa. Danh bạ vẫn giữ.', [['Hủy', ''], ['Đổi số', 'r', async () => {
    S.byRoute.forEach(c => clearChat(c, false));
    closeAllConns(); S.cur = null;
    NA.secureSet('customNum', '');
    await loadOrCreateIdentity(true); showMyNum(); render(); startPeer();
    toast('Số mới: ' + fmtNum(S.myNum));
  }]]);
}
function clearSaved() {
  ask('Xóa toàn bộ danh bạ?', 'Xóa tất cả số đã lưu trong app (chỉ trên máy này).', [['Hủy', ''], ['Xóa', 'r', () => { S.contacts.forEach(c => { c.saved = false; c.alias = ''; c.ch = false; }); S.calls = []; storeCalls(); storeSaved(); render(); toast('Đã xóa danh bạ'); }]]);
}
function wipeAll() {
  if (S.call) endCall('', true);
  if (S.gcall) gEnd(true);
  S.groups.forEach(g => g.msgs.forEach(wipeMsg));
  S.byRoute.forEach(c => { c.msgs.forEach(wipeMsg); c.msgs = []; c.queue = []; });
  closeAllConns();
  try { S.peer && S.peer.destroy(); } catch (e) { }
  if (!S.set.keep) NA.secureSet('identity', '');
  S.keys = null; S.pubRaw = null;
  document.body.innerHTML = '';
  NA.exitApp();
}
function confirmExit() {
  ask('Thoát & xóa sạch?', 'Toàn bộ tin nhắn, file, cuộc gọi trong phiên bị xóa khỏi RAM, app tắt hẳn.' + (S.set.keep ? '' : '\nSố hiện tại cũng bị hủy.'), [['Hủy', ''], ['Thoát & xóa', 'r', wipeAll]]);
}
window.handleBack = function () {
  if ($('viewer').classList.contains('on')) { $('viewer').classList.remove('on'); return true; }
  if ($('modal').classList.contains('on')) { $('modal').classList.remove('on'); return true; }
  if (S.call || S.gcall) return true;
  if ($('settings').classList.contains('on')) { closeSettings(); return true; }
  if (S.cur) { goHome(); return true; }
  return false;
};
window.onAppForeground = function () {
  maybeLock();
  if ($('settings').classList.contains('on')) renderPerms();
  if (S.cur) { S.cur.unread = 0; renderMsgs(); } render();
  if (S.peer && S.peer.destroyed) startPeer();
  else if (S.peer && S.peer.disconnected) { try { S.peer.reconnect(); } catch (e) { startPeer(); } }
};
if (!IS_APP) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') onAppForeground(); });
window.onAppBackground = function () {
  if (!S.call && !S.gcall) S.unlocked = false; // khóa lại, lần mở sau nhập mật khẩu
  if (S.set.panic && !S.picking && !S.call && !S.gcall) wipeAll();
};
