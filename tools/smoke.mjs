// Kiểm tra máy chủ tổng đài thật trên Cloudflare
const base = process.argv[2];
const out = [];
const t = await (await fetch(base + '/turn')).json().catch(() => null);
out.push('turn=' + (Array.isArray(t) ? t.map(x => [].concat(x.urls).length).join('+') + 'urls' : 'ERR'));
const wsUrl = base.replace('https', 'wss') + '/peerjs?key=goian&id=';
const id1 = 'g' + '1'.repeat(40), id2 = 'g' + '2'.repeat(40);
const open = id => new Promise((res, rej) => { const w = new WebSocket(wsUrl + id + '&token=abc123'); w.onmessage = e => { const m = JSON.parse(e.data); if (m.type === 'OPEN') res(w); }; w.onerror = rej; setTimeout(() => rej('timeout'), 8000); });
try {
  const a = await open(id1), b = await open(id2);
  const got = new Promise(r => { b.onmessage = e => r(JSON.parse(e.data)); setTimeout(() => r(null), 5000); });
  a.send(JSON.stringify({ type: 'CANDIDATE', dst: id2, payload: { x: 1 } }));
  const m = await got;
  out.push('relay=' + (m && m.src === id1 ? 'OK' : 'FAIL'));
  const exp = new Promise(r => { a.onmessage = e => r(JSON.parse(e.data)); setTimeout(() => r(null), 5000); });
  a.send(JSON.stringify({ type: 'CANDIDATE', dst: 'g' + '3'.repeat(40), payload: {} }));
  out.push('expire=' + (((await exp) || {}).type || 'none'));
  a.close(); b.close();
} catch (e) { out.push('ws=ERR ' + e); }
console.log(out.join(' '));
process.exit(out.join(' ').includes('relay=OK') ? 0 : 1);
