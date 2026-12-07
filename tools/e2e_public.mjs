// Thử thật 2 máy qua tổng đài công cộng PeerJS + TURN Metered gắn sẵn (đúng như APK hiện tại)
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const dir = process.argv[2];
const srv = http.createServer((q, s) => { const u = q.url.split('?')[0]; const f = path.join(dir, u === '/' ? 'index.html' : u); fs.readFile(f, (e, d) => { if (e) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : 'application/javascript' }); s.end(d); }); }).listen(8765);
const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const logs = [];
const mk = async n => { const ctx = await b.newContext({ permissions: ['camera', 'microphone'] }); const p = await ctx.newPage(); p.on('console', m => { const t = m.text(); if (/error|fail|warn/i.test(m.type() + t) && logs.length < 25) logs.push(n + ':' + t.slice(0, 160)); }); p.on('pageerror', e => logs.push(n + ' PAGEERR ' + e.message.slice(0, 160))); await p.goto('http://localhost:8765/index.html'); await p.waitForTimeout(8000); return p; };
const out = [];
try {
  const A = await mk('A'), B = await mk('B');
  out.push('online=' + await A.evaluate(() => S.online) + '/' + await B.evaluate(() => S.online), 'hasTurn=' + await A.evaluate(() => S.hasTurn), 'relayPolicy=' + await A.evaluate(() => S.relayPolicy));
  for (const [n, P] of [['A', A], ['B', B]]) await P.evaluate(n => { window.__log = []; S.peer.socket.on('message', m => window.__log.push('in:' + m.type + (m.src ? ':' + m.src.slice(0, 5) : ''))); S.peer.on('error', e => window.__log.push('err:' + e.type + ':' + String(e.message).slice(0, 60))); S.peer.on('connection', c => window.__log.push('conn-event')); const os = S.peer.socket.send.bind(S.peer.socket); S.peer.socket.send = d => { window.__log.push('out:' + d.type); return os(d); }; }, n);
  out.push('ids=' + await A.evaluate(() => S.peer.id.length + ':' + S.peer.open));
  const nb0 = await B.evaluate(() => S.myRoute);
  // Thử 1: chỉ kết nối PeerJS gốc (OFFER)
  await A.evaluate(r => { window.__t1 = S.peer.connect(r, { serialization: 'binary' }); }, nb0);
  await A.waitForTimeout(8000);
  out.push('T1 A=' + await A.evaluate(() => window.__log.join(',')) + ' B=' + await B.evaluate(() => window.__log.join(',')) + ' open=' + await A.evaluate(() => window.__t1.open));
  await A.evaluate(() => window.__log.length = 0); await B.evaluate(() => window.__log.length = 0);
  // Thử 2: CANDIDATE tự chế nhỏ
  await A.evaluate(r => S.peer.socket.send({ type: 'CANDIDATE', dst: r, payload: { connectionId: 'goian-relay', type: 'data', gr: { s: 'x', d: { t: 'ping' } } } }), nb0);
  await A.waitForTimeout(4000);
  out.push('T2 A=' + await A.evaluate(() => window.__log.join(',')) + ' B=' + await B.evaluate(() => window.__log.join(',')));
  await A.evaluate(() => window.__log.length = 0); await B.evaluate(() => window.__log.length = 0);
  const nb = await B.evaluate(() => S.myNum);
  await A.evaluate(n => openChat(n), nb);
  await A.waitForTimeout(15000);
  out.push('Alog=' + await A.evaluate(() => window.__log.slice(0, 15).join(',')), 'Blog=' + await B.evaluate(() => window.__log.slice(0, 15).join(',')));
  out.push('ready=' + await A.evaluate(() => ready(S.cur)), 'direct=' + await A.evaluate(() => direct(S.cur)), 'relayLink=' + await A.evaluate(() => linkReady(S.cur.rl)), 'conn.open=' + await A.evaluate(() => !!(S.cur.conn && S.cur.conn.open)));
  await A.evaluate(() => { document.getElementById('txt').value = 'hello'; sendText(); });
  await A.waitForTimeout(4000);
  out.push('msg=' + await B.evaluate(() => [...S.contacts.values()].some(c => c.msgs.some(m => m.text === 'hello'))));
  await A.evaluate(() => startCall(false)); await A.waitForTimeout(12000);
  out.push('Bcall=' + await B.evaluate(() => S.call && S.call.state));
  await B.evaluate(() => acceptCall()); await A.waitForTimeout(15000);
  out.push('call=' + await A.evaluate(() => S.call && S.call.state) + '/' + await B.evaluate(() => S.call && S.call.state));
  out.push('toastA=' + await A.evaluate(() => document.getElementById('toast').textContent));
} catch (e) { out.push('ERR ' + e.message.slice(0, 200)); }
console.log(out.join(' | ') + ' || LOGS ' + logs.join(' ; '));
await b.close(); srv.close();
