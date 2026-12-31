'use strict';

const path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * electron-builder afterPack 钩子：
 * 当未配置 Apple Developer 商业证书（identity: null）时，在 macOS 上对打包后的 .app
 * 执行标准 ad-hoc 重签名（codesign --force --deep --sign -），修复修改 Info.plist/asar 后
 * 导致的「signature indicates resources must be present」签名损坏问题，确保 M1–M4 原生可正常启动。
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.CSC_LINK) return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  console.log(`[afterPack] Ad-hoc signing macOS bundle: ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit',
  });
};
