// Ochena — anonymous 1-to-1 text chat (original implementation, no dependencies)
// Run: node server.js   (PORT env optional, default 3000)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// In-memory only: chats are never written to disk.
const clients = new Map(); // id -> {id, res, region, interests, roomId, lastSeen, msgCount, queueSince, blocked:Set}
const rooms = new Map();   // roomId -> {a, b, createdAt}
let queue = [];            // client ids waiting

function send(client, event, data) {
  if (client && client.res && !client.res.writableEnded) {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 16384) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });
}
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim().slice(0, 64);
  return (req.socket.remoteAddress || '').slice(0, 64);
}
function getClient(id, create) {
  if (!id || typeof id !== 'string' || id.length > 64) return null;
  let c = clients.get(id);
  if (!c && create) {
    c = { id, res: null, region: 'global', interests: [], gender: '', wantGender: 'anyone', roomId: null, lastSeen: Date.now(), firstSeen: Date.now(), ip: '', msgCount: 0, queueSince: 0, blocked: new Set(), lastMsgAt: 0 };
    clients.set(id, c);
  }
  if (c) c.lastSeen = Date.now();
  return c;
}
function partnerOf(c) {
  if (!c || !c.roomId) return null;
  const room = rooms.get(c.roomId);
  if (!room) return null;
  return clients.get(room.a === c.id ? room.b : room.a) || null;
}
function endRoom(c, notifyPartner = true) {
  const p = partnerOf(c);
  if (c.roomId) rooms.delete(c.roomId);
  c.roomId = null; c.msgCount = 0;
  queue = queue.filter((id) => id !== c.id);
  if (p) {
    p.roomId = null; p.msgCount = 0;
    if (notifyPartner) send(p, 'partner_left', {});
  }
  return p;
}
function compatible(a, b) {
  if (a.blocked.has(b.id) || b.blocked.has(a.id)) return false;
  if (a.wantGender !== 'anyone' && a.wantGender !== b.gender) return false;
  if (b.wantGender !== 'anyone' && b.wantGender !== a.gender) return false;
  if (a.region !== 'global' && b.region !== 'global' && a.region !== b.region) return false;
  const shared = a.interests.filter((i) => b.interests.includes(i));
  if (a.interests.length && b.interests.length && shared.length === 0) {
    // Hold out briefly for a shared interest, then match anyone.
    if (Date.now() - Math.min(a.queueSince, b.queueSince) < 8000) return false;
  }
  return true;
}
function tryMatch(c) {
  queue = queue.filter((id) => id !== c.id && clients.has(id) && !clients.get(id).roomId);
  // Prefer shared interests, then longest-waiting.
  const candidates = queue.map((id) => clients.get(id)).filter((o) => compatible(c, o));
  candidates.sort((x, y) => {
    const sx = x.interests.filter((i) => c.interests.includes(i)).length;
    const sy = y.interests.filter((i) => c.interests.includes(i)).length;
    return sy - sx || x.queueSince - y.queueSince;
  });
  const other = candidates[0];
  if (!other) {
    c.queueSince = c.queueSince || Date.now();
    if (!queue.includes(c.id)) queue.push(c.id);
    return null;
  }
  queue = queue.filter((id) => id !== other.id);
  const roomId = crypto.randomUUID();
  rooms.set(roomId, { a: c.id, b: other.id, createdAt: Date.now() });
  c.roomId = roomId; other.roomId = roomId;
  c.msgCount = 0; other.msgCount = 0; c.queueSince = 0; other.queueSince = 0;
  const shared = c.interests.filter((i) => other.interests.includes(i));
  send(other, 'matched', { region: c.region, sharedInterests: shared });
  return { region: other.region, sharedInterests: shared };
}
// Safety filter: links are never delivered; contact details are masked
// until both people have sent at least 10 messages.
function filterMessage(text, bothEstablished) {
  let t = String(text).slice(0, 1000).trim();
  if (!t) return null;
  if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|bd|social|xyz|me|co)\b)/i.test(t)) {
    return { blocked: 'Links are not allowed here.' };
  }
  if (!bothEstablished) {
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[hidden]')
         .replace(/(\+?\d[\d\s-]{7,}\d)/g, '[hidden]')
         .replace(/(^|\s)@[a-z0-9_.]{3,}/gi, '$1[hidden]');
  }
  return { text: t };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (p === '/api/admin/users') {
    const key = process.env.ADMIN_KEY || '';
    if (!key) return json(res, 503, { error: 'Admin is not set up yet. Set the ADMIN_KEY environment variable.' });
    const given = String(req.headers['x-admin-key'] || '');
    const a = Buffer.from(given), b = Buffer.from(key);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 401, { error: 'Wrong admin key.' });
    const users = [...clients.values()].map((c) => ({
      ip: c.ip || 'unknown',
      gender: c.gender || '-',
      wantGender: c.wantGender,
      region: c.region,
      status: c.roomId ? 'chatting' : (queue.includes(c.id) ? 'waiting' : 'online'),
      onlineSince: new Date(c.firstSeen).toISOString(),
      lastSeen: new Date(c.lastSeen).toISOString(),
    })).sort((x, y) => y.lastSeen.localeCompare(x.lastSeen));
    return json(res, 200, { online: clients.size, waiting: queue.length, chatting: rooms.size * 2, users });
  }
  if (p === '/api/stats') {
    return json(res, 200, { online: clients.size, waiting: queue.length, chatting: rooms.size * 2 });
  }
  if (p === '/api/events') {
    const c = getClient(url.searchParams.get('clientId'), true);
    if (!c) return json(res, 400, { error: 'bad client' });
    c.ip = clientIp(req);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    c.res = res;
    res.write(': connected\n\n');
    const ping = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 25000);
    req.on('close', () => { clearInterval(ping); if (c.res === res) c.res = null; c.lastSeen = Date.now(); });
    return;
  }
  if (req.method === 'POST' && p.startsWith('/api/')) {
    const body = await readBody(req);
    const c = getClient(body.clientId, true);
    if (!c) return json(res, 400, { error: 'bad client' });
    c.ip = clientIp(req);

    if (p === '/api/queue') {
      endRoom(c);
      c.region = ['global', 'bangladesh', 'india', 'pakistan', 'nepal', 'other'].includes(body.region) ? body.region : 'global';
      c.interests = Array.isArray(body.interests) ? body.interests.slice(0, 5).map((s) => String(s).slice(0, 24).toLowerCase()) : [];
      c.gender = ['male', 'female'].includes(body.gender) ? body.gender : '';
      c.wantGender = ['anyone', 'male', 'female'].includes(body.wantGender) ? body.wantGender : 'anyone';
      c.queueSince = Date.now();
      const match = tryMatch(c);
      return json(res, 200, match ? { status: 'matched', ...match } : { status: 'waiting' });
    }
    if (p === '/api/message') {
      const partner = partnerOf(c);
      if (!partner) return json(res, 409, { error: 'not in a chat' });
      if (Date.now() - c.lastMsgAt < 350) return json(res, 429, { error: 'Slow down a little.' });
      c.lastMsgAt = Date.now();
      const bothEstablished = c.msgCount >= 10 && partner.msgCount >= 10;
      const result = filterMessage(body.text, bothEstablished);
      if (!result) return json(res, 400, { error: 'empty' });
      if (result.blocked) return json(res, 422, { error: result.blocked });
      c.msgCount += 1;
      send(partner, 'message', { text: result.text, at: Date.now() });
      return json(res, 200, { ok: true, text: result.text });
    }
    if (p === '/api/typing') {
      const partner = partnerOf(c);
      if (partner) send(partner, 'typing', { typing: !!body.typing });
      return json(res, 200, { ok: true });
    }
    if (p === '/api/leave') {
      endRoom(c);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/report') {
      const partner = partnerOf(c);
      if (partner) c.blocked.add(partner.id);
      // MVP: record only that a report happened — never message content.
      console.log(JSON.stringify({ type: 'report', at: new Date().toISOString(), reason: String(body.reason || 'unspecified').slice(0, 80) }));
      endRoom(c);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/ping') return json(res, 200, { ok: true });
    return json(res, 404, { error: 'not found' });
  }

  // Static files
  const file = p === '/' ? 'index.html' : p.slice(1);
  const full = path.join(PUBLIC, path.normalize(file));
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

// Re-try waiting matches (interest hold-out expiry) and drop stale clients.
setInterval(() => {
  for (const id of [...queue]) {
    const c = clients.get(id);
    if (c && !c.roomId) tryMatch(c);
  }
  const cutoff = Date.now() - 90000;
  for (const c of [...clients.values()]) {
    if (!c.res && c.lastSeen < cutoff) { endRoom(c); clients.delete(c.id); }
  }
}, 3000);

server.listen(PORT, () => console.log(`Ochena listening on http://localhost:${PORT}`));
