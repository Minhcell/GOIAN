// Thử 1 máy chủ TURN: 2 kết nối chỉ được đi qua relay, gửi tin qua lại
import { chromium } from 'playwright';
const [,, urls, user, pass, hmac] = process.argv;
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const p = await b.newPage();
await p.goto('https://example.com').catch(() => {});
const diag = await p.evaluate(async () => {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  pc.createDataChannel('x'); await pc.setLocalDescription(await pc.createOffer());
  await new Promise(r => setTimeout(r, 4000));
  const sdp = pc.localDescription.sdp; return 'host=' + (sdp.match(/typ host/g) || []).length + ' srflx=' + (sdp.match(/typ srflx/g) || []).length + ' secure=' + isSecureContext;
});
console.log('DIAG', diag);
if (process.env.POL) await p.evaluate(v => globalThis.__POL = v, process.env.POL);
const ok = await p.evaluate(async ({ urls, user, pass, hmac }) => {
  let username = user, credential = pass;
  if (hmac) {
    username = (Math.floor(Date.now() / 1000) + 3600) + ':t';
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(hmac), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const s = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(username)));
    credential = btoa(String.fromCharCode(...s));
  }
  const cfg = { iceServers: [{ urls: urls.split(','), username, credential }], iceTransportPolicy: (globalThis.__POL || 'relay') };
  const a = new RTCPeerConnection(cfg), z = new RTCPeerConnection(cfg);
  const gather = pc => new Promise(r => { if (pc.iceGatheringState === 'complete') return r(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r()); setTimeout(r, 8000); });
  const dc = a.createDataChannel('t');
  const got = new Promise(r => { z.ondatachannel = ev => { ev.channel.onmessage = m => r(m.data); }; });
  await a.setLocalDescription(await a.createOffer()); await gather(a);
  const relayCount = (a.localDescription.sdp.match(/ typ relay/g) || []).length;
  await z.setRemoteDescription(a.localDescription);
  await z.setLocalDescription(await z.createAnswer()); await gather(z);
  await a.setRemoteDescription(z.localDescription);
  const opened = new Promise(r => dc.onopen = r);
  const res = await Promise.race([opened.then(() => { dc.send('xin chao'); return got; }), new Promise(r => setTimeout(() => r('TIMEOUT relay=' + relayCount), 15000))]);
  return res;
}, { urls, user, pass, hmac });
console.log(urls, '=>', ok);
await b.close();
process.exit(ok === 'xin chao' ? 0 : 1);
