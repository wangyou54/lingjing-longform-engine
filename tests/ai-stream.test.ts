import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { callAnthropicStream, callOpenAICompatible, requestChatStream, supportsTemperature } from '../lib/ai/gateway';
import { parseAnthropicStream, parseOpenAIStream } from '../lib/ai/streams';
import type { ModelConfig } from '../lib/types';

function model(modelId: string, provider = 'openai', patch: Partial<ModelConfig> = {}): ModelConfig {
  return {
    id: 1,
    tier: 'unified',
    provider,
    model_id: modelId,
    label: '测试模型',
    input_rate: 0,
    output_rate: 0,
    per1000: 0,
    enabled: 1,
    is_default: 0,
    whitelist_only: 0,
    api_base: null,
    api_key: null,
    notes: '',
    kind: 'text',
    price_in: 0,
    price_out: 0,
    price_unit: 'per_1m_tokens',
    currency: 'CNY',
    group_name: '',
    vendor: '',
    official_ref: '',
    recharge_price: '',
    subscription_price: '',
    multiplier_in: 1,
    multiplier_out: 1,
    tags: '',
    image_tiers: '[]',
    image_tokens: 0,
    pricing_note: '',
    source: 'manual',
    status: 'active',
    discovered_at: null,
    retired_at: null,
    capabilities: '["text"]',
    supports_temperature: 1,
    token_field: 'max_tokens',
    updated_at: '',
    ...patch,
  };
}

/** 把整段文本切成固定长度的小块，模拟网络分片（包括半行） */
function chunkedStream(text: string, size = 24): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (let i = 0; i < text.length; i += size) controller.enqueue(encoder.encode(text.slice(i, i + size)));
      controller.close();
    },
  });
}

const ANTHROPIC_SSE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你"}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"好"}}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","usage":{"output_tokens":7}}',
  '',
].join('\n');

const OPENAI_SSE = [
  'data: {"choices":[{"delta":{"content":"甲"}}]}',
  '',
  'data: {"choices":[{"delta":{"content":"乙"}}]}',
  '',
  'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":5,"completion_tokens":3}}',
  '',
  'data: [DONE]',
  '',
].join('\n');

async function withServer(
  handler: (body: any, attempt: number, res: http.ServerResponse) => void,
  run: (base: string, requests: any[]) => Promise<void>
) {
  const requests: any[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body: any = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
      requests.push(body);
      handler(body, requests.length, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  try {
    await run(`http://127.0.0.1:${port}/v1`, requests);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function sendSSE(res: http.ServerResponse, text: string) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end(text);
}

function sendJSON(res: http.ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

test('Anthropic SSE 解析：跨分块拼接、增量回调与 usage', async () => {
  const deltas: string[] = [];
  const result = await parseAnthropicStream(chunkedStream(ANTHROPIC_SSE), (d) => deltas.push(d));
  assert.equal(result.content, '你好');
  assert.deepEqual(deltas, ['你', '好']);
  assert.equal(result.inputTokens, 12);
  assert.equal(result.outputTokens, 7);
});

test('SSE 错误事件与空响应：抛可识别错误', async () => {
  const errorSSE = 'data: {"type":"error","error":{"message":"overloaded"}}\n\n';
  await assert.rejects(
    () => parseAnthropicStream(chunkedStream(errorSSE), () => {}),
    (err: any) => {
      assert.equal(err.code, 'PROVIDER_ERROR');
      assert.match(err.message, /overloaded/);
      return true;
    }
  );

  await assert.rejects(() => parseOpenAIStream(chunkedStream('data: [DONE]\n\n'), () => {}), /返回为空/);
});

test('OpenAI 流解析：delta 累积、usage 与 [DONE] 结束', async () => {
  const deltas: string[] = [];
  const result = await parseOpenAIStream(chunkedStream(OPENAI_SSE), (d) => deltas.push(d));
  assert.equal(result.content, '甲乙');
  assert.deepEqual(deltas, ['甲', '乙']);
  assert.equal(result.inputTokens, 5);
  assert.equal(result.outputTokens, 3);
});

test('温度裁剪规则：由模型配置字段决定，不按模型名猜测', () => {
  assert.equal(supportsTemperature(model('reasoning-x', 'openai', { supports_temperature: 0 })), false);
  assert.equal(supportsTemperature(model('chat-x')), true);
  assert.equal(supportsTemperature(model('chat-x', 'openai', { supports_temperature: 1 })), true);
});

test('Anthropic 非 SSE 代理：自动回退为一次性 JSON', async () => {
  await withServer(
    (_body, _attempt, res) => {
      sendJSON(res, 200, { content: [{ type: 'text', text: '兜底内容' }], usage: { input_tokens: 4, output_tokens: 2 } });
    },
    async (base) => {
      const deltas: string[] = [];
      const r = await callAnthropicStream(base, 'k', model('claude-sonnet-4-5', 'anthropic'), 'hi', 128, 0.7, (d) => deltas.push(d), new AbortController().signal);
      assert.equal(r.content, '兜底内容');
      assert.deepEqual(deltas, ['兜底内容']);
      assert.equal(r.inputTokens, 4);
      assert.equal(r.outputTokens, 2);
    }
  );
});

test('Anthropic 流式：SSE 正常返回', async () => {
  await withServer(
    (_body, _attempt, res) => sendSSE(res, ANTHROPIC_SSE),
    async (base, requests) => {
      const deltas: string[] = [];
      const r = await callAnthropicStream(base, 'k', model('claude-sonnet-4-5', 'anthropic'), 'hi', 128, 0.7, (d) => deltas.push(d), new AbortController().signal);
      assert.equal(r.content, '你好');
      assert.equal(requests[0].stream, true);
      assert.equal(requests[0].temperature, 0.7);
      assert.equal(deltas.join(''), '你好');
    }
  );
});

test('Anthropic 400 温度错误：去掉 temperature 自动重试', async () => {
  await withServer(
    (body, attempt, res) => {
      if (attempt === 1) {
        assert.equal(body.temperature, 0.7, '首次应带 temperature');
        sendJSON(res, 400, { error: { message: 'temperature is not supported for this model' } });
        return;
      }
      sendSSE(res, ANTHROPIC_SSE);
    },
    async (base, requests) => {
      const r = await callAnthropicStream(base, 'k', model('claude-sonnet-4-5', 'anthropic'), 'hi', 128, 0.7, () => {}, new AbortController().signal);
      assert.equal(requests.length, 2);
      assert.equal('temperature' in requests[1], false, '重试请求不应再带 temperature');
      assert.equal(r.content, '你好');
    }
  );
});

test('OpenAI 流式 400 温度错误：去掉 temperature 自动重试', async () => {
  await withServer(
    (body, attempt, res) => {
      if (attempt === 1) {
        assert.equal(body.temperature, 0.7);
        sendJSON(res, 400, { error: { message: 'Unsupported parameter: temperature' } });
        return;
      }
      sendSSE(res, OPENAI_SSE);
    },
    async (base, requests) => {
      const res = await requestChatStream(base, 'k', model('gpt-4.1'), 'hi', 128, 0.7);
      assert.equal(requests.length, 2);
      assert.equal('temperature' in requests[1], false);
      const parsed = await parseOpenAIStream(res.body!, () => {});
      assert.equal(parsed.content, '甲乙');
    }
  );
});

test('推理模型请求体：按配置裁掉 temperature 并改用 max_completion_tokens', async () => {
  await withServer(
    (_body, _attempt, res) => sendSSE(res, OPENAI_SSE),
    async (base, requests) => {
      await requestChatStream(
        base,
        'k',
        model('reasoning-x', 'openai', { supports_temperature: 0, token_field: 'max_completion_tokens' }),
        'hi',
        128,
        0.7
      );
      assert.equal('temperature' in requests[0], false);
      assert.equal('max_tokens' in requests[0], false);
      assert.equal(requests[0].max_completion_tokens, 128);
    }
  );
});

test('非流式 OpenAI 400 温度错误：去掉 temperature 重试成功', async () => {
  await withServer(
    (body, attempt, res) => {
      if (attempt === 1) {
        assert.equal(body.temperature, 0.7);
        sendJSON(res, 400, { error: { message: 'temperature is not supported' } });
        return;
      }
      sendJSON(res, 200, { choices: [{ message: { content: '非流式成功' } }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
    },
    async (base, requests) => {
      const r = await callOpenAICompatible(base, 'k', model('gpt-4.1'), 'hi', 128, 0.7);
      assert.equal(requests.length, 2);
      assert.equal('temperature' in requests[1], false);
      assert.equal(r.content, '非流式成功');
      assert.equal(r.inputTokens, 3);
      assert.equal(r.outputTokens, 4);
    }
  );
});
