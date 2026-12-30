'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { PetStateEngine } = require('../src/main/state-engine');
const { createLocalStateServer } = require('../src/main/http-server');

function rawRequest({ port, method = 'GET', reqPath = '/health', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json: text ? JSON.parse(text) : null,
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('local HTTP state server lifecycle, security guards, and /state + /bubble routes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moumou-desk-test-'));
  const runtimePath = path.join(tmpDir, 'runtime.json');
  const engine = new PetStateEngine();
  const srv = createLocalStateServer({
    engine,
    version: '0.1.0-test',
    runtimePath,
    preferredPorts: [0],
    writeRuntimeFile: true,
  });

  const { port } = await srv.start();
  try {
    // 1. runtime.json 正确落盘
    const meta = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
    assert.equal(meta.app, 'moumou-on-desk');
    assert.equal(meta.port, port);

    // 2. 拒绝普通浏览器 Origin 跨域请求
    const crossOrigin = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/state',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ state: 'thinking' }),
    });
    assert.equal(crossOrigin.status, 403);

    // 2.1 伴侣浏览器扩展 OPTIONS 预检放行并返回 CORS 头
    const extPreflight = await rawRequest({
      port,
      method: 'OPTIONS',
      reqPath: '/state',
      headers: {
        Origin: 'chrome-extension://moumoubridge123456',
      },
    });
    assert.equal(extPreflight.status, 204);
    assert.equal(
      extPreflight.headers['access-control-allow-origin'],
      'chrome-extension://moumoubridge123456'
    );

    // 2.2 扩展来源若未带 X-MouMou-Extension: 1 仍被拒绝
    const extMissingHeader = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/state',
      headers: {
        Origin: 'chrome-extension://moumoubridge123456',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ state: 'thinking' }),
    });
    assert.equal(extMissingHeader.status, 403);

    // 2.3 扩展来源携带 X-MouMou-Extension: 1 允许上报状态
    const extAllowed = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/state',
      headers: {
        Origin: 'chrome-extension://moumoubridge123456',
        'X-MouMou-Extension': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        source: 'aistore-web',
        sessionId: 'tab-1',
        state: 'thinking',
      }),
    });
    assert.equal(extAllowed.status, 200);
    assert.equal(
      extAllowed.headers['access-control-allow-origin'],
      'chrome-extension://moumoubridge123456'
    );
    await rawRequest({
      port,
      method: 'DELETE',
      reqPath: '/session/aistore-web%3Atab-1',
    });

    // 3. 拒绝非 loopback Host 头
    const badHost = await rawRequest({
      port,
      method: 'GET',
      reqPath: '/health',
      headers: { Host: 'evil.example:24560' },
    });
    assert.equal(badHost.status, 403);

    // 4. 合法上报状态并验证 GET /state
    const postState = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/state',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'aistore',
        sessionId: 'main',
        state: 'searching',
        title: '门店对话',
        message: '正在检索商品信息…',
      }),
    });
    assert.equal(postState.status, 200);
    assert.equal(postState.json.state, 'searching');

    const getState = await rawRequest({ port, method: 'GET', reqPath: '/state' });
    assert.equal(getState.status, 200);
    assert.equal(getState.json.state, 'searching');
    assert.equal(getState.json.sessionCount, 1);

    // 5. 推送气泡
    const postBubble = await rawRequest({
      port,
      method: 'POST',
      reqPath: '/bubble',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试提醒', text: '客户王女士即将断粮' }),
    });
    assert.equal(postBubble.status, 200);
    assert.equal(postBubble.json.bubble.text, '客户王女士即将断粮');

    // 6. 删除会话
    const delSession = await rawRequest({
      port,
      method: 'DELETE',
      reqPath: '/session/aistore%3Amain',
    });
    assert.equal(delSession.status, 200);
    assert.equal(delSession.json.removed, true);
  } finally {
    await srv.stop();
    assert.equal(fs.existsSync(runtimePath), false);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
