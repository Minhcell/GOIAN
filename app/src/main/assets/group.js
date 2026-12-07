'use strict';
/* =====================================================================
   NHÓM — không có máy chủ lưu nhóm. Thông tin nhóm & tin nhắn được gửi
   (mã hóa đầu-cuối) tới TỪNG thành viên qua kết nối 2 người.
   Vai trò: lead = trưởng nhóm (toàn quyền), dep = phó nhóm (xóa tin, thêm/bớt thành viên thường),
            mem = thành viên (nhắn, gọi).
   ===================================================================== */
const G_MAX = 8;
const ROLE_NAME = { lead: 'Trưởng nhóm', dep: 'Phó nhóm', mem: 'Thành viên' };
S.groups = new Map();
S.curG = null;
S.gcall = null;

/* ---------- lưu trữ (mã hóa Keystore / IndexedDB) ---------- */
function loadGroups() {
  try {
    JSON.parse(NA.secureGet('groups') || '[]').forEach(x => {
      if (!x || !/^[0-9a-f]{16}$/.test(x.gid) || !x.members || !x.members[S.myNum]) return;
      S.groups.set(x.gid, { gid: x.gid, name: String(x.name || 'Nhóm').slice(0, 40), members: x.members, ver: +x.ver || 1, last: +x.last || 0, msgs: [], unread: 0 });
    });
  } catch (e) { }
}
function storeGroups() {
  const arr = [];
  S.groups.forEach(g => arr.push({ gid: g.gid, name: g.name, members: g.members, ver: g.ver, last: g.last }));
  NA.secureSet('groups', JSON.stringify(arr));
}
const myRole = g => g.members[S.myNum] || '';
const canDelete = g => ['lead', 'dep'].includes(myRole(g));
const canAdd = g => ['lead', 'dep'].includes(myRole(g));
const gMembers = g => Object.keys(g.members).filter(n => n !== S.myNum);
const gInfo = g => ({ gid: g.gid, name: g.name, members: g.members, ver: g.ver });

/* gửi tới mọi thành viên khác (tin thường: hàng đợi trong phiên; lệnh quan trọng: giữ lại tới khi có xác nhận) */
function gSendAll(g, o, persist) {
  gMembers(g).forEach(n => {
    const c = contactByNum(n);
    if (persist) sendOrPend(c, Object.assign({}, o));
    else sendTo(c, Object.assign({}, o));
  });
}

/* ---------- tạo / sửa nhóm ---------- */
function createGroupDialog() {
  const list = Array.from(S.contacts.values()).filter(c => c.num && c.saved).sort((a, b) => b.last - a.last);
  $('mt').textContent = 'Tạo nhóm';
  $('mp').style.display = 'none';
  $('mx').innerHTML = '<input id="gName" placeholder="Tên nhóm" maxlength="40" style="margin-bottom:10px">' +
    '<div class="glist">' + list.map(c => '<label class="gchk"><input type="checkbox" value="' + c.num + '"> ' + esc(nameOf(c)) + '</label>').join('') + '</div>' +
    '<input id="gAdd" inputmode="numeric" placeholder="Thêm số khác (cách nhau dấu phẩy)" style="margin-top:8px">';
  const mb = $('mb'); mb.innerHTML = ''; mb.style.flexWrap = 'nowrap';
  const bc = document.createElement('button'); bc.className = 'btn'; bc.textContent = 'Hủy'; bc.onclick = () => $('modal').classList.remove('on');
  const bo = document.createElement('button'); bo.className = 'btn g'; bo.textContent = 'Tạo'; bo.onclick = () => {
    const nums = new Set(Array.from(document.querySelectorAll('.gchk input:checked')).map(x => x.value));
    ($('gAdd').value || '').split(/[,;\s]+/).map(cleanNum).filter(n => NUM_RE.test(n) && n !== S.myNum).forEach(n => nums.add(n));
    if (!nums.size) { toast('Chọn ít nhất 1 người'); return; }
    if (nums.size + 1 > G_MAX) { toast('Nhóm tối đa ' + G_MAX + ' người'); return; }
    $('modal').classList.remove('on');
    const members = { [S.myNum]: 'lead' }; nums.forEach(n => members[n] = 'mem');
    const g = { gid: rid(8), name: ($('gName').value || '').trim().slice(0, 40) || 'Nhóm mới', members, ver: 1, last: Date.now(), msgs: [], unread: 0 };
    S.groups.set(g.gid, g); storeGroups();
    nums.forEach(n => saveContact(contactByNum(n)));
    gSendAll(g, { t: 'ginfo', g: gInfo(g) }, true);
    gSys(g, 'Đã tạo nhóm');
    openGroup(g.gid);
  };
  mb.appendChild(bc); mb.appendChild(bo);
  $('modal').classList.add('on');
}
function gUpdate(g, mutate) {
  const before = JSON.stringify(g.members);
  mutate(g);
  g.ver++; storeGroups();
  // gửi cho cả thành viên mới lẫn người vừa bị xóa (để họ biết mình đã ra khỏi nhóm)
  const old = Object.keys(JSON.parse(before));
  const all = new Set([...old, ...Object.keys(g.members)]); all.delete(S.myNum);
  all.forEach(n => sendOrPend(contactByNum(n), { t: 'ginfo', g: gInfo(g) }));
  render(); if (S.curG === g) gRenderHead();
}

/* nhận thông tin nhóm từ người khác — kiểm tra quyền theo bản đang có */
function onGInfo(c, gi) {
  if (!gi || !/^[0-9a-f]{16}$/.test(gi.gid) || typeof gi.members !== 'object') return;
  const members = {};
  Object.keys(gi.members).slice(0, G_MAX).forEach(n => { if (NUM_RE.test(n) && ['lead', 'dep', 'mem'].includes(gi.members[n])) members[n] = gi.members[n]; });
  const leads = Object.keys(members).filter(n => members[n] === 'lead');
  if (leads.length !== 1) return;
  let g = S.groups.get(gi.gid);
  if (!g) {
    // nhóm mới: người gửi phải là trưởng hoặc phó, và mình có tên trong nhóm
    if (!['lead', 'dep'].includes(members[c.num]) || !members[S.myNum]) return;
    g = { gid: gi.gid, name: String(gi.name || 'Nhóm').slice(0, 40), members, ver: +gi.ver || 1, last: Date.now(), msgs: [], unread: 0 };
    S.groups.set(g.gid, g); storeGroups();
    Object.keys(members).forEach(n => { if (n !== S.myNum) contactByNum(n); });
    gSys(g, nameOf(c) + ' đã thêm bạn vào nhóm');
    render(); return;
  }
  if (+gi.ver <= g.ver) return;
  const role = g.members[c.num];
  if (!['lead', 'dep'].includes(role)) return;
  if (role === 'dep') {
    // phó nhóm: không được đổi vai trò, không được đụng tới trưởng/phó
    for (const n of new Set([...Object.keys(g.members), ...Object.keys(members)])) {
      const a = g.members[n], b = members[n];
      if (a === b) continue;
      if (a === 'lead' || a === 'dep' || b === 'lead' || b === 'dep') return;
    }
  }
  if (!members[S.myNum]) { // mình bị xóa khỏi nhóm
    g.msgs.forEach(wipeMsg); S.groups.delete(g.gid); storeGroups();
    if (S.curG === g) goHome();
    toast('Bạn đã bị xóa khỏi nhóm "' + g.name + '"'); render(); return;
  }
  const oldName = g.name;
  g.name = String(gi.name || g.name).slice(0, 40); g.members = members; g.ver = +gi.ver; storeGroups();
  if (oldName !== g.name) gSys(g, 'Nhóm đổi tên thành "' + g.name + '"');
  Object.keys(members).forEach(n => { if (n !== S.myNum) contactByNum(n); });
  render(); if (S.curG === g) gRenderHead();
}

/* ---------- tin nhắn nhóm ---------- */
function gSys(g, text) { g.msgs.push({ id: rid(6), from: 'sys', text, ts: Date.now() }); if (S.curG === g) renderMsgs(); }
function gAddMsg(g, m) {
  g.msgs.push(m);
  if (g.msgs.length > 500) wipeMsg(g.msgs.shift());
  if (m.ttl > 0) setTimeout(() => gDelMsg(g, m.id), m.ttl * 1000);
  g.last = Date.now();
  if (S.curG !== g && m.who !== S.myNum) g.unread++;
  if (S.curG === g) renderMsgs(); else render();
}
function gDelMsg(g, id) {
  const i = g.msgs.findIndex(x => x.id === id); if (i < 0) return;
  wipeMsg(g.msgs[i]); g.msgs.splice(i, 1);
  if (S.curG === g) renderMsgs(); else render();
}
function gClear(g) { g.msgs.forEach(wipeMsg); g.msgs = []; g.unread = 0; if (S.curG === g) renderMsgs(); render(); }

function onGroupData(c, d) {
  if (d.t === 'ginfo') { onGInfo(c, d.g); if (d.oid) opAck(c, d); return true; }
  if (!/^g(msg|file|del|clear|quit|call|join|leave|ring)$/.test(d.t)) return false;
  const g = S.groups.get(String(d.gid || ''));
  if (d.oid) opAck(c, d);
  if (!g || !g.members[c.num]) return true; // không phải thành viên → bỏ
  const role = g.members[c.num];
  switch (d.t) {
    case 'gmsg':
      if (typeof d.text !== 'string' || g.msgs.some(x => x.id === String(d.id))) return true;
      gAddMsg(g, { id: String(d.id), from: 'them', who: c.num, text: d.text.slice(0, 20000), ts: Date.now(), ttl: +d.ttl || 0 });
      if (!(S.curG === g && NA.isForeground())) { NA.vibrate(120); NA.notify('Gọi Mã Hóa', 'Tin nhắn nhóm mới', false); }
      return true;
    case 'gfile': {
      if (!(d.data && d.data.byteLength !== undefined) || g.msgs.some(x => x.id === String(d.id))) return true;
      const blob = new Blob([d.data], { type: String(d.mime || 'application/octet-stream') });
      gAddMsg(g, { id: String(d.id), from: 'them', who: c.num, file: { name: String(d.name || 'file'), mime: blob.type, size: blob.size, url: URL.createObjectURL(blob), blob }, ts: Date.now(), ttl: +d.ttl || 0 });
      return true;
    }
    case 'gdel': if (['lead', 'dep'].includes(role)) gDelMsg(g, String(d.id)); return true;
    case 'gclear': if (['lead', 'dep'].includes(role)) { gClear(g); gSys(g, ROLE_NAME[role] + ' đã xóa toàn bộ tin nhắn'); } return true;
    case 'gquit':
      if (myRole(g) === 'lead' && role !== 'lead') gUpdate(g, x => { delete x.members[c.num]; });
      return true;
    case 'gcall': case 'gjoin': case 'gleave': case 'gring':
      onGCallSignal(g, c, d); return true;
  }
  return true;
}

async function gSendText() {
  const g = S.curG; const t = $('txt'); const text = t.value.trim();
  if (!g || !text) return;
  t.value = ''; autoGrow();
  const m = { id: rid(8), from: 'me', who: S.myNum, text, ts: Date.now(), ttl: S.set.ttl };
  gAddMsg(g, m);
  gSendAll(g, { t: 'gmsg', gid: g.gid, id: m.id, text, ttl: S.set.ttl });
}
async function gSendFiles(files) {
  const g = S.curG; if (!g) return;
  for (const f of files) {
    if (f.size > 25 * 1024 * 1024) { toast(f.name + ' quá lớn (nhóm tối đa 25 MB)'); continue; }
    const buf = await f.arrayBuffer();
    const blob = new Blob([buf], { type: f.type || 'application/octet-stream' });
    const m = { id: rid(8), from: 'me', who: S.myNum, file: { name: f.name, mime: blob.type, size: f.size, url: URL.createObjectURL(blob), blob }, ts: Date.now(), ttl: S.set.ttl };
    gAddMsg(g, m);
    gSendAll(g, { t: 'gfile', gid: g.gid, id: m.id, name: f.name, mime: blob.type, size: f.size, data: buf, ttl: S.set.ttl });
  }
}

/* ---------- giao diện nhóm ---------- */
function openGroup(gid) {
  const g = S.groups.get(gid); if (!g) return;
  S.cur = null; S.curG = g; g.unread = 0;
  show('chat'); gRenderHead(); renderMsgs(); render();
  gMembers(g).forEach(n => { const c = contactByNum(n); if (!ready(c)) { c.quiet = true; ensureConn(c, 15000).then(() => setTimeout(() => c.quiet = false, 8000)); } });
}
function gRenderHead() {
  const g = S.curG; if (!g) return;
  $('cname').textContent = '👥 ' + g.name;
  const on = gMembers(g).filter(n => ready(contactByNum(n))).length;
  $('cdot').className = 'dot ' + (on ? 'on' : '');
  $('cstat').textContent = Object.keys(g.members).length + ' thành viên · ' + on + ' trực tuyến · ' + ROLE_NAME[myRole(g)];
}
function gName(num) { return num === S.myNum ? 'Bạn' : nameOf(contactByNum(num)); }
function gMsgMenu(id) {
  const g = S.curG; const m = g && g.msgs.find(x => x.id === id); if (!m) return;
  const btns = [];
  if (m.text) btns.push(['Sao chép', '', () => { NA.copy(m.text); toast('Đã sao chép'); }]);
  if (canDelete(g)) btns.push(['Xóa với mọi người', 'r', () => { gDelMsg(g, id); gSendAll(g, { t: 'gdel', gid: g.gid, id }, true); }]);
  btns.push(['Đóng', '']);
  ask('Tin nhắn nhóm', '', btns);
}
function gChatMenu() {
  const g = S.curG; if (!g) return;
  const btns = [['👥 Thành viên (' + Object.keys(g.members).length + ')', '', gMembersDialog]];
  if (canAdd(g)) btns.push(['➕ Thêm thành viên', '', gAddDialog]);
  if (myRole(g) === 'lead') btns.push(['✏️ Đổi tên nhóm', '', () => ask('Tên nhóm', '', [['Hủy', ''], ['Lưu', 'g', () => { const v = ($('askIn').value || '').trim().slice(0, 40); if (v) gUpdate(g, x => x.name = v); }]], g.name)]);
  if (canDelete(g)) btns.push(['🧹 Xóa toàn bộ tin nhắn (mọi người)', 'r', () => ask('Xóa toàn bộ tin nhắn nhóm?', 'Tin nhắn bị xóa trên máy của tất cả thành viên.', [['Hủy', ''], ['Xóa', 'r', () => { gClear(g); gSendAll(g, { t: 'gclear', gid: g.gid }, true); }]])]);
  if (myRole(g) === 'lead') btns.push(['🗑 Giải tán nhóm', 'r', () => ask('Giải tán nhóm?', 'Nhóm và toàn bộ tin nhắn bị xóa trên máy mọi người.', [['Hủy', ''], ['Giải tán', 'r', () => {
    gSendAll(g, { t: 'gclear', gid: g.gid }, true);
    gUpdate(g, x => { Object.keys(x.members).forEach(n => { if (n !== S.myNum) delete x.members[n]; }); });
    gClear(g); S.groups.delete(g.gid); storeGroups(); goHome();
  }]])]);
  else btns.push(['🚪 Rời nhóm', 'r', () => ask('Rời nhóm?', '', [['Hủy', ''], ['Rời', 'r', () => {
    gSendAll(g, { t: 'gquit', gid: g.gid }, true);
    gClear(g); S.groups.delete(g.gid); storeGroups(); goHome();
  }]])]);
  btns.push(['Đóng', '']);
  ask(g.name, '', btns);
}
function gMembersDialog() {
  const g = S.curG; if (!g) return;
  const order = { lead: 0, dep: 1, mem: 2 };
  const nums = Object.keys(g.members).sort((a, b) => order[g.members[a]] - order[g.members[b]]);
  $('mt').textContent = 'Thành viên';
  $('mp').style.display = 'none';
  $('mx').innerHTML = '<div class="glist">' + nums.map(n => {
    const c = n === S.myNum ? null : contactByNum(n);
    return '<div class="gmem" onclick="gMemberMenu(\'' + n + '\')"><span class="dot ' + (c ? (ready(c) ? 'on' : '') : 'on') + '"></span><div style="flex:1"><b>' + esc(gName(n)) + '</b><small>' + fmtNum(n) + '</small></div><span class="grole ' + g.members[n] + '">' + ROLE_NAME[g.members[n]] + '</span></div>';
  }).join('') + '</div>';
  const mb = $('mb'); mb.innerHTML = '';
  const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Đóng'; b.onclick = () => $('modal').classList.remove('on'); mb.appendChild(b);
  $('modal').classList.add('on');
}
function gMemberMenu(n) {
  const g = S.curG; if (!g || n === S.myNum) return;
  const me = myRole(g), r = g.members[n];
  const btns = [['💬 Nhắn riêng', '', () => openChat(n)]];
  if (me === 'lead') {
    if (r === 'mem') btns.push(['⭐ Đặt làm phó nhóm', 'g', () => gUpdate(g, x => x.members[n] = 'dep')]);
    if (r === 'dep') btns.push(['Bỏ quyền phó nhóm', '', () => gUpdate(g, x => x.members[n] = 'mem')]);
    btns.push(['👑 Chuyển trưởng nhóm', '', () => ask('Chuyển trưởng nhóm?', gName(n) + ' sẽ thành trưởng nhóm, bạn thành phó nhóm.', [['Hủy', ''], ['Chuyển', 'r', () => gUpdate(g, x => { x.members[n] = 'lead'; x.members[S.myNum] = 'dep'; })]])]);
  }
  if ((me === 'lead') || (me === 'dep' && r === 'mem')) btns.push(['Xóa khỏi nhóm', 'r', () => gUpdate(g, x => { delete x.members[n]; })]);
  btns.push(['Đóng', '']);
  ask(gName(n), ROLE_NAME[r] + ' · ' + fmtNum(n), btns);
}
function gAddDialog() {
  const g = S.curG; if (!g) return;
  const list = Array.from(S.contacts.values()).filter(c => c.num && c.saved && !g.members[c.num]);
  $('mt').textContent = 'Thêm thành viên';
  $('mp').style.display = 'none';
  $('mx').innerHTML = '<div class="glist">' + list.map(c => '<label class="gchk"><input type="checkbox" value="' + c.num + '"> ' + esc(nameOf(c)) + '</label>').join('') + '</div>' +
    '<input id="gAdd" inputmode="numeric" placeholder="Thêm số khác (cách nhau dấu phẩy)" style="margin-top:8px">';
  const mb = $('mb'); mb.innerHTML = ''; mb.style.flexWrap = 'nowrap';
  const bc = document.createElement('button'); bc.className = 'btn'; bc.textContent = 'Hủy'; bc.onclick = () => $('modal').classList.remove('on');
  const bo = document.createElement('button'); bo.className = 'btn g'; bo.textContent = 'Thêm'; bo.onclick = () => {
    const nums = new Set(Array.from(document.querySelectorAll('.gchk input:checked')).map(x => x.value));
    ($('gAdd').value || '').split(/[,;\s]+/).map(cleanNum).filter(n => NUM_RE.test(n) && n !== S.myNum && !g.members[n]).forEach(n => nums.add(n));
    if (!nums.size) { toast('Chưa chọn ai'); return; }
    if (Object.keys(g.members).length + nums.size > G_MAX) { toast('Nhóm tối đa ' + G_MAX + ' người'); return; }
    $('modal').classList.remove('on');
    nums.forEach(n => saveContact(contactByNum(n)));
    gUpdate(g, x => nums.forEach(n => x.members[n] = 'mem'));
    gSys(g, 'Đã thêm ' + nums.size + ' thành viên');
  };
  mb.appendChild(bc); mb.appendChild(bo);
  $('modal').classList.add('on');
}
function gListHtml() {
  return Array.from(S.groups.values()).sort((a, b) => b.last - a.last).map(g => {
    const last = g.msgs.filter(m => m.from !== 'sys').slice(-1)[0];
    const prev = last ? gName(last.who) + ': ' + (last.file ? '📎 ' + last.file.name : last.text) : (Object.keys(g.members).length + ' thành viên');
    return '<div class="item" onclick="openGroup(\'' + g.gid + '\')"><div class="av">👥</div>' +
      '<div class="it"><b>' + esc(g.name) + '</b><small>' + esc(prev) + '</small></div>' +
      (g.unread ? '<span class="badge">' + g.unread + '</span>' : '') + '</div>';
  }).join('');
}

/* ---------- gọi nhóm (lưới: mỗi máy nối thẳng với từng máy khác) ---------- */
async function gStartCall(video) {
  const g = S.curG; if (!g) return;
  if (S.call || S.gcall) { toast('Đang có cuộc gọi khác'); return; }
  let stream;
  try { stream = await getMedia(video); } catch (e) { toast('Không mở được micro/camera'); return; }
  S.gcall = { g, cid: rid(8), video, stream, joined: true, peers: new Map(), start: Date.now(), muted: false, camOff: false, speaker: video, host: S.myNum };
  NA.setCallMode(true); NA.setSpeaker(video);
  gShowCall();
  gSendAll(g, { t: 'gcall', gid: g.gid, cid: S.gcall.cid, video });
}
function onGCallSignal(g, c, d) {
  const gc = S.gcall;
  if (d.t === 'gcall') {
    if (S.call || (gc && gc.cid !== d.cid)) { sendTo(c, { t: 'gleave', gid: g.gid, cid: d.cid, busy: 1 }); return; }
    if (gc) return;
    S.gcall = { g, cid: String(d.cid), video: !!d.video, stream: null, joined: false, peers: new Map(), muted: false, camOff: false, speaker: !!d.video, host: c.num, inv: true };
    gShowCall(); ring('in');
    NA.notify(d.video ? 'Cuộc gọi video nhóm' : 'Cuộc gọi nhóm', 'Gọi Mã Hóa', true);
    S.gcall.noAns = setTimeout(() => { if (S.gcall && !S.gcall.joined) gEnd(true); }, 45000);
    return;
  }
  if (!gc || gc.cid !== String(d.cid)) return;
  if (d.t === 'gjoin') {
    gc.inCall = gc.inCall || new Set(); gc.inCall.add(c.num);
    if (gc.joined && gc.stream) {
      if (!d.echo) sendTo(c, { t: 'gjoin', gid: g.gid, cid: gc.cid, echo: 1 }); // báo lại "tôi đang trong cuộc gọi"
      // mỗi cặp chỉ một bên gọi: bên có mã định tuyến nhỏ hơn
      if (S.myRoute < c.route && !gc.peers.has(c.num)) gDial(c);
    }
    gRenderCall();
  } else if (d.t === 'gleave') {
    const p = gc.peers.get(c.num);
    if (p) { try { p.mc.close(); } catch (e) { } gc.peers.delete(c.num); }
    if (gc.inCall) gc.inCall.delete(c.num);
    if (!gc.joined && c.num === gc.host && !(gc.inCall && gc.inCall.size)) gEnd(true);
    gRenderCall();
  }
}
async function gAccept() {
  const gc = S.gcall; if (!gc || gc.joined) return;
  stopRing(); NA.cancelNotify(); clearTimeout(gc.noAns);
  try { gc.stream = await getMedia(gc.video); } catch (e) {
    try { gc.stream = await getMedia(false); gc.camOff = true; } catch (er) { toast('Không mở được micro'); gEnd(false); return; }
  }
  gc.joined = true; gc.start = Date.now();
  NA.setCallMode(true); NA.setSpeaker(gc.speaker);
  gSendAll(gc.g, { t: 'gjoin', gid: gc.g.gid, cid: gc.cid });
  gRenderCall();
}
function gDial(c) {
  const gc = S.gcall; if (!gc || !gc.stream) return;
  const mc = S.peer.call(c.route, gc.stream, { metadata: { gcid: gc.cid, gid: gc.g.gid, video: gc.video } });
  if (mc) gWire(c.num, mc);
}
function gWire(num, mc) {
  const gc = S.gcall; if (!gc) return;
  const old = gc.peers.get(num); if (old && old.mc !== mc) { try { old.mc.close(); } catch (e) { } }
  gc.peers.set(num, { mc, stream: null });
  mc.on('stream', rs => { const p = gc.peers.get(num); if (p && p.mc === mc) { p.stream = rs; gRenderCall(); } });
  mc.on('close', () => { const p = gc.peers.get(num); if (p && p.mc === mc) { gc.peers.delete(num); gRenderCall(); } });
  mc.on('error', () => { });
  gRenderCall();
}
/* gọi từ calls.js khi có cuộc gọi media mang mã gọi nhóm */
async function onGroupMedia(mc) {
  const gc = S.gcall;
  const md = mc.metadata || {};
  const c = contactByRoute(String(mc.peer || ''));
  for (let i = 0; i < 40 && !ready(c); i++) await sleep(250);
  if (!gc || gc.cid !== md.gcid || !gc.joined || !gc.stream || !c.num || !gc.g.members[c.num]) { mc.close(); return; }
  mc.answer(gc.stream);
  gWire(c.num, mc);
}
function gLeave() { gEnd(false); }
function gEnd(silent) {
  const gc = S.gcall; if (!gc) return;
  S.gcall = null;
  stopRing(); clearTimeout(gc.noAns); clearInterval(gc.timer);
  NA.cancelNotify(); NA.setCallMode(false);
  gc.peers.forEach(p => { try { p.mc.close(); } catch (e) { } });
  if (gc.stream) gc.stream.getTracks().forEach(t => t.stop());
  if (gc.joined || gc.inv) gSendAll(gc.g, { t: 'gleave', gid: gc.g.gid, cid: gc.cid });
  if (gc.joined && gc.start) gSys(gc.g, (gc.video ? '🎥' : '📞') + ' Cuộc gọi nhóm ' + dur(Date.now() - gc.start));
  $('gcall').classList.remove('on'); $('ggrid').innerHTML = '';
  if (!silent && !gc.joined) toast('Đã từ chối cuộc gọi nhóm');
}
function gShowCall() {
  $('gcall').classList.add('on');
  clearInterval(S.gcall.timer);
  S.gcall.timer = setInterval(() => gRenderStatus(), 1000);
  gRenderCall();
}
function gRenderStatus() {
  const gc = S.gcall; if (!gc) return;
  $('gstat').textContent = !gc.joined ? (gc.video ? '🎥 Cuộc gọi video nhóm đến' : '📞 Cuộc gọi nhóm đến') + ' · ' + gName(gc.host)
    : '🔒 ' + dur(Date.now() - (gc.start || Date.now())) + ' · ' + (gc.peers.size + 1) + ' người';
}
function gRenderCall() {
  const gc = S.gcall; if (!gc) return;
  $('gname').textContent = '👥 ' + gc.g.name;
  gRenderStatus();
  const grid = $('ggrid');
  const tiles = [];
  if (gc.joined && gc.stream) tiles.push({ key: 'me', name: 'Bạn', stream: gc.stream, me: true });
  gc.peers.forEach((p, n) => tiles.push({ key: n, name: gName(n), stream: p.stream }));
  // giữ nguyên thẻ video đang có, chỉ thêm/bớt
  const have = new Set();
  tiles.forEach(t => {
    have.add(t.key);
    let el = grid.querySelector('[data-k="' + t.key + '"]');
    if (!el) {
      el = document.createElement('div'); el.className = 'gtile'; el.dataset.k = t.key;
      el.innerHTML = '<video autoplay playsinline' + (t.me ? ' muted' : '') + '></video><span></span>';
      grid.appendChild(el);
    }
    const v = el.querySelector('video');
    if (t.stream && v.srcObject !== t.stream) { v.srcObject = t.stream; v.play().catch(() => { }); }
    v.style.display = gc.video && t.stream ? 'block' : 'none';
    if (t.me) v.style.transform = 'scaleX(-1)';
    el.querySelector('span').textContent = t.name + (t.stream || t.me ? '' : ' · đang nối…');
  });
  grid.querySelectorAll('.gtile').forEach(el => { if (!have.has(el.dataset.k)) el.remove(); });
  grid.className = 'ggrid n' + Math.min(tiles.length, 4);
  const B = (icon, label, fn, cls = '') => '<button class="cb ' + cls + '" onclick="' + fn + '">' + icon + '<span>' + label + '</span></button>';
  $('gbtns').innerHTML = !gc.joined
    ? B('📵', 'Từ chối', 'gEnd(false)', 'end') + B(gc.video ? '🎥' : '📞', 'Tham gia', 'gAccept()', 'ans')
    : B(gc.muted ? '🔇' : '🎙️', gc.muted ? 'Bật mic' : 'Tắt mic', 'gToggleMute()', gc.muted ? 'off' : '') +
      B('🔊', 'Loa', 'gToggleSpeaker()', gc.speaker ? 'off' : '') +
      (gc.video ? B(gc.camOff ? '🚫' : '📷', gc.camOff ? 'Bật cam' : 'Tắt cam', 'gToggleCam()', gc.camOff ? 'off' : '') : '') +
      B('📵', 'Rời', 'gLeave()', 'end');
}
function gToggleMute() { const gc = S.gcall; if (!gc || !gc.stream) return; gc.muted = !gc.muted; gc.stream.getAudioTracks().forEach(t => t.enabled = !gc.muted); gRenderCall(); }
function gToggleCam() { const gc = S.gcall; if (!gc || !gc.stream) return; gc.camOff = !gc.camOff; gc.stream.getVideoTracks().forEach(t => t.enabled = !gc.camOff); gRenderCall(); }
function gToggleSpeaker() { const gc = S.gcall; if (!gc) return; gc.speaker = !gc.speaker; NA.setSpeaker(gc.speaker); gRenderCall(); }
