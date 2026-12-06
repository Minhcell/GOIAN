// Máy chủ tổng đài riêng của Gọi Ẩn (Cloudflare Worker + Durable Object)
// - Nói giao thức PeerJS để app tìm nhau bằng MÃ BĂM (không thấy số ảo)
// - /turn: cấp thông tin TURN Cloudflare ngắn hạn (khóa TURN giữ bí mật ở đây, không nằm trong app)
// - KHÔNG ghi log, KHÔNG lưu tin nhắn: chỉ chuyển tiếp trong RAM
const ID_RE = /^g[0-9a-f]{40}$/;
const RELAY_TYPES = new Set(['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE']);
let turnCache = null;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/turn') return turn(env);
    if (url.pathname === '/peerjs/id') return new Response('g' + hex(crypto.getRandomValues(new Uint8Array(20))), { headers: cors() });
    if (url.pathname === '/peerjs' || url.pathname === '/peerjs/peerjs') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('ok', { headers: cors() });
      const id = url.searchParams.get('id') || '';
      const token = url.searchParams.get('token') || '';
      if (!ID_RE.test(id) || !/^[0-9a-z]{4,40}$/.test(token)) return new Response('bad', { status: 400 });
      const hub = env.HUB.get(env.HUB.idFromName('main'));
      return hub.fetch(req);
    }
    if (url.pathname === '/') return new Response('ok', { headers: cors() });
    return new Response('not found', { status: 404 });
  }
};

async function turn(env) {
  try {
    if (!env.TURN_KEY_ID || !env.TURN_KEY_TOKEN) return json([]);
    const now = Date.now();
    if (!turnCache || now - turnCache.t > 3600e3) {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 86400 })
      });
      const d = await r.json();
      let list = d.iceServers || [];
      if (!Array.isArray(list)) list = [list];
      turnCache = { t: now, list };
    }
    return json(turnCache.list);
  } catch (e) { return json([]); }
}
function json(o) { return new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors() } }); }
function cors() { return { 'Access-Control-Allow-Origin': '*' }; }
function hex(a) { return Array.from(a, x => x.toString(16).padStart(2, '0')).join(''); }

export class Hub {
  constructor(state) {
    this.state = state;
    // Nhịp tim tự trả lời, không đánh thức máy chủ, không tốn lượt
    try { state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"HEARTBEAT"}', '{"type":"HEARTBEAT"}')); } catch (e) { }
  }
  async fetch(req) {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    const token = url.searchParams.get('token');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const old = this.state.getWebSockets(id);
    for (const ws of old) {
      const a = ws.deserializeAttachment() || {};
      if (a.token !== token) {
        // ID đang được máy khác dùng
        this.state.acceptWebSocket(server, ['_tmp']);
        server.send(JSON.stringify({ type: 'ID-TAKEN', payload: { msg: 'ID is taken' } }));
        server.close(1000, 'taken');
        return new Response(null, { status: 101, webSocket: client });
      }
      try { ws.close(1000, 'replaced'); } catch (e) { }
    }
    this.state.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id, token });
    server.send(JSON.stringify({ type: 'OPEN' }));
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 1048576) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object' || !RELAY_TYPES.has(m.type)) return;
    const me = (ws.deserializeAttachment() || {}).id;
    const dst = String(m.dst || '');
    if (!me || !ID_RE.test(dst)) return;
    const targets = this.state.getWebSockets(dst);
    const out = JSON.stringify({ type: m.type, src: me, dst, payload: m.payload });
    let sent = false;
    for (const t of targets) { try { t.send(out); sent = true; } catch (e) { } }
    if (!sent && m.type !== 'LEAVE') {
      try { ws.send(JSON.stringify({ type: 'EXPIRE', src: dst, payload: { msg: 'Could not connect to peer ' + dst } })); } catch (e) { }
    }
  }
  async webSocketClose(ws) { try { ws.close(); } catch (e) { } }
  async webSocketError(ws) { try { ws.close(); } catch (e) { } }
}
