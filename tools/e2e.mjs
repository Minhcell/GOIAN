// Thử thật 2 máy ảo qua máy chủ Cloudflare, bật ẩn IP (bắt buộc đi qua TURN)
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const host = process.argv[2], dir = process.argv[3];
const srv = http.createServer((q, s) => { const f = path.join(dir, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, d) => { if (e) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : 'application/javascript' }); s.end(d); }); }).listen(8765);
const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const mk = async () => { const ctx = await b.newContext({ permissions: ['camera', 'microphone'] }); const p = await ctx.newPage(); await p.addInitScript(h => { window.GOIAN_SERVER = { host: h, port: 443, secure: true }; }, host); await p.goto('http://localhost:8765/index.html'); await p.waitForTimeout(6000); return p; };
const out = [];
try {
  const A = await mk(), B = await mk();
  out.push('online=' + await A.evaluate(() => S.online) + '/' + await B.evaluate(() => S.online), 'relayPolicy=' + await A.evaluate(() => S.relayPolicy));
  const nb = await B.evaluate(() => S.myNum);
  await A.evaluate(n => openChat(n), nb);
  await A.waitForTimeout(12000);
  out.push('link=' + await A.evaluate(() => document.getElementById('cstat').textContent));
  await A.evaluate(() => { document.getElementById('txt').value = 'hello'; sendText(); });
  await A.waitForTimeout(3000);
  out.push('msg=' + await B.evaluate(() => [...S.contacts.values()].some(c => c.msgs.some(m => m.text === 'hello'))));
  await A.evaluate(() => startCall(false)); await A.waitForTimeout(10000);
  await B.evaluate(() => acceptCall()); await A.waitForTimeout(12000);
  out.push('call=' + await A.evaluate(() => S.call && S.call.state) + '/' + await B.evaluate(() => S.call && S.call.state));
  const cand = await A.evaluate(async () => { const pc = S.call && S.call.mc && S.call.mc.peerConnection; if (!pc) return 'none'; const st = await pc.getStats(); let r = 'none'; st.forEach(x => { if (x.type === 'candidate-pair' && x.state === 'succeeded' && x.nominated) { const l = st.get(x.localCandidateId); r = l ? l.candidateType : r; } }); return r; });
  out.push('callPath=' + cand);
} catch (e) { out.push('ERR ' + e.message); }
console.log(out.join(' | '));
await b.close(); srv.close();
