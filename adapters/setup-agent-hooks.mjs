#!/usr/bin/env node
/**
 * 命令行快捷接入工具：
 *   node adapters/setup-agent-hooks.mjs --status
 *   node adapters/setup-agent-hooks.mjs --install all|codex|antigravity
 *   node adapters/setup-agent-hooks.mjs --uninstall all|codex|antigravity
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  getAllAgentIntegrationsStatus,
  installAgentIntegration,
  uninstallAgentIntegration,
} = require('../src/main/agent-integrations');

const args = process.argv.slice(2);
const action = args[0] || '--status';
const target = (args[1] || 'all').toLowerCase();
const targets = target === 'all' ? ['antigravity', 'codex'] : [target];

if (action === '--status') {
  console.log(JSON.stringify(getAllAgentIntegrationsStatus(), null, 2));
} else if (action === '--install') {
  const results = targets.map((id) => installAgentIntegration(id));
  console.log(JSON.stringify(results, null, 2));
} else if (action === '--uninstall') {
  const results = targets.map((id) => uninstallAgentIntegration(id));
  console.log(JSON.stringify(results, null, 2));
} else {
  console.error('用法: node adapters/setup-agent-hooks.mjs [--status | --install <all|codex|antigravity> | --uninstall <all|codex|antigravity>]');
  process.exit(1);
}
