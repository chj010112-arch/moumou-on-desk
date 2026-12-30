'use strict';

const { spawn } = require('node:child_process');

// 部分 IDE / CLI 环境会注入 ELECTRON_RUN_AS_NODE=1，会导致 electron 退化成普通 node 进程无法启动窗口。
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const electronBinary = require('electron');
// 传入项目根目录，让 Electron 正确读取 package.json 的 app name 与 main 入口
const args = [__dirname, ...process.argv.slice(2)];

const child = spawn(electronBinary, args, {
  stdio: 'inherit',
  env,
  windowsHide: false,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
