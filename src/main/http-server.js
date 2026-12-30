'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { getRuntimePath } = require('./prefs');

const PREFERRED_PORTS = [24560, 24561, 24562, 24563, 24564, 24565, 24566, 24567, 24568, 24569];
const MAX_BODY_BYTES = 32 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isValidLoopbackHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    if (end === -1) return false;
    const host = trimmed.slice(0, end + 1);
    const rest = trimmed.slice(end + 1);
    return LOOPBACK_HOSTS.has(host) && (rest === '' || /^:\d{1,5}$/.test(rest));
  }
  const [host, port, extra] = trimmed.split(':');
  if (extra !== undefined) return false;
  if (!LOOPBACK_HOSTS.has(host)) return false;
  return port === undefined || /^\d{1,5}$/.test(port);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function isAllowedExtensionRequest(req) {
  const origin = String(req.headers.origin || '').trim().toLowerCase();
  if (!origin) return false;
  const isExtOrigin =
    origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://');
  if (!isExtOrigin) return false;
  if ((req.method || '').toUpperCase() === 'OPTIONS') return true;
  return String(req.headers['x-moumou-extension'] || '').trim() === '1';
}

function createLocalStateServer({
  engine,
  version = '0.1.0',
  runtimePath = getRuntimePath(),
  preferredPorts = PREFERRED_PORTS,
  writeRuntimeFile = true,
}) {
  let server = null;
  let boundPort = null;

  const requestHandler = async (req, res) => {
    const origin = req.headers.origin ? String(req.headers.origin).trim() : '';
    let corsHeaders = {};

    if (origin) {
      if (!isAllowedExtensionRequest(req)) {
        // 严格拒绝普通公网/本地网页跨站请求，防止任意网页操控本地桌宠
        sendJson(res, 403, { ok: false, error: 'Browser Origin requests are rejected' });
        return;
      }
      corsHeaders = {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-MouMou-Extension',
        Vary: 'Origin',
      };
      if ((req.method || '').toUpperCase() === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }
    }

    if (!isValidLoopbackHostHeader(req.headers.host)) {
      sendJson(res, 403, { ok: false, error: 'Loopback Host header required' }, corsHeaders);
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && url.pathname === '/health') {
      const snap = engine.getDisplaySnapshot();
      sendJson(
        res,
        200,
        {
          ok: true,
          app: 'moumou-on-desk',
          version,
          port: boundPort,
          pid: process.pid,
          state: snap.state,
          sessionCount: snap.sessionCount,
          dnd: snap.dnd,
        },
        corsHeaders
      );
      return;
    }

    if (method === 'GET' && url.pathname === '/state') {
      sendJson(
        res,
        200,
        {
          ok: true,
          port: boundPort,
          ...engine.getDisplaySnapshot(),
        },
        corsHeaders
      );
      return;
    }

    if (method === 'POST' && (url.pathname === '/state' || url.pathname === '/bubble')) {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        sendJson(res, 415, { ok: false, error: 'Content-Type must be application/json' }, corsHeaders);
        return;
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message }, corsHeaders);
        return;
      }

      if (url.pathname === '/state') {
        const result = engine.reportSessionState(body);
        if (!result.ok) {
          sendJson(res, 400, result, corsHeaders);
          return;
        }
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      const bubble = engine.pushBubble(body);
      if (!bubble && !engine.isDndActive()) {
        sendJson(res, 400, { ok: false, error: 'text (or message) is required' }, corsHeaders);
        return;
      }
      sendJson(res, 200, { ok: true, suppressedByDnd: !bubble, bubble }, corsHeaders);
      return;
    }

    if (method === 'DELETE' && url.pathname.startsWith('/session/')) {
      const key = decodeURIComponent(url.pathname.slice('/session/'.length));
      const removed = engine.removeSession(key);
      sendJson(res, 200, { ok: true, removed, key }, corsHeaders);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' }, corsHeaders);
  };

  function listenOnPort(port) {
    return new Promise((resolve, reject) => {
      const candidate = http.createServer(requestHandler);
      candidate.once('error', (err) => {
        candidate.close();
        reject(err);
      });
      candidate.listen(port, '127.0.0.1', () => {
        const addr = candidate.address();
        resolve({ server: candidate, port: addr.port });
      });
    });
  }

  async function start() {
    const portsToTry = [...preferredPorts, 0];
    let lastError = null;
    for (const port of portsToTry) {
      try {
        const res = await listenOnPort(port);
        server = res.server;
        boundPort = res.port;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!server) {
      throw lastError || new Error('Failed to bind local state server');
    }

    if (writeRuntimeFile) {
      const dir = path.dirname(runtimePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${runtimePath}.${process.pid}.tmp`;
      const meta = {
        app: 'moumou-on-desk',
        version,
        port: boundPort,
        pid: process.pid,
        startedAt: new Date().toISOString(),
      };
      fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf8');
      fs.renameSync(tmp, runtimePath);
    }

    return { port: boundPort, runtimePath };
  }

  async function stop() {
    if (writeRuntimeFile) {
      try {
        const existing = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
        if (existing && existing.pid === process.pid) {
          fs.unlinkSync(runtimePath);
        }
      } catch {
        // ignore missing or replaced runtime file
      }
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
      boundPort = null;
    }
  }

  return {
    start,
    stop,
    getPort: () => boundPort,
    getRuntimePath: () => runtimePath,
  };
}

module.exports = {
  PREFERRED_PORTS,
  isValidLoopbackHostHeader,
  createLocalStateServer,
};
