// Lightshaders in the Claude desktop app: passes MCP messages between the app (one JSON message per line on stdin and
// stdout) and Lightshaders' POST /mcp on its own network. No dependencies; Node 16 or newer.
//
// Every message gets a connection of its own, so leaving that network and coming back needs no restart. While
// Lightshaders can't be reached, the app's first questions are answered from offline.json, and a tool call gets an answer that
// says why. A message is sent again only if it can't have arrived.
'use strict';
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const META = 'io.modelcontextprotocol/';
const CONNECT_MS = 5000, ANSWER_MS = 60000, RETRY_MS = 700, MAX_ANSWER = 32 << 20;
let offline = {};
try { offline = JSON.parse(fs.readFileSync(path.join(__dirname, 'offline.json'), 'utf8')); } catch (e) { /* (run without the file) */ }

function address() {
  let a = String(process.env.ROOM_LIGHTS || '').trim();
  if (!a || a.startsWith('${')) a = offline.address || '';
  if (!/^https?:\/\//i.test(a)) a = 'http://' + a;
  const u = new URL(a);
  return new URL('/mcp', u.origin);
}

const say = (m) => process.stdout.write(JSON.stringify(m) + '\n');
let version = null;          // the version `initialize` agreed on (the older generation repeats it in a header)
const cancelled = new Set(), waiting = new Map();

function headersFor(msg) {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const key = String(process.env.ROOM_LIGHTS_KEY || '').trim();      // the setup key, if the person has given it in the settings
  if (/^[\x21-\x7e]{1,200}$/.test(key) && !key.startsWith('${')) h['X-Lightshaders-Key'] = key;
  const p = msg.params && typeof msg.params === 'object' ? msg.params : {};
  const asked = p._meta && p._meta[META + 'protocolVersion'];
  if (typeof asked === 'string' && /^[\x21-\x7e]{1,40}$/.test(asked)) {
    h['MCP-Protocol-Version'] = asked;
    if (/^[\x21-\x7e]+$/.test(msg.method || '')) h['Mcp-Method'] = msg.method;
    if (typeof p.name === 'string') h['Mcp-Name'] = /^[\x21-\x7e]+$/.test(p.name) && !p.name.startsWith('=?') ? p.name
      : '=?base64?' + Buffer.from(p.name, 'utf8').toString('base64') + '?=';
  } else if (version && msg.method !== 'initialize') h['MCP-Protocol-Version'] = version;
  return h;
}

function post(msg, family) {                                // -> { status, text }, or an Error with .sent = it may have arrived
  return new Promise((done, fail) => {
    const url = address(), body = Buffer.from(JSON.stringify(msg), 'utf8');
    let sent = false, timer = null;
    if (offline.most && body.length > offline.most) { fail(Object.assign(new Error('too big'), { big: offline.most })); return; }
    const stop = (e) => { clearTimeout(timer); e.sent = sent; fail(e); };
    const req = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', agent: false, ...(family ? { family } : {}),
      headers: { ...headersFor(msg), 'Content-Length': body.length, Connection: 'close' } }, (res) => {
      const parts = []; let size = 0;
      res.on('data', (d) => { size += d.length; if (size > MAX_ANSWER) req.destroy(new Error('the answer is too big')); else parts.push(d); });
      res.on('end', () => { clearTimeout(timer); done({ status: res.statusCode, text: Buffer.concat(parts).toString('utf8') }); });
      res.on('aborted', () => stop(new Error('the connection was cut')));
      res.on('error', stop);
    });
    timer = setTimeout(() => req.destroy(new Error('no connection')), CONNECT_MS);
    req.on('socket', (s) => s.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
      sent = true;                                          // from here on it may have arrived
      clearTimeout(timer);
      timer = setTimeout(() => req.destroy(new Error('no answer in time')), ANSWER_MS);
      req.end(body);
    }));
    req.on('error', stop);
    if (msg.id !== undefined) waiting.set(msg.id, req);
  });
}

function away(msg, err) {                                   // Lightshaders can't be reached
  const id = msg.id, p = msg.params || {}, modern = p._meta && p._meta[META + 'protocolVersion'];
  const about = { capabilities: offline.capabilities, instructions: offline.instructions };
  const result = (r) => ({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...r, _meta: { [META + 'serverInfo']: offline.serverInfo } } : r });
  const known = modern ? (offline.modern || []).includes(modern) : true;
  if (offline.tools && known) {
    if (msg.method === 'initialize' && !modern) {
      version = (offline.legacy || []).includes(p.protocolVersion) ? p.protocolVersion : offline.legacy[0];
      return result({ protocolVersion: version, serverInfo: offline.serverInfo, ...about });
    }
    if (msg.method === 'server/discover' && modern) return result({ supportedVersions: offline.modern, ...about, ttlMs: 0, cacheScope: 'private' });
    if (msg.method === 'tools/list') return result({ tools: offline.tools, ...(modern ? { ttlMs: 0, cacheScope: 'private' } : {}) });
    if (msg.method === 'ping' && !modern) return result({});
  }
  const answer = (text) => (msg.method === 'tools/call' ? result({ content: [{ type: 'text', text }], isError: true })
    : { jsonrpc: '2.0', id, error: { code: -32603, message: text } });
  if (err.big) return answer(`That is too big: at most ${err.big >> 10} kB in one call. Nothing was sent.`);
  let where = 'the address in the settings';
  try { where = address().origin; } catch (e) { /* not an address */ }
  if (err.odd) return answer(`Something answered at ${where}, but not as Lightshaders' MCP server does (${err.message}). If this `
    + 'goes on, check the address in this extension\'s settings.');
  return answer(`Lightshaders doesn't answer at ${where} (${err.code || err.message}). ` + (err.sent
    ? 'The request may have arrived: check with lights_now or list_effects before trying again.'
    : 'Nothing was sent. It works on the same network as Lightshaders, while the Lightshaders PC is on. If the address has changed, it is in this extension\'s settings. Trying again later is enough: nothing needs a restart.'));
}

async function pass(msg) {
  const asks = msg && typeof msg === 'object' && msg.id !== undefined && msg.id !== null && typeof msg.method === 'string';
  if (msg && msg.method === 'notifications/cancelled') {
    const id = msg.params && msg.params.requestId, req = waiting.get(id);
    if (req) { cancelled.add(id); req.destroy(new Error('cancelled')); }
    return;
  }
  let out = null;
  try {
    let r;
    try { r = await post(msg); } catch (e) {
      if (e.sent || e.big || cancelled.has(msg.id)) throw e;
      await new Promise((go) => setTimeout(go, RETRY_MS));   // the network may just have come back
      if (cancelled.has(msg.id)) throw e;
      r = await post(msg, 4);                                // (a name whose IPv6 address doesn't work)
    }
    if (!asks) return;
    try { out = JSON.parse(r.text); } catch (e) { out = null; }
    if (!out || out.jsonrpc !== '2.0') {                     // not from /mcp: 403, an older Lightshaders server, another program
      const why = out && typeof out.detail === 'string' ? out.detail : `HTTP ${r.status}`;
      throw Object.assign(new Error(r.status === 404 || r.status === 405 ? 'this Lightshaders server has no MCP server yet: it needs a restart' : why), { odd: true });
    }
    if (out.id === undefined || out.id === null) out.id = msg.id;
    if (msg.method === 'initialize' && out.result) version = out.result.protocolVersion;
  } catch (e) {
    if (asks) out = away(msg, e);
  } finally {
    if (asks) waiting.delete(msg.id);
  }
  if (asks && !cancelled.delete(msg.id) && out) say(out);
}

process.stdout.on('error', () => process.exit(0));           // the app is gone
let open = 0, ended = false;
const leave = () => { if (ended && !open) process.exit(0); };
function take(line) {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { say({ jsonrpc: '2.0', error: { code: -32700, message: 'Not JSON.' } }); return; }
  open++;
  pass(msg).catch((e) => process.stderr.write(`room-lights: ${e && e.message}\n`)).then(() => { open--; leave(); });
}
// split at \n only: readline also splits at U+2028 and U+2029 in newer Node versions, and JSON may hold those
const decoder = new StringDecoder('utf8');
let parts = [];
process.stdin.on('data', (d) => {
  const lines = decoder.write(d).split('\n');
  parts.push(lines[0]);
  if (lines.length === 1) return;
  take(parts.join(''));
  for (const line of lines.slice(1, -1)) take(line);
  parts = [lines[lines.length - 1]];
}).on('end', () => { take(parts.join('') + decoder.end()); ended = true; leave(); setTimeout(() => process.exit(0), 3000); })
  .on('error', () => process.exit(0));
