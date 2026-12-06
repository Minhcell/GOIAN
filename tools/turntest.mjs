// Thử 1 máy chủ TURN: 2 kết nối chỉ được đi qua relay, gửi tin qua lại
import { chromium } from 'playwright';
const [,, urls, user, pass, hmac] = process.argv;
const b = await chromium.launch();
const p = await b.newPage();
const ok = await p.evaluate(async ({ urls, user, pass, hmac }) => {
  let username = user, credential = pass;
  if (hmac) {
    username = (Math.floor(Date.now() / 1000) + 3600) + ':t';
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(hmac), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const s = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(username)));
    credential = btoa(String.fromCharCode(...s));
  }
  const cfg = { iceServers: [{ urls: urls.split(','), username, credential }], iceTransportPolicy: 'relay' };
  const a = new RTCPeerConnection(cfg), z = new RTCPeerConnection(cfg);
  let relayCount = 0;
  a.onicecandidate = e => { if (e.candidate) { if (/ typ relay/.test(e.candidate.candidate)) relayCount++; z.addIceCandidate(e.candidate).catch(() => {}); } };
  z.onicecandidate = e => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => {}); };
  const dc = a.createDataChannel('t');
  const got = new Promise(r => { z.ondatachannel = ev => { ev.channel.onmessage = m => r(m.data); }; });
  await a.setLocalDescription(await a.createOffer()); await z.setRemoteDescription(a.localDescription);
  await z.setLocalDescription(await z.createAnswer()); await a.setRemoteDescription(z.localDescription);
  const opened = new Promise(r => dc.onopen = r);
  const res = await Promise.race([opened.then(() => { dc.send('xin chao'); return got; }), new Promise(r => setTimeout(() => r('TIMEOUT relay=' + relayCount), 15000))]);
  return res;
}, { urls, user, pass, hmac });
console.log(urls, '=>', ok);
await b.close();
process.exit(ok === 'xin chao' ? 0 : 1);
