#!/usr/bin/env node
/**
 * 调用阿里云 DashScope 通义万相首尾帧图生视频（wan2.2-kf2v-flash）全自动生成无缝循环桌宠动画，
 * 并自动调用 video-to-pet-webp.py 抠透明背景压制为 assets/animations/<state>.webp。
 *
 * 用法：
 *   node tools/gen-wan-loop.mjs --state idle --prompt "..."
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (!tok.startsWith('--')) continue;
    const key = tok.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function loadApiKey() {
  if (process.env.DASHSCOPE_API_KEY) return process.env.DASHSCOPE_API_KEY.trim();
  if (process.env.AI_API_KEY) return process.env.AI_API_KEY.trim();
  const envPaths = [path.join(ROOT_DIR, '.env')];
  for (const p of envPaths) {
    if (!fs.existsSync(p)) continue;
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^(?:DASHSCOPE_API_KEY|AI_API_KEY)=(.+)$/);
      if (m && m[1].trim()) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  throw new Error('未找到 DASHSCOPE_API_KEY 或 AI_API_KEY（请设置环境变量或在项目根目录 .env 中配置）');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function submitTask(apiKey, payload) {
  const endpoints = [
    'https://dashscope.aliyuncs.com/api/v1/services/aigc/image2video/video-synthesis',
    'https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis',
  ];
  let lastErr = '';
  for (const url of endpoints) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-DashScope-Async': 'enable',
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    if (res.ok) {
      const json = JSON.parse(text);
      if (json?.output?.task_id) {
        return { taskId: json.output.task_id, endpoint: url };
      }
    }
    lastErr = `${url} -> HTTP ${res.status}: ${text}`;
  }
  throw new Error(`提交视频生成任务失败: ${lastErr}`);
}

async function pollTask(apiKey, taskId) {
  const url = `https://dashscope.aliyuncs.com/api/v1/tasks/${taskId}`;
  for (let i = 0; i < 90; i += 1) {
    await sleep(4000);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const json = await res.json();
    const status = json?.output?.task_status || 'UNKNOWN';
    console.log(`[poll ${i + 1}] status=${status}`);
    if (status === 'SUCCEEDED') {
      const videoUrl = json?.output?.video_url;
      if (!videoUrl) throw new Error(`任务成功但缺少 video_url: ${JSON.stringify(json)}`);
      return videoUrl;
    }
    if (status === 'FAILED' || status === 'CANCELED') {
      throw new Error(`任务失败 (${status}): ${json?.output?.message || JSON.stringify(json)}`);
    }
  }
  throw new Error('轮询超时（超过 6 分钟）');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const state = args.state || 'idle';
  const model = args.model || 'wan2.2-kf2v-flash';
  const resolution = args.resolution || '720P';
  const fps = String(args.fps || 20);
  const mode = args.mode || (state === 'sleeping' ? 'sleep' : 'stand');

  const inputPng = args.image || path.join(ROOT_DIR, 'design', 'video-input', `${state}.png`);
  if (!fs.existsSync(inputPng)) {
    throw new Error(`未找到输入首尾帧图片: ${inputPng}`);
  }

  const prompt =
    args.prompt ||
    '固定正面机位，画面完全静止无运镜，纯白无影背景。这只3D软萌小奶牛盲盒手办站在原地轻柔呼吸起伏，自然眨眼两次，两只圆耳微微俏皮抖动，身后的黑尖小尾巴轻轻左右摇摆，嘴角保持温柔微笑，动作自然丝滑柔和，结尾平滑回到初始站姿。';

  const negativePrompt =
    '镜头移动，推拉摇移，背景变色，地面阴影，出现文字，多余肢体，形变扭曲，模糊闪烁，换衣服，换背景';

  const b64 = fs.readFileSync(inputPng).toString('base64');
  const dataUri = `data:image/png;base64,${b64}`;

  const apiKey = loadApiKey();
  console.log(`Submitting ${model} (${resolution}) for state="${state}" with start=end frame...`);

  const { taskId, endpoint } = await submitTask(apiKey, {
    model,
    input: {
      prompt,
      negative_prompt: negativePrompt,
      first_frame_url: dataUri,
      last_frame_url: dataUri,
    },
    parameters: {
      resolution,
      prompt_extend: false,
    },
  });
  console.log(`Submitted task_id=${taskId} via ${endpoint}`);

  const videoUrl = await pollTask(apiKey, taskId);
  const vidDir = path.join(ROOT_DIR, 'design', 'videos');
  fs.mkdirSync(vidDir, { recursive: true });
  const mp4Path = path.join(vidDir, `${state}.mp4`);

  const vidRes = await fetch(videoUrl);
  if (!vidRes.ok) throw new Error(`下载视频失败: HTTP ${vidRes.status}`);
  const arrBuf = await vidRes.arrayBuffer();
  fs.writeFileSync(mp4Path, Buffer.from(arrBuf));
  console.log(`Downloaded video: ${mp4Path} (${fs.statSync(mp4Path).size} bytes)`);

  // 立刻调用透明抠图压制管线转为透明循环 WebP
  const pyOut = execFileSync(
    'python',
    [
      path.join(ROOT_DIR, 'tools', 'video-to-pet-webp.py'),
      '--input',
      mp4Path,
      '--state',
      state,
      '--bg',
      'white',
      '--fps',
      fps,
      '--size',
      '320',
      '--mode',
      mode,
    ],
    { encoding: 'utf8' }
  );
  console.log(pyOut.trim());
}

main().catch((err) => {
  console.error('[gen-wan-loop] ERROR:', err.message);
  process.exit(1);
});
