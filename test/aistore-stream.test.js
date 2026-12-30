'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeSiteUrl,
  classifyChatStreamChunk,
  extractLatestProactiveSummary,
} = require('../src/shared/aistore-stream');

test('normalizeSiteUrl normalizes valid http/https urls and rejects unsafe schemes', () => {
  assert.equal(normalizeSiteUrl('http://127.0.0.1:18581/'), 'http://127.0.0.1:18581');
  assert.equal(normalizeSiteUrl('aistore.example.com/'), 'https://aistore.example.com');
  assert.equal(normalizeSiteUrl('javascript:alert(1)'), '');
  assert.equal(normalizeSiteUrl('   '), '');
});

test('classifyChatStreamChunk maps AI SDK UI stream chunks to pet states cleanly', () => {
  assert.deepEqual(
    classifyChatStreamChunk(JSON.stringify({ type: 'tool-input-start', toolName: 'query_store_db' })),
    { state: 'searching', phase: 'tool', toolName: 'query_store_db' }
  );
  assert.deepEqual(
    classifyChatStreamChunk(JSON.stringify({ type: 'tool-input-available', toolName: 'read_knowledge_doc' })),
    { state: 'reading', phase: 'tool', toolName: 'read_knowledge_doc' }
  );
  assert.deepEqual(
    classifyChatStreamChunk(JSON.stringify({ type: 'tool-approval-request', toolName: 'update_customer' })),
    { state: 'waiting', phase: 'approval', toolName: 'update_customer' }
  );
  assert.deepEqual(
    classifyChatStreamChunk(JSON.stringify({ type: 'text-delta', delta: '你好' })),
    { state: 'working', phase: 'replying' }
  );
  assert.deepEqual(
    classifyChatStreamChunk(JSON.stringify({ type: 'error', errorText: 'timeout' })),
    { state: 'error', phase: 'error' }
  );
  assert.deepEqual(classifyChatStreamChunk('[DONE]'), { state: 'done', phase: 'done' });
});

test('extractLatestProactiveSummary extracts clean preview from latest agent-proactive message', () => {
  const payload = {
    thread: {
      messages: [
        {
          id: 'm1',
          metadata: { origin: 'user', createdAt: '2026-12-30T01:00:00Z' },
          parts: [{ type: 'text', text: '今天有什么待办' }],
        },
        {
          id: 'm2',
          metadata: { origin: 'agent-proactive', createdAt: '2026-12-30T02:00:00Z' },
          parts: [{ type: 'text', text: '## 今日复购提醒\n**王女士**的 3 段奶粉预计 3 天后喝完，建议今天温和回访。' }],
        },
      ],
    },
  };
  const summary = extractLatestProactiveSummary(payload);
  assert.equal(summary.messageId, 'm2');
  assert.ok(summary.summary.includes('今日复购提醒'));
  assert.ok(summary.summary.includes('王女士'));
  assert.ok(!summary.summary.includes('##'));
});
