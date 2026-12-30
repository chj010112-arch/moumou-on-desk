#!/usr/bin/env node
/**
 * 一键体验完整「哞哞桌宠」状态联动流程。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getPort() {
  const home = process.env.MOUMOU_DESK_HOME || path.join(os.homedir(), '.moumou-desk');
  const meta = JSON.parse(fs.readFileSync(path.join(home, 'runtime.json'), 'utf8'));
  return meta.port;
}

async function post(port, route, body) {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log(`POST ${route} -> ${res.status}`, text);
}

async function main() {
  const port = getPort();
  console.log(`Connected to moumou-on-desk on port ${port}`);

  await post(port, '/state', {
    source: 'aistore-demo',
    sessionId: 'demo-1',
    state: 'thinking',
    title: '门店助手演示',
    message: '收到问题：帮我看下今天重点待跟进客户…',
  });
  await sleep(2400);

  await post(port, '/state', {
    source: 'aistore-demo',
    sessionId: 'demo-1',
    state: 'searching',
    title: '门店助手演示',
    toolName: 'query_store_db',
    message: '举起放大镜，正在检索会员复购周期与消费记录…',
  });
  await sleep(2400);

  await post(port, '/state', {
    source: 'aistore-demo',
    sessionId: 'demo-1',
    state: 'working',
    title: '门店助手演示',
    message: '正在整理 5 位高意向宝妈的专属跟进话术…',
  });
  await sleep(2400);

  await post(port, '/state', {
    source: 'aistore-demo',
    sessionId: 'demo-1',
    state: 'celebrate',
    title: '门店助手演示',
    message: '搞定啦！今日 5 条跟进建议已生成完毕！',
  });
  await sleep(3000);

  await post(port, '/state', {
    source: 'aistore-demo',
    sessionId: 'demo-1',
    event: 'SessionEnd',
  });
}

main().catch((err) => {
  console.error('Demo failed (is moumou-on-desk running?):', err.message);
  process.exit(1);
});
