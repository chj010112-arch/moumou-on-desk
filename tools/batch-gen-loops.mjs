#!/usr/bin/env node
/**
 * 批量并发调用 gen-wan-loop.mjs 生成全套剩余 13 条 20fps 首尾同帧透明循环 WebP 动画。
 * 支持断点跳过已生成文件、单任务失败自动重试 1 次、温和 3 路并发防止限流。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const JOBS = [
  {
    state: 'wave',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛盲盒手办开心眨眼微笑，举起的粉色小手热情左右挥舞打招呼，身体轻快小幅摇晃，身后的黑尖小尾巴欢快摆动，结尾平滑回到初始姿势。',
  },
  {
    state: 'thinking',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛托着粉嫩下巴轻轻歪头思考，大眼睛滴溜溜向上转动并自然眨眼，小耳朵微微一动，轻柔呼吸起伏，小尾巴轻轻慢摇，结尾平滑回到初始姿势。',
  },
  {
    state: 'working',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛坐在原地低头认真用黄色铅笔在白色笔记本上沙沙写字记录，握笔的小手顺滑书写移动，脑袋随着节奏轻微点头并开心眨眼，小尾巴轻摇，结尾平滑回到初始姿势。',
  },
  {
    state: 'sleeping',
    mode: 'sleep',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛安详趴在原地熟睡，紧闭双眼面带甜美微笑，圆润小身体伴随缓慢深沉的呼吸轻柔起伏，小耳朵和黑尖小尾巴极轻地微动，画面治愈安静，结尾平滑回到初始姿势。',
  },
  {
    state: 'reading',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛坐着双手捧蓝色小书认真阅读，眼睛左右扫视书页并温柔眨眼，向前伸出的两只小粉脚丫俏皮轻微晃动，小尾巴轻拍，结尾平滑回到初始姿势。',
  },
  {
    state: 'searching',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛举着黄色放大镜凑在眼旁好奇地左右缓慢晃动查看，表情开心专注并自然眨眼，身后的小尾巴俏皮摇摆，结尾平滑回到初始姿势。',
  },
  {
    state: 'celebrate',
    mode: 'center',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛开心眯眼大笑，双脚轻盈上下小幅弹跳欢呼，高举的两只粉色小手欢快晃动比耶，小尾巴飞快摇摆充满活力，结尾平滑回到初始姿势。',
  },
  {
    state: 'waiting',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛礼貌举起小粉手微微前倾轻挥示意等待确认，温柔眨眼微笑，圆耳轻动，小尾巴柔和左右轻摇，结尾平滑回到初始姿势。',
  },
  {
    state: 'brief',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛双手捧着蓝边白色小简报卡开心地左右轻晃展示，俏皮眨眼微笑，身体轻快呼吸起伏，小尾巴轻摇，结尾平滑回到初始姿势。',
  },
  {
    state: 'error',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛委屈地垂下两只大圆耳，轻轻左右摇摇头叹口气，眼睛可怜巴巴地眨动，垂在身前的两只小粉手不安地微动，结尾平滑回到初始姿势。',
  },
  {
    state: 'drag',
    mode: 'center',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛悬空被拎起，两只小短腿俏皮地交替前后晃荡扑腾，两只小粉手张开轻摆保持平衡，睁大圆眼好奇张望并眨眼，小尾巴晃动，结尾平滑回到初始姿势。',
  },
  {
    state: 'listening',
    mode: 'stand',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛一只小粉手拢在耳后微微歪头认真倾听，大眼亮晶晶自然眨眼，身体轻柔起伏，小尾巴轻缓摆动，结尾平滑回到初始姿势。',
  },
  {
    state: 'mini-peek',
    mode: 'peek',
    prompt:
      '固定正面机位，画面完全静止无运镜，纯白无影背景。3D软萌小奶牛扒着左侧边缘探出半个身子，开心眨眼大笑，头部俏皮小幅晃动打招呼，右耳微微抖动，结尾平滑回到初始姿势。',
  },
];

function runOne(job) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        path.join(ROOT_DIR, 'tools', 'gen-wan-loop.mjs'),
        '--state',
        job.state,
        '--mode',
        job.mode,
        '--fps',
        '20',
        '--prompt',
        job.prompt,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d.toString();
    });
    child.stderr.on('data', (d) => {
      err += d.toString();
    });
    child.on('close', (code) => {
      resolve({ state: job.state, ok: code === 0, out: out.trim(), err: err.trim() });
    });
  });
}

async function runWithRetry(job) {
  const targetWebp = path.join(ROOT_DIR, 'assets', 'animations', `${job.state}.webp`);
  if (fs.existsSync(targetWebp) && !process.argv.includes('--force')) {
    console.log(`[SKIP] ${job.state}.webp already exists`);
    return { state: job.state, ok: true, skipped: true };
  }
  console.log(`[START] ${job.state} (mode=${job.mode})`);
  let res = await runOne(job);
  if (!res.ok) {
    console.warn(`[RETRY] ${job.state} failed once: ${res.err || res.out}`);
    await new Promise((r) => setTimeout(r, 3000));
    res = await runOne(job);
  }
  if (res.ok) {
    const lastLine = res.out.split(/\r?\n/).findLast((l) => l.startsWith('OK:')) || res.out.slice(-160);
    console.log(`[DONE] ${job.state} -> ${lastLine}`);
  } else {
    console.error(`[FAIL] ${job.state} -> ${res.err || res.out}`);
  }
  return res;
}

async function main() {
  const concurrency = 3;
  const queue = [...JOBS];
  const results = [];

  async function worker() {
    while (queue.length > 0) {
      const job = queue.shift();
      results.push(await runWithRetry(job));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const okCount = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).map((r) => r.state);
  console.log(`\n=== BATCH SUMMARY: ${okCount}/${results.length} succeeded ===`);
  if (failed.length) {
    console.error('Failed states:', failed.join(', '));
    process.exit(1);
  }
}

main();
